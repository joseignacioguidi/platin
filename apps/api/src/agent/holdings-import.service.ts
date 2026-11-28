import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type HoldingsMappingDto,
  holdingsMappingSchema,
  type HoldingsReview,
  type HoldingsReviewRow,
  type ProposalItemView,
  uuidSchema,
} from '@platin/contracts';
import {
  applyHoldingsMapping,
  type Currency,
  headersFingerprint,
  type InstrumentType,
  normalizeText,
  type ParsedHolding,
} from '@platin/domain';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import readXlsxFile from 'read-excel-file/node';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import type { Instrument } from '../generated/prisma/client';
import { InvestmentsService } from '../investments/investments.service';
import { PrismaService } from '../prisma/prisma.service';
import { AgentConfig } from './agent-config';
import { AgentUsageService } from './agent-usage.service';
import { holdingsPrompt } from './import-prompts';
import { LLM_CLIENT, type LlmClient } from './llm/llm-client';
import { PROPOSAL_TEXTS as T } from './proposal.texts';
import { type ReadTool, readTool, type ToolContext } from './tools/tool';
import { UploadsService } from './uploads.service';

/** A sheet of the file as text cells; numbers stay numbers until the format is known. */
interface RawSheet {
  name: string | null;
  rows: (string | number)[][];
}

/** "Solo los encabezados y hasta 10 filas" go to the model. */
const SAMPLE_ROWS = 12;
/** Rows looked at to find a known header (the title of a report may come first). */
const HEADER_SEARCH = 15;

const ITEM_AFFECTS = ['accounts', 'goals', 'dashboard'];

/** The type column of a broker, in words, to the catalog's types. */
const TYPE_WORDS: [RegExp, InstrumentType][] = [
  [/cedear/, 'CEDEAR'],
  [/\b(obligacion|on\b|obligaciones negociables)/, 'CORPORATE_BOND'],
  [/(bono|titulo publico|letra|lecap|boncap)/, 'BOND'],
  [/(fci|fondo|cuotaparte)/, 'MUTUAL_FUND'],
  [/(cripto|crypto|bitcoin)/, 'CRYPTO'],
  [/(accion|acciones|stock|equity)/, 'STOCK'],
];

