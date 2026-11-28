import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  agentReviewSchema,
  proposalItemStatusSchema,
  proposalItemViewSchema,
  type AgentProposal,
  type AgentReview,
  type UpdateProposalItemRequest,
} from '@platin/contracts';
import {
  AGENT_PROPOSAL_TTL_MS,
  AGENT_RESULT_TYPES,
  AGENT_UNDO_WINDOW_MS,
  type AgentResult,
  proposalUndoable,
} from '@platin/domain';
import { z } from 'zod';
import { ChargesService } from '../cards/charges.service';
import { AppException } from '../common/app-exception';
import { ClockService } from '../common/clock.service';
import { FixedService } from '../fixed/fixed.service';
import type { AgentProposal as ProposalRow, Prisma } from '../generated/prisma/client';
import { GoalsService } from '../goals/goals.service';
import { HoldingsService } from '../investments/holdings.service';
import { InvestmentsService } from '../investments/investments.service';
import { PrismaService } from '../prisma/prisma.service';
import { MerchantRulesService } from '../text-entry/merchant-rules.service';
import { TransactionsService } from '../transactions/transactions.service';
import { TransfersService } from '../transfers/transfers.service';
import { ActionTools, type MovementInput } from './tools/action-tools';
import type { ActionTool, DraftItem } from './tools/tool';

/** An item as saved: what the web sees plus the input that runs when confirming. */
const storedItemSchema = z.object({
  id: z.string(),
  tool: z.string(),
  input: z.unknown(),
  checked: z.boolean(),
  status: proposalItemStatusSchema,
  view: proposalItemViewSchema,
  error: z.string().nullable(),
});
type StoredItem = z.infer<typeof storedItemSchema>;

const resultsSchema = z.array(z.object({ type: z.enum(AGENT_RESULT_TYPES), id: z.string() }));

