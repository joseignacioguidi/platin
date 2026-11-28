import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type ProposalItemView,
  statementExtractSchema,
  type StatementExtract,
  type StatementReview,
  type StatementReviewLine,
  uuidSchema,
} from '@platin/contracts';
import {
  addDays,
  daysBetween,
  type LineMatch,
  matchStatementLines,
  Money,
  normalizeText,
  parseLocalDate,
  previousStatementWindow,
  redactStatementText,
  type StatementLine,
  statementChecksum,
  utcToPeriod,
} from '@platin/domain';
import { randomUUID } from 'node:crypto';
import { getDocumentProxy, extractText } from 'unpdf';
import { z } from 'zod';
import { CardsService } from '../cards/cards.service';
import { StatementsService } from '../cards/statements.service';
import { ClockService } from '../common/clock.service';
import { AppException } from '../common/app-exception';
import { date as toLocalDate, toDbDate } from '../common/serialize';
import { PrismaService } from '../prisma/prisma.service';
import { AgentConfig } from './agent-config';
import { AgentUsageService } from './agent-usage.service';
import { statementPrompt } from './import-prompts';
import { LLM_CLIENT, type LlmAttachment, type LlmClient } from './llm/llm-client';
import { PROPOSAL_TEXTS as T } from './proposal.texts';
import { ActionTools } from './tools/action-tools';
import { type ReadTool, readTool, type ToolContext } from './tools/tool';
import { UploadsService } from './uploads.service';

/** A PDF with less text than this is a scan: the model gets the file instead. */
const MIN_TEXT = 200;
/** Categories the closing adjustment goes to without asking, if the person has one. */
const ADJUSTMENT_CATEGORIES = [
  'impuestos y comisiones',
  'impuestos',
  'comisiones',
  'gastos bancarios',
  'cargos bancarios',
];