/** IMP-06 to 09: reads a broker's holdings, maps its columns once per format and compares. */
@Injectable()
export class HoldingsImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly uploads: UploadsService,
    private readonly usage: AgentUsageService,
    private readonly investments: InvestmentsService,
    private readonly config: AgentConfig,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient | null,
  ) {}

  tool(): ReadTool {
    return readTool({
      name: 'importar_tenencias',
      description:
        'Lee la tenencia de un broker adjunta (CSV o XLSX, uploadId del mensaje), la compara con las inversiones y arma la propuesta y la tabla de revisión. accountId: la cuenta de las inversiones nuevas (si tiene varias cuentas y no la sabés, devuelve las cuentas para que preguntes). remap: true cuando la persona dice que las columnas quedaron mal.',
      input: z.object({
        uploadId: uuidSchema,
        accountId: uuidSchema.optional(),
        remap: z.boolean().default(false),
      }),
      run: (context, input) => this.run(context, input.uploadId, input.accountId, input.remap),
    });
  }

  private async run(
    context: ToolContext,
    uploadId: string,
    accountId: string | undefined,
    remap: boolean,
  ): Promise<unknown> {
    const { userId } = context;
    const { row, data } = await this.uploads.read(userId, uploadId);
    if (row.kind !== 'HOLDINGS') {
      throw new AppException('WRONG_FILE_KIND', HttpStatus.UNPROCESSABLE_ENTITY, 'This file is not a holdings file');
    }
    await this.usage.assertCanImport(userId);
    const sheets = await this.sheets(row.mimeType, data);
    const found = await this.mapping(context, sheets, remap);
    if (found.mapping.fileType === 'OPERATIONS') {
      return {
        operations: true,
        instruction:
          'El archivo es un listado de operaciones (compras y ventas), no una tenencia. Decile a la persona que platin importa la tenencia actual y pedile ese archivo; importar operaciones queda para más adelante.',
      };
    }
    const sheet = sheets.find((candidate) => candidate.name === found.mapping.sheet) ?? sheets[0];
    const { holdings, skipped } = applyHoldingsMapping(
      textRows(sheet.rows, found.mapping.numberFormat),
      found.mapping,
    );
    if (holdings.length === 0) {
      throw new AppException('UNREADABLE_HOLDINGS', HttpStatus.UNPROCESSABLE_ENTITY, 'No instruments found');
    }

    const overview = await this.investments.overview(userId);
    const linked = overview.accounts.flatMap((account) =>
      account.pockets
        .filter((pocket) => pocket.pricing.mode === 'MARKET' && pocket.pricing.listing)
        .map((pocket) => ({
          pocketId: pocket.id,
          instrumentId: pocket.pricing.listing?.id as string,
          units: new Decimal(pocket.pricing.units ?? '0').toFixed(),
          name: `${account.name} › ${pocket.name}`,
        })),
    );
    const account = await this.accountFor(userId, accountId);
    const needsAccount = 'needsAccount' in account;

    const rows: HoldingsReviewRow[] = [];
    const before = context.items.length;
    for (const holding of holdings) {
      rows.push(await this.row(context, holding, linked, needsAccount ? null : account));
    }
    if (needsAccount && rows.some((entry) => entry.status === 'NEW' || entry.status === 'UNRECOGNIZED')) {
      // Asked first: nothing of this file goes in the proposal yet.
      context.items.splice(before);
      return account;
    }

    const review: HoldingsReview = {
      kind: 'HOLDINGS',
      fileName: row.fileName,
      accountName: needsAccount ? null : account.name,
      mapping: found.source,
      skipped,
      rows,
    };
    context.review = review;
    context.uploadId = row.id;
    const count = (status: HoldingsReviewRow['status']) => rows.filter((entry) => entry.status === status).length;
    return {
      account: review.accountName,
      mapping: found.source === 'SAVED' ? 'formato conocido, sin llamar al modelo' : 'formato nuevo',
      new: count('NEW'),
      adjust: count('ADJUST'),
      same: count('SAME'),
      unrecognized: count('UNRECOGNIZED'),
      toReview: count('REVIEW'),
      skippedRows: skipped,
      instruction:
        'La tabla de revisión y la propuesta ya se muestran. Resumí en una o dos líneas qué cambia. Si una corrección de cantidad es una compra que no se cargó, ofrecé cargarla como inversión. Si la persona dice que las columnas están mal, llamá de nuevo con remap: true.',
    };
  }

  /** IMP-07/08: what to propose for one instrument of the file. */
  private async row(
    context: ToolContext,
    holding: ParsedHolding,
    linked: { pocketId: string; instrumentId: string; units: string; name: string }[],
    account: { id: string; name: string } | null,
  ): Promise<HoldingsReviewRow> {
    const value = this.valueOf(holding);
    const base: HoldingsReviewRow = {
      ticker: holding.ticker,
      description: holding.description,
      quantity: holding.quantity,
      value,
      status: 'UNRECOGNIZED',
      instrument: null,
      current: null,
      reason: null,
      itemId: null,
    };
    const candidates = await this.instrumentsFor(holding);
    if (candidates.length > 1) {
      return { ...base, status: 'REVIEW', reason: 'SEVERAL_INSTRUMENTS' };
    }
    const instrument = candidates[0];
    if (!instrument) {
      // IMP-08: by hand with its valuation (INV-01), unchecked: the person decides.
      if (!account || !value) return base;
      const itemId = randomUUID();
      const name = (holding.ticker ?? holding.description ?? 'Inversión').slice(0, 40);
      context.items.push({
        id: itemId,
        tool: 'gestionar_cuenta',
        input: {
          action: 'createPocket',
          accountId: account.id,
          data: {
            name,
            kind: 'INVESTMENT',
            currency: value.currency,
            instrument: typeOf(holding.type) ?? 'OTHER',
            initialBalance: value.amount,
          },
        },
        view: view(T.newManualInvestment(name), [account.name], value),
        checked: false,
      });
      return { ...base, itemId };
    }
    const label = `${instrument.symbol} · ${instrument.name}`;
    const mine = linked.filter((pocket) => pocket.instrumentId === instrument.id);
    if (mine.length > 1) {
      return { ...base, status: 'REVIEW', instrument: label, reason: 'SEVERAL_INVESTMENTS' };
    }
    if (mine.length === 1) {
      const [pocket] = mine;
      const difference = new Decimal(holding.quantity).minus(pocket.units);
      if (difference.isZero()) return { ...base, status: 'SAME', instrument: label, current: pocket.units };
      // INV-10: corrects the units without moving money.
      const itemId = randomUUID();
      const units = difference.abs().toFixed();
      context.items.push({
        id: itemId,
        tool: 'gestionar_inversion',
        input: {
          action: 'adjustment',
          pocketId: pocket.pocketId,
          data: {
            date: context.today,
            units,
            direction: difference.isPositive() ? 'IN' : 'OUT',
            note: 'Diferencia con el broker',
          },
        },
        view: view(T.adjustUnits(instrument.symbol, difference.isPositive() ? `+${units}` : `-${units}`), [pocket.name], null),
      });
      return { ...base, status: 'ADJUST', instrument: label, current: pocket.units, itemId };
    }
    if (!account) return { ...base, status: 'NEW', instrument: label };
    // INV-16 / ADR 0045: a new linked investment starts at its current value. Without a price in
    // the catalog the file's value is what it is worth today.
    const hasPrice = await this.prisma.instrumentPrice.findFirst({ where: { instrumentId: instrument.id } });
    const itemId = randomUUID();
    context.items.push({
      id: itemId,
      tool: 'gestionar_cuenta',
      input: {
        action: 'createPocket',
        accountId: account.id,
        data: {
          name: instrument.symbol.slice(0, 40),
          kind: 'INVESTMENT',
          currency: instrument.currency,
          instrument: instrument.type,
          holding: {
            instrumentId: instrument.id,
            units: holding.quantity,
            ...(!hasPrice && value ? { cost: value.amount } : {}),
          },
        },
      },
      view: view(T.newInvestment(instrument.symbol, holding.quantity), [account.name, instrument.name], value),
    });
    return { ...base, status: 'NEW', instrument: label, itemId };
  }

  /** Value of the row: its value column, or quantity × price. */
  private valueOf(holding: ParsedHolding): HoldingsReviewRow['value'] {
    const currency: Currency = holding.currency ?? 'ARS';
    const amount = holding.value
      ? new Decimal(holding.value)
      : holding.price
        ? new Decimal(holding.quantity).times(holding.price)
        : null;
    return amount && amount.isPositive() ? { amount: amount.toFixed(2), currency } : null;
  }

  /**
   * By ticker (`externalId` or `symbol`) and type. Without a type, the currency decides: "AAPL"
   * in pesos is a CEDEAR and in dollars a stock. A fund goes by its name.
   */
  private async instrumentsFor(holding: ParsedHolding): Promise<Instrument[]> {
    const type = typeOf(holding.type);
    if (holding.ticker) {
      const ticker = holding.ticker.toUpperCase();
      const matches = await this.prisma.instrument.findMany({
        where: {
          active: true,
          OR: [
            { externalId: { equals: ticker, mode: 'insensitive' } },
            { symbol: { equals: ticker, mode: 'insensitive' } },
          ],
          ...(type ? { type } : {}),
        },
      });
      if (matches.length <= 1 || type) return matches;
      const byCurrency = matches.filter((instrument) =>
        holding.currency === 'USD'
          ? instrument.type === 'STOCK' || instrument.currency === 'USD'
          : instrument.type === 'CEDEAR' || instrument.currency === 'ARS',
      );
      return byCurrency.length ? byCurrency : matches;
    }
    if (holding.description && (type === 'MUTUAL_FUND' || !type)) {
      const name = normalizeText(holding.description);
      const funds = await this.prisma.instrument.findMany({ where: { active: true, type: 'MUTUAL_FUND' } });
      return funds.filter((fund) => normalizeText(fund.name) === name || normalizeText(fund.externalId) === name);
    }
    return [];
  }

  private async accountFor(userId: string, accountId?: string) {
    const accounts = await this.prisma.account.findMany({
      where: { userId, archivedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    if (accountId) {
      const account = accounts.find((candidate) => candidate.id === accountId);
      if (!account) throw AppException.notFound('Account not found');
      return account;
    }
    if (accounts.length === 1) return accounts[0];
    return {
      needsAccount: true as const,
      accounts: accounts.map((account) => ({ id: account.id, name: account.name })),
      instruction: 'Preguntale con ofrecer_opciones en qué cuenta van las inversiones nuevas y llamá de nuevo con accountId.',
    };
  }

  /** CSV (`,`, `;` or tab) or XLSX, as rows of cells. */
  private async sheets(mimeType: string, data: Buffer): Promise<RawSheet[]> {
    if (mimeType === 'text/csv') return [{ name: null, rows: parseCsv(decodeText(data)) }];
    try {
      const sheets = await readXlsxFile(data);
      return sheets.map((sheet) => ({
        name: sheet.sheet,
        rows: sheet.data.map((row) =>
          row.map((cell) =>
            cell === null || cell === undefined
              ? ''
              : typeof cell === 'number'
                ? cell
                : cell instanceof Date
                  ? cell.toISOString().slice(0, 10)
                  : String(cell),
          ),
        ),
      }));
    } catch {
      throw new AppException('UNREADABLE_FILE', HttpStatus.UNPROCESSABLE_ENTITY, 'The Excel file could not be opened');
    }
  }

  /**
   * IMP-06 "Mapeo de archivos": a saved mapping whose header fingerprint is in the first rows
   * (the person's own first, then the global one); otherwise the model, with the headers and up
   * to 10 rows per sheet, and the result is saved. `remap` asks the model again and saves it for
   * the person.
   */
  private async mapping(
    context: ToolContext,
    sheets: RawSheet[],
    remap: boolean,
  ): Promise<{ mapping: HoldingsMappingDto; source: 'SAVED' | 'MODEL' }> {
    const candidates = sheets.flatMap((sheet) =>
      sheet.rows.slice(0, HEADER_SEARCH).map((row, index) => ({
        sheet: sheet.name,
        index,
        fingerprint: headersFingerprint(row.map(String)),
      })),
    );
    if (!remap) {
      const saved = await this.prisma.importMapping.findMany({
        where: {
          fingerprint: { in: candidates.map((candidate) => candidate.fingerprint) },
          OR: [{ userId: context.userId }, { userId: null }],
        },
      });
      const own = saved.find((entry) => entry.userId === context.userId) ?? saved.find((entry) => entry.userId === null);
      if (own) {
        const parsed = holdingsMappingSchema.safeParse(own.mapping);
        if (parsed.success) return { mapping: parsed.data, source: 'SAVED' };
      }
    }
    if (!this.llm) throw new AppException('AGENT_UNAVAILABLE', HttpStatus.SERVICE_UNAVAILABLE, 'No AI provider');
    const sample = sheets
      .map((sheet) =>
        [
          `Hoja: ${sheet.name ?? '(CSV)'}`,
          ...sheet.rows.slice(0, SAMPLE_ROWS).map((row, index) => `${index}: ${row.map(String).join(' | ')}`),
        ].join('\n'),
      )
      .join('\n\n');
    const result = await this.llm.extract({
      model: this.config.filesModel,
      system: holdingsPrompt(),
      user: sample,
      schemaName: 'holdings_mapping',
      schema: z.toJSONSchema(holdingsMappingSchema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>,
    });
    const parsed = holdingsMappingSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new AppException('UNREADABLE_HOLDINGS', HttpStatus.UNPROCESSABLE_ENTITY, 'Could not map the columns');
    }
    const mapping = parsed.data;
    const header = candidates.find(
      (candidate) => candidate.sheet === (mapping.sheet ?? sheets[0].name) && candidate.index === mapping.headerRow,
    );
    if (header) {
      const userId = remap ? context.userId : null;
      const existing = await this.prisma.importMapping.findFirst({
        where: { fingerprint: header.fingerprint, userId },
      });
      const stored = mapping as unknown as object;
      if (existing) {
        await this.prisma.importMapping.update({ where: { id: existing.id }, data: { mapping: stored } });
      } else {
        await this.prisma.importMapping.create({
          data: { fingerprint: header.fingerprint, userId, mapping: stored },
        });
      }
    }
    return { mapping, source: 'MODEL' };
  }
}

function view(
  title: string,
  details: string[],
  amount: { amount: string; currency: Currency } | null,
): ProposalItemView {
  return {
    title,
    amount,
    details,
    missingCategory: false,
    categoryKind: null,
    categoryId: null,
    draft: null,
    affects: ITEM_AFFECTS,
  };
}

function typeOf(text: string | null): InstrumentType | null {
  if (!text) return null;
  const value = normalizeText(text);
  return TYPE_WORDS.find(([pattern]) => pattern.test(value))?.[1] ?? null;
}

/** Excel numbers in the file's format, so `applyHoldingsMapping` reads them like text ones. */
function textRows(rows: (string | number)[][], format: HoldingsMappingDto['numberFormat']): string[][] {
  return rows.map((row) =>
    row.map((cell) =>
      typeof cell === 'number' ? (format === 'COMMA_DECIMAL' ? String(cell).replace('.', ',') : String(cell)) : cell,
    ),
  );
}

/** UTF-8, or Windows-1252 when that is not valid (old Excel exports). */
function decodeText(data: Buffer): string {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(data).replace(/^\uFEFF/, '');
  return text.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(data) : text;
}

/** A CSV with `,`, `;` or tab (the one that splits the first lines best), with quotes. */
export function parseCsv(text: string): string[][] {
  const lines = text.split(/\r?\n/).slice(0, 5);
  const delimiter = [',', ';', '\t']
    .map((candidate) => ({ candidate, count: Math.min(...lines.filter(Boolean).map((line) => line.split(candidate).length)) }))
    .sort((a, b) => b.count - a.count)[0].candidate;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