/** AGT-04/05: proposals, their confirmation (all or nothing), editing an item and "Deshacer". */
@Injectable()
export class ProposalsService {
  private readonly logger = new Logger(ProposalsService.name);
  private readonly tools: Map<string, ActionTool>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly transactions: TransactionsService,
    private readonly charges: ChargesService,
    private readonly transfers: TransfersService,
    private readonly goals: GoalsService,
    private readonly fixed: FixedService,
    private readonly rules: MerchantRulesService,
    private readonly investments: InvestmentsService,
    private readonly holdings: HoldingsService,
    private readonly actions: ActionTools,
  ) {
    this.tools = new Map(actions.all().map((tool) => [tool.name, tool]));
  }

  /**
   * The items of one answer become a proposal. Writing again replaces the open one of the
   * conversation ("no, con la visa"): the previous one is cancelled.
   */
  async create(
    userId: string,
    conversationId: string,
    items: DraftItem[],
    review: AgentReview | null = null,
    uploadId: string | null = null,
  ): Promise<ProposalRow> {
    const stored: StoredItem[] = items.map((item) => ({
      id: item.id,
      tool: item.tool,
      input: item.input,
      checked: (item.checked ?? true) && !item.view.missingCategory,
      status: 'PENDING',
      view: item.view,
      error: null,
    }));
    const [, proposal] = await this.prisma.$transaction([
      this.prisma.agentProposal.updateMany({
        where: { conversationId, userId, status: 'OPEN' },
        data: { status: 'CANCELLED' },
      }),
      this.prisma.agentProposal.create({
        data: {
          userId,
          conversationId,
          items: stored as unknown as Prisma.InputJsonValue,
          review: (review ?? undefined) as unknown as Prisma.InputJsonValue | undefined,
          expiresAt: new Date(this.clock.now().getTime() + AGENT_PROPOSAL_TTL_MS),
        },
      }),
    ]);
    if (uploadId) {
      await this.prisma.agentUpload.updateMany({
        where: { id: uploadId, userId },
        data: { proposalId: proposal.id },
      });
    }
    return proposal;
  }

  toDto(row: ProposalRow): AgentProposal {
    const now = this.clock.now();
    const status = row.status === 'OPEN' && row.expiresAt <= now ? 'EXPIRED' : row.status;
    const results = this.results(row);
    const undoable =
      row.status === 'CONFIRMED' && row.confirmedAt && proposalUndoable(results, row.confirmedAt, now);
    return {
      id: row.id,
      status,
      items: this.items(row).map(({ id, tool, checked, status: itemStatus, view, error }) => ({
        id,
        tool,
        checked,
        status: itemStatus,
        view,
        error,
      })),
      expiresAt: row.expiresAt.toISOString(),
      confirmedAt: row.confirmedAt?.toISOString() ?? null,
      undoUntil: undoable
        ? new Date((row.confirmedAt as Date).getTime() + AGENT_UNDO_WINDOW_MS).toISOString()
        : null,
      review: this.review(row),
    };
  }

  /**
   * AGT-04/05: runs the checked items in one transaction. Each one is checked again against
   * the current data by its own service. If one fails nothing is created, and the answer says
   * which one failed and why (its `error` code); the proposal stays open to fix it.
   */
  async confirm(userId: string, id: string, itemIds: string[]): Promise<AgentProposal> {
    const row = await this.open(userId, id);
    const items = this.items(row);
    const chosen = items.filter((item) => itemIds.includes(item.id) && item.status === 'PENDING');
    if (chosen.length === 0) {
      throw new AppException('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, 'Choose at least one item');
    }
    const missing = chosen.find((item) => item.view.missingCategory);
    if (missing) return this.fail(row, items, missing.id, 'CATEGORY_REQUIRED');

    let failing: string | null = null;
    try {
      const saved = await this.prisma.inTransaction(async (tx) => {
        const results: AgentResult[] = [];
        for (const item of chosen) {
          failing = item.id;
          results.push(...(await this.tool(item.tool).execute(tx, userId, item.input)));
        }
        failing = null;
        const next = items.map((item) =>
          chosen.includes(item) ? { ...item, status: 'DONE' as const, error: null } : item,
        );
        return tx.agentProposal.update({
          where: { id },
          data: {
            status: 'CONFIRMED',
            confirmedAt: this.clock.now(),
            items: next as unknown as Prisma.InputJsonValue,
            results: results as unknown as Prisma.InputJsonValue,
          },
        });
      });
      await this.discardFiles(id);
      return this.toDto(saved);
    } catch (error) {
      if (failing && (error instanceof AppException || error instanceof z.ZodError)) {
        const code = error instanceof AppException ? error.code : 'VALIDATION_FAILED';
        return this.fail(row, items, failing, code);
      }
      throw error;
    }
  }

  /** Check or uncheck, choose the category of a new movement, or mark it saved from its form. */
  async updateItem(
    userId: string,
    id: string,
    itemId: string,
    changes: UpdateProposalItemRequest,
  ): Promise<AgentProposal> {
    const row = await this.open(userId, id);
    const items = this.items(row);
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item || item.status === 'DONE') throw AppException.notFound('Item not found');
    let next: StoredItem = { ...item, error: null };
    if (changes.edited) next = { ...next, status: 'EDITED', checked: false };
    if (changes.categoryId) next = await this.withCategory(userId, next, changes.categoryId);
    if (changes.checked !== undefined && next.status === 'PENDING') {
      next = { ...next, checked: changes.checked && !next.view.missingCategory };
    }
    const saved = await this.prisma.agentProposal.update({
      where: { id },
      data: {
        items: items.map((candidate) => (candidate.id === itemId ? next : candidate)) as unknown as Prisma.InputJsonValue,
      },
    });
    return this.toDto(saved);
  }

  async cancel(userId: string, id: string): Promise<AgentProposal> {
    await this.open(userId, id);
    const saved = await this.prisma.agentProposal.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    await this.discardFiles(id);
    return this.toDto(saved);
  }

  /** "Se procesan y se borran": confirmed or cancelled, only the file's hash stays (IMP-05). */
  private async discardFiles(proposalId: string): Promise<void> {
    await this.prisma.agentUpload.updateMany({ where: { proposalId }, data: { data: null } });
  }

  /**
   * AGT-04 "Deshacer": for 5 minutes, deletes what the proposal created, with the same rules as
   * each delete (a charge whose statement already closed cannot be deleted, for instance).
   */
  async undo(userId: string, id: string): Promise<AgentProposal> {
    const row = await this.owned(userId, id);
    const results = this.results(row);
    if (
      row.status !== 'CONFIRMED' ||
      !row.confirmedAt ||
      !proposalUndoable(results, row.confirmedAt, this.clock.now())
    ) {
      throw new AppException('PROPOSAL_NOT_UNDOABLE', HttpStatus.CONFLICT, 'It can no longer be undone');
    }
    const saved = await this.prisma.inTransaction(async (tx) => {
      // Last created, first deleted.
      for (const result of [...results].reverse()) await this.remove(userId, result);
      return tx.agentProposal.update({ where: { id }, data: { status: 'UNDONE' } });
    });
    return this.toDto(saved);
  }

  /** The proposals of some messages, by id (the conversation view). */
  async byIds(userId: string, ids: string[]): Promise<Map<string, AgentProposal>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.agentProposal.findMany({ where: { userId, id: { in: ids } } });
    return new Map(rows.map((row) => [row.id, this.toDto(row)]));
  }

  private async remove(userId: string, result: AgentResult): Promise<void> {
    switch (result.type) {
      case 'TRANSACTION':
        return this.transactions.remove(userId, result.id);
      case 'CHARGE':
        return this.charges.remove(userId, result.id);
      case 'TRANSFER':
        return this.transfers.remove(userId, result.id);
      case 'GOAL':
        return this.goals.remove(userId, result.id);
      case 'FIXED':
        return this.fixed.remove(userId, result.id);
      case 'MERCHANT_RULE':
        return this.rules.remove(userId, result.id);
      case 'VALUATION':
        return this.investments.removeValuation(userId, result.id);
      case 'HOLDING_ADJUSTMENT':
        return this.holdings.removeAdjustment(userId, result.id);
      default:
        throw new AppException('PROPOSAL_NOT_UNDOABLE', HttpStatus.CONFLICT, 'It cannot be undone');
    }
  }

  /** A new movement with the category the person chose (AGT-06), or the closing's adjustment. */
  private async withCategory(userId: string, item: StoredItem, categoryId: string): Promise<StoredItem> {
    if (item.tool === 'cerrar_resumen') {
      await this.prisma.category.findFirstOrThrow({
        where: { id: categoryId, userId, archivedAt: null, kind: 'EXPENSE' },
      }).catch(() => {
        throw AppException.notFound('Category not found');
      });
      return {
        ...item,
        input: { ...(item.input as Record<string, unknown>), adjustmentCategoryId: categoryId },
        checked: true,
        view: { ...item.view, missingCategory: false, categoryId },
      };
    }
    if (item.tool !== 'crear_movimiento') {
      throw new AppException('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, 'Only new movements take a category');
    }
    const input = item.input as MovementInput;
    const category = await this.prisma.category.findFirst({
      where: { id: categoryId, userId, archivedAt: null, kind: input.type },
    });
    if (!category) throw AppException.notFound('Category not found');
    const source = input.cardId
      ? await this.prisma.creditCard.findFirst({ where: { id: input.cardId, userId } })
      : await this.prisma.account.findFirst({ where: { id: input.accountId ?? '', userId } });
    const next: MovementInput = { ...input, categoryId };
    return {
      ...item,
      input: next,
      checked: true,
      view: this.actions.movementView(next, category.name, source?.name ?? '', this.clock.today()),
    };
  }

  private async fail(
    row: ProposalRow,
    items: StoredItem[],
    itemId: string,
    code: string,
  ): Promise<AgentProposal> {
    this.logger.log(`Proposal ${row.id}: item ${itemId} failed with ${code}`);
    const saved = await this.prisma.agentProposal.update({
      where: { id: row.id },
      data: {
        items: items.map((item) =>
          item.id === itemId ? { ...item, error: code } : { ...item, error: null },
        ) as unknown as Prisma.InputJsonValue,
      },
    });
    return this.toDto(saved);
  }

  private tool(name: string): ActionTool {
    const tool = this.tools.get(name);
    if (!tool) throw new Error(`Unknown action tool ${name}`);
    return tool;
  }

  private async owned(userId: string, id: string): Promise<ProposalRow> {
    const row = await this.prisma.agentProposal.findFirst({ where: { id, userId } });
    if (!row) throw AppException.notFound('Proposal not found');
    return row;
  }

  /** Open and not expired: an expired one is marked as such (AGT-04). */
  private async open(userId: string, id: string): Promise<ProposalRow> {
    const row = await this.owned(userId, id);
    if (row.status === 'OPEN' && row.expiresAt <= this.clock.now()) {
      await this.prisma.agentProposal.update({ where: { id }, data: { status: 'EXPIRED' } });
      throw new AppException('PROPOSAL_EXPIRED', HttpStatus.GONE, 'The proposal expired');
    }
    if (row.status !== 'OPEN') {
      throw new AppException('PROPOSAL_NOT_OPEN', HttpStatus.CONFLICT, 'The proposal is no longer open');
    }
    return row;
  }

  private items(row: ProposalRow): StoredItem[] {
    return z.array(storedItemSchema).parse(row.items);
  }

  private review(row: ProposalRow): AgentReview | null {
    if (!row.review) return null;
    const parsed = agentReviewSchema.safeParse(row.review);
    return parsed.success ? parsed.data : null;
  }

  private results(row: ProposalRow): AgentResult[] {
    const parsed = resultsSchema.safeParse(row.results ?? []);
    return parsed.success ? parsed.data : [];
  }
}