/** IMP-01 to 05: reads a card statement, matches it with platin and proposes what is missing. */
@Injectable()
export class StatementImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
    private readonly usage: AgentUsageService,
    private readonly cards: CardsService,
    private readonly statements: StatementsService,
    private readonly clock: ClockService,
    private readonly actions: ActionTools,
    private readonly config: AgentConfig,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient | null,
  ) {}

  tool(): ReadTool {
    return readTool({
      name: 'importar_resumen',
      description:
        'Lee un resumen de tarjeta adjunto (uploadId del mensaje), lo compara con lo cargado y arma la propuesta con lo que falta y la tabla de revisión. Sin cardId busca la tarjeta por los últimos 4 dígitos; si no la encuentra, devuelve las tarjetas para que preguntes cuál es y la llames de nuevo con cardId.',
      input: z.object({ uploadId: uuidSchema, cardId: uuidSchema.optional() }),
      run: (context, input) => this.run(context, input.uploadId, input.cardId),
    });
  }

  private async run(context: ToolContext, uploadId: string, cardId?: string): Promise<unknown> {
    const { userId } = context;
    const { row, data } = await this.uploads.read(userId, uploadId);
    if (row.kind !== 'STATEMENT') {
      throw new AppException('WRONG_FILE_KIND', HttpStatus.UNPROCESSABLE_ENTITY, 'This file is not a card statement');
    }

    // IMP-05: the same file, already imported.
    const before = await this.prisma.agentUpload.findFirst({
      where: { userId, sha256: row.sha256, id: { not: row.id }, proposal: { status: 'CONFIRMED' } },
      include: { proposal: true },
      orderBy: { createdAt: 'desc' },
    });
    if (before?.proposal) {
      const items = z
        .array(z.object({ status: z.string(), view: z.object({ title: z.string(), details: z.array(z.string()) }) }))
        .parse(before.proposal.items);
      return {
        alreadyImported: true,
        importedAt: before.proposal.confirmedAt?.toISOString() ?? null,
        created: items.filter((item) => item.status === 'DONE').map((item) => [item.view.title, ...item.view.details].join(' · ')),
        instruction: 'Avisale a la persona que ese resumen ya se importó y qué se cargó de él. No lo importes de nuevo.',
      };
    }
    await this.usage.assertCanImport(userId);

    const extract = await this.extract(context, row.mimeType, row.fileName, data);
    const card = await this.cardFor(userId, extract, cardId);
    if ('needsCard' in card) return card;

    const { statement, previous } = await this.statementFor(userId, card, extract);
    const lines: StatementLine[] = extract.lines.map((line) => ({
      date: line.date ? parseLocalDate(line.date) : null,
      description: line.description,
      amount: line.amount,
      currency: line.currency,
      credit: line.credit,
      installment: line.installment,
      kind: line.kind,
    }));
    const dates = lines.map((line) => line.date).filter((value) => value !== null).sort();
    const charges = await this.prisma.cardCharge.findMany({
      where: { userId, cardId: card.id, ...(dates.length ? { date: { gte: toDbDate(addDays(dates[0], -3)) } } : {}) },
    });
    const byId = new Map(charges.map((charge) => [charge.id, charge]));
    const matches = matchStatementLines(
      lines,
      charges.map((charge) => ({
        id: charge.id,
        date: toLocalDate(charge.date),
        description: charge.description,
        totalAmount: charge.totalAmount.toFixed(2),
        currency: charge.currency,
        installmentsCount: charge.installmentsCount,
      })),
    );
    const checksum = statementChecksum(lines, extract.totals);
    const categories = await this.prisma.category.findMany({
      where: { userId, kind: 'EXPENSE', archivedAt: null, systemKey: null },
    });
    const categoryByName = new Map(categories.map((category) => [normalizeText(category.name), category.id]));

    const reviewLines: StatementReviewLine[] = [];
    for (const [index, line] of lines.entries()) {
      const match = matches[index];
      const extracted = extract.lines[index];
      const base: StatementReviewLine = {
        date: line.date,
        description: line.description,
        amount: { amount: line.amount, currency: line.currency },
        credit: line.credit,
        installment: line.installment,
        status: line.kind === 'ADJUSTMENT' ? 'ADJUSTMENT' : line.kind === 'PAYMENT' ? 'PAYMENT' : 'NEW',
        reason: null,
        matched: null,
        itemId: null,
      };
      if (!match) {
        reviewLines.push(base);
        continue;
      }
      if (match.status === 'ALREADY_LOADED') {
        const charge = byId.get(match.chargeId);
        reviewLines.push({
          ...base,
          status: 'ALREADY_LOADED',
          matched: charge ? { description: charge.description, date: toLocalDate(charge.date) } : null,
        });
        continue;
      }
      const item = await this.newCharge(context, card.id, previous, line, extracted.categoryName, categoryByName, match);
      reviewLines.push({
        ...base,
        status: match.status === 'REVIEW' ? 'REVIEW' : 'NEW',
        reason: item.reason,
        matched: match.status === 'REVIEW' ? matchedOf(match, byId) : null,
        itemId: item.id,
      });
    }

    // IMP-04: close it with the bank's totals, if it is the one about to close and it adds up.
    let closeItemId: string | null = null;
    if (checksum.ok && statement.status === 'OPEN') {
      closeItemId = randomUUID();
      const hasAdjustments = lines.some((line) => line.kind === 'ADJUSTMENT');
      const adjustmentCategoryId =
        categories.find((category) => ADJUSTMENT_CATEGORIES.includes(normalizeText(category.name)))?.id ?? null;
      const ars = extract.totals.find((total) => total.currency === 'ARS')?.amount;
      const usd = extract.totals.find((total) => total.currency === 'USD')?.amount;
      context.items.push({
        id: closeItemId,
        tool: 'cerrar_resumen',
        input: {
          statementId: statement.id,
          ...(ars ? { bankTotalArs: ars } : {}),
          ...(usd ? { bankTotalUsd: usd } : {}),
          ...(adjustmentCategoryId ? { adjustmentCategoryId } : {}),
          description: 'Diferencia con el resumen del banco',
        },
        view: closeView(card.name, ars, usd, hasAdjustments && !adjustmentCategoryId),
      });
    }

    const review: StatementReview = {
      kind: 'STATEMENT',
      cardName: card.name,
      closingDate: toLocalDate(statement.closingDate),
      checksum: {
        ok: checksum.ok,
        byCurrency: checksum.byCurrency
          .filter((entry) => entry.currency === 'ARS' || entry.currency === 'USD')
          .map((entry) => ({
            currency: entry.currency as 'ARS' | 'USD',
            lines: entry.lines.toString(),
            bank: entry.bank.toString(),
            ok: entry.ok,
          })),
      },
      lines: reviewLines,
      closeItemId,
    };
    context.review = review;
    context.uploadId = row.id;
    const count = (status: StatementReviewLine['status']) => reviewLines.filter((line) => line.status === status).length;
    return {
      card: card.name,
      closingDate: review.closingDate,
      alreadyLoaded: count('ALREADY_LOADED'),
      new: count('NEW'),
      toReview: count('REVIEW'),
      adjustments: count('ADJUSTMENT'),
      checksumOk: checksum.ok,
      closes: closeItemId !== null,
      instruction:
        'La tabla de revisión y la propuesta ya se muestran. Resumí en una o dos líneas cuántos ya estaban, cuántos son nuevos y si la suma no coincide. No repitas las líneas.',
    };
  }

  /** IMP-02/03: a line that is not in platin becomes a charge (a started purchase if it is k of N). */
  private async newCharge(
    context: ToolContext,
    cardId: string,
    previous: boolean,
    line: StatementLine,
    categoryName: string | null,
    categories: Map<string, string>,
    match: LineMatch,
  ): Promise<{ id: string | null; reason: string | null }> {
    const reason = match.status === 'REVIEW' ? match.reason : null;
    if (!line.date) return { id: null, reason: reason ?? 'NO_DATE' };
    const startInstallment = line.installment?.number ?? 1;
    try {
      const prepared = await this.actions.prepareMovement(context, {
        type: 'EXPENSE',
        amount: line.amount,
        currency: line.currency,
        cardId,
        categoryId: categoryName ? categories.get(normalizeText(categoryName)) : undefined,
        date: line.date,
        description: line.description,
        installments: line.installment?.count ?? 1,
        amountIs: line.installment ? 'INSTALLMENT' : 'TOTAL',
        startInstallment,
        // TAR-03: in the closed, unpaid statement the installment k goes to that one.
        startStatement: startInstallment > 1 && previous ? 'PREVIOUS' : 'OPEN',
      });
      const id = randomUUID();
      context.items.push({
        id,
        tool: 'crear_movimiento',
        ...prepared,
        // "Para revisar" comes unchecked (IMP-02).
        checked: match.status === 'NEW' && !prepared.view.missingCategory,
      });
      return { id, reason };
    } catch (error) {
      if (error instanceof AppException) return { id: null, reason: error.code };
      throw error;
    }
  }

  /** IMP-01: the text of the PDF (hiding personal data) or, for a scan or a photo, the file. */
  private async extract(
    context: ToolContext,
    mimeType: string,
    fileName: string,
    data: Buffer,
  ): Promise<StatementExtract> {
    if (!this.llm) throw new AppException('AGENT_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, 'No AI provider');
    let text: string | null = null;
    if (mimeType === 'application/pdf') {
      try {
        const pdf = await getDocumentProxy(new Uint8Array(data));
        const extracted = await extractText(pdf, { mergePages: true });
        text = extracted.text;
      } catch {
        throw new AppException('UNREADABLE_FILE', HttpStatus.UNPROCESSABLE_ENTITY, 'The PDF could not be opened');
      }
    }
    const usable = text && text.replace(/\s+/g, '').length >= MIN_TEXT;
    const attachments: LlmAttachment[] = usable
      ? []
      : [{ kind: mimeType === 'application/pdf' ? 'pdf' : 'image', mimeType, fileName, data }];
    const categories = await this.prisma.category.findMany({
      where: { userId: context.userId, kind: 'EXPENSE', archivedAt: null, systemKey: null },
      select: { name: true },
    });
    const result = await this.llm.extract({
      model: this.config.filesModel,
      system: statementPrompt(context.today, categories.map((category) => category.name)),
      user: usable ? redactStatementText(text as string) : 'El resumen está en el archivo adjunto.',
      attachments,
      schemaName: 'card_statement',
      schema: z.toJSONSchema(statementExtractSchema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>,
    });
    const parsed = statementExtractSchema.safeParse(result.data);
    if (!parsed.success || parsed.data.lines.length === 0) {
      throw new AppException('UNREADABLE_STATEMENT', HttpStatus.UNPROCESSABLE_ENTITY, 'Could not read the statement');
    }
    return parsed.data;
  }

  /** By the given id, or by the last 4 digits; otherwise the cards to ask which one. */
  private async cardFor(userId: string, extract: StatementExtract, cardId?: string) {
    if (cardId) return this.cards.getActive(userId, cardId);
    const cards = await this.prisma.creditCard.findMany({ where: { userId, archivedAt: null } });
    const byLast4 = extract.last4 ? cards.filter((card) => card.last4 === extract.last4) : [];
    if (byLast4.length === 1) return byLast4[0];
    if (cards.length === 1 && !extract.last4) return cards[0];
    return {
      needsCard: true as const,
      last4: extract.last4,
      cards: cards.map((card) => ({ id: card.id, name: card.name, last4: card.last4 })),
      instruction: 'Preguntale a la persona de qué tarjeta es, con ofrecer_opciones, y llamá de nuevo con cardId.',
    };
  }

  /**
   * By the closing date (up to 3 days apart: dates may be corrected). Only the open statement or
   * the closed and unpaid one (TAR-03: its closing passed, it is not due yet and it was not closed
   * with the bank's total), where new charges and installments can still go.
   */
  private async statementFor(
    userId: string,
    card: Parameters<typeof previousStatementWindow>[0] & { id: string },
    extract: StatementExtract,
  ) {
    if (!extract.closingDate) {
      throw new AppException('UNREADABLE_STATEMENT', HttpStatus.UNPROCESSABLE_ENTITY, 'No closing date');
    }
    // Makes sure the coming statements exist.
    await this.cards.statementsOf(userId, card.id, { limit: 3 });
    const today = this.clock.today();
    const overrides = await this.statements.overrides(this.prisma, card.id);
    const previousWindow = previousStatementWindow(card, today, overrides);
    const open = await this.statements.openPeriodFor(
      this.prisma,
      card as Parameters<StatementsService['openPeriodFor']>[1],
      today,
    );
    const closing = parseLocalDate(extract.closingDate);
    const rows = await this.prisma.cardStatement.findMany({ where: { userId, cardId: card.id } });
    const found = rows.find((row) => Math.abs(daysBetween(toLocalDate(row.closingDate), closing)) <= 3);
    const period = found ? utcToPeriod(found.period) : null;
    const previous = !!found && !!previousWindow && period === previousWindow.period;
    if (!found || found.status !== 'OPEN' || (period !== open && !previous)) {
      throw new AppException(
        'STATEMENT_TOO_OLD',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Only the last statement or the one about to close can be imported',
      );
    }
    return { statement: found, previous };
  }
}

function matchedOf(
  match: LineMatch,
  charges: Map<string, { description: string; date: Date }>,
): StatementReviewLine['matched'] {
  if (match.status !== 'REVIEW') return null;
  const charge = charges.get(match.chargeIds[0]);
  return charge ? { description: charge.description, date: toLocalDate(charge.date) } : null;
}

function closeView(card: string, ars?: string, usd?: string, missingCategory = false): ProposalItemView {
  const money = (amount: string, currency: 'ARS' | 'USD') =>
    `{{money:${Money.of(amount, currency).toString()}:${currency}}}`;
  return {
    title: T.closeStatement,
    amount: null,
    details: [card, ars ? money(ars, 'ARS') : null, usd ? money(usd, 'USD') : null].filter(
      (detail): detail is string => !!detail,
    ),
    missingCategory,
    categoryKind: 'EXPENSE',
    categoryId: null,
    draft: null,
    affects: ['cards', 'movements', 'dashboard', 'commitments'],
  };
}
