import { HttpStatus, Injectable } from '@nestjs/common';
import {
  adjustBalanceRequestSchema,
  amountSchema,
  changeFixedAmountRequestSchema,
  closeStatementRequestSchema,
  confirmTransactionsRequestSchema,
  createAccountRequestSchema,
  createCardRequestSchema,
  createCategoryRequestSchema,
  createChargeRequestSchema,
  createFixedRequestSchema,
  createGoalRequestSchema,
  createMerchantRuleRequestSchema,
  createPocketRequestSchema,
  createTransactionRequestSchema,
  createTransferRequestSchema,
  createValuationsRequestSchema,
  currencySchema,
  holdingAdjustmentRequestSchema,
  holdingRequestSchema,
  localDateSchema,
  payStatementRequestSchema,
  type ProposalItemView,
  putAliasesRequestSchema,
  termDepositRequestSchema,
  updateAccountRequestSchema,
  updateCardRequestSchema,
  updateCategoryRequestSchema,
  updateChargeRequestSchema,
  updateFixedRequestSchema,
  updateGoalRequestSchema,
  updateMerchantRuleRequestSchema,
  updatePocketRequestSchema,
  updateTransactionRequestSchema,
  uuidSchema,
} from '@platin/contracts';
import {
  addDays,
  categoryByMerchantRules,
  compareDates,
  type Currency,
  isCardCurrency,
  Money,
  parseLocalDate,
} from '@platin/domain';
import { z } from 'zod';
import { AccountsService } from '../../accounts/accounts.service';
import { PocketsService } from '../../accounts/pockets.service';
import { CardsService } from '../../cards/cards.service';
import { ChargesService } from '../../cards/charges.service';
import { StatementsService } from '../../cards/statements.service';
import { CategoriesService } from '../../categories/categories.service';
import { AppException } from '../../common/app-exception';
import { CurrenciesService } from '../../common/currencies.service';
import { FixedService } from '../../fixed/fixed.service';
import { GoalsService } from '../../goals/goals.service';
import { HoldingsService } from '../../investments/holdings.service';
import { InvestmentsService } from '../../investments/investments.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AliasesService } from '../../text-entry/aliases.service';
import { MerchantRulesService } from '../../text-entry/merchant-rules.service';
import { TextEntryService } from '../../text-entry/text-entry.service';
import { TransactionsService } from '../../transactions/transactions.service';
import { TransfersService } from '../../transfers/transfers.service';
import { PROPOSAL_TEXTS as T } from '../proposal.texts';
import { type ActionTool, actionTool, type ToolContext } from './tool';

/** What a new income, expense or card charge saves until it is confirmed. */
const movementInputSchema = z.object({
  kind: z.enum(['TRANSACTION', 'CHARGE']),
  type: z.enum(['EXPENSE', 'INCOME']),
  pocketId: uuidSchema.nullable(),
  accountId: uuidSchema.nullable(),
  cardId: uuidSchema.nullable(),
  categoryId: uuidSchema.nullable(),
  amount: amountSchema,
  currency: currencySchema,
  date: localDateSchema,
  description: z.string(),
  installments: z.number().int().min(1).max(60),
  amountIs: z.enum(['TOTAL', 'INSTALLMENT']),
  startInstallment: z.number().int().min(1),
  startStatement: z.enum(['OPEN', 'PREVIOUS']),
});
export type MovementInput = z.infer<typeof movementInputSchema>;

const AFFECTS = {
  movement: ['movements', 'accounts', 'dashboard', 'commitments', 'goals'],
  charge: ['cards', 'movements', 'dashboard', 'commitments'],
  fixed: ['fixed', 'commitments', 'dashboard'],
  goal: ['goals', 'plan'],
  investment: ['accounts', 'goals', 'dashboard'],
  account: ['accounts', 'plan', 'dashboard'],
  card: ['cards', 'plan'],
  category: ['categories', 'text-entry'],
};

/** Amounts in a detail go as a token: the web shows them with pl-money ("ocultar montos"). */
const money = (amount: string, currency: Currency) =>
  `{{money:${Money.of(amount, currency).toString()}:${currency}}}`;

/** Shorthand for an item without an amount nor a quick-entry draft. */
function view(
  title: string,
  details: (string | null | undefined)[],
  affects: string[],
  amount: { amount: string; currency: Currency } | null = null,
): ProposalItemView {
  return {
    title,
    amount,
    details: details.filter((detail): detail is string => !!detail),
    missingCategory: false,
    categoryKind: null,
    categoryId: null,
    draft: null,
    affects,
  };
}

/** AGT-04: the actions the agent can propose. None writes until the person confirms. */
@Injectable()
export class ActionTools {
  constructor(
    private readonly prisma: PrismaService,
    private readonly textEntry: TextEntryService,
    private readonly currencies: CurrenciesService,
    private readonly transactions: TransactionsService,
    private readonly charges: ChargesService,
    private readonly transfers: TransfersService,
    private readonly statements: StatementsService,
    private readonly cards: CardsService,
    private readonly accounts: AccountsService,
    private readonly pockets: PocketsService,
    private readonly categories: CategoriesService,
    private readonly rules: MerchantRulesService,
    private readonly aliases: AliasesService,
    private readonly fixed: FixedService,
    private readonly goals: GoalsService,
    private readonly investments: InvestmentsService,
    private readonly holdings: HoldingsService,
  ) {}

  all(): ActionTool[] {
    return [
      this.createMovement(),
      this.editMovement(),
      this.confirmPending(),
      this.createTransfer(),
      this.payStatement(),
      this.closeStatement(),
      this.manageFixed(),
      this.manageGoal(),
      this.manageInvestment(),
      this.adjustBalance(),
      this.manageAccount(),
      this.manageCard(),
      this.manageCategory(),
    ];
  }

  // ---------- Incomes, expenses and card charges ----------

  private createMovement(): ActionTool {
    return actionTool({
      name: 'crear_movimiento',
      description:
        'Propone un gasto o un ingreso en una cuenta, o un consumo con tarjeta (en 1 o varias cuotas, también una compra ya empezada). Sin cuenta ni tarjeta va a la cuenta que más usa. Una fecha futura lo deja programado (solo en cuentas). Si no sabés la categoría, no la pongas: se busca por las reglas de comercio y, si no, la persona la elige.',
      input: z
        .object({
          type: z.enum(['EXPENSE', 'INCOME']),
          amount: amountSchema,
          currency: currencySchema.default('ARS'),
          accountId: uuidSchema.optional(),
          cardId: uuidSchema.optional(),
          categoryId: uuidSchema.optional(),
          date: localDateSchema.optional(),
          description: z.string().trim().max(120).default(''),
          installments: z.number().int().min(1).max(60).default(1),
          /** The amount is the total or each installment (as the bank shows it). */
          amountIs: z.enum(['TOTAL', 'INSTALLMENT']).default('TOTAL'),
          startInstallment: z.number().int().min(1).default(1),
          startStatement: z.enum(['OPEN', 'PREVIOUS']).default('OPEN'),
        })
        .refine((input) => !(input.accountId && input.cardId), 'Elegí una cuenta o una tarjeta'),
      prepare: (context, input) => this.prepareMovement(context, input),
      execute: async (tx, userId, stored) => {
        const input = movementInputSchema.parse(stored);
        if (!input.categoryId) {
          throw new AppException('CATEGORY_REQUIRED', HttpStatus.UNPROCESSABLE_ENTITY, 'Choose a category');
        }
        if (input.kind === 'CHARGE') {
          const request = createChargeRequestSchema.parse({
            date: input.date,
            description: input.description || (await this.categoryName(userId, input.categoryId)),
            categoryId: input.categoryId,
            ...(input.amountIs === 'INSTALLMENT'
              ? { installmentAmount: input.amount }
              : { totalAmount: input.amount }),
            currency: input.currency,
            installmentsCount: input.installments,
            startInstallment: input.startInstallment,
            startStatement: input.startStatement,
          });
          const id = await this.charges.createIn(tx, userId, input.cardId as string, request, 'AGENT');
          return [{ type: 'CHARGE', id }];
        }
        const request = createTransactionRequestSchema.parse({
          type: input.type,
          pocketId: input.pocketId,
          categoryId: input.categoryId,
          amount: input.amount,
          date: input.date,
          description: input.description || undefined,
        });
        const id = await this.transactions.createIn(tx, userId, request, 'AGENT');
        return [{ type: 'TRANSACTION', id }];
      },
    });
  }

  /** The category, the account balance or card, and the item as the web shows it. */
  async prepareMovement(
    context: ToolContext,
    input: {
      type: 'EXPENSE' | 'INCOME';
      amount: string;
      currency: Currency;
      accountId?: string;
      cardId?: string;
      categoryId?: string;
      date?: string;
      description: string;
      installments: number;
      amountIs: 'TOTAL' | 'INSTALLMENT';
      startInstallment: number;
      startStatement: 'OPEN' | 'PREVIOUS';
    },
  ) {
    const { userId, today } = context;
    const date = parseLocalDate(input.date ?? today);
    await this.currencies.assertEnabled(userId, input.currency);
    let pocketId: string | null = null;
    let accountId: string | null = null;
    let sourceName: string;
    if (input.cardId) {
      const card = await this.cards.getActive(userId, input.cardId);
      if (input.type === 'INCOME') {
        throw new AppException('INCOME_ON_CARD', HttpStatus.UNPROCESSABLE_ENTITY, 'An income cannot go to a card');
      }
      if (!isCardCurrency(input.currency)) {
        throw new AppException('CARD_CURRENCY', HttpStatus.UNPROCESSABLE_ENTITY, 'Cards are in pesos or dollars');
      }
      if (compareDates(date, today) > 0) {
        throw new AppException(
          'CARD_CANNOT_BE_SCHEDULED',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'Card purchases are not scheduled',
        );
      }
      if (input.startInstallment > input.installments) {
        throw new AppException(
          'VALIDATION_FAILED',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'The starting installment cannot be over the number of installments',
        );
      }
      sourceName = card.name;
    } else {
      if (input.installments > 1) {
        throw new AppException(
          'INSTALLMENTS_WITHOUT_CARD',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'Installments go with a card',
        );
      }
      const account = await this.accountFor(userId, input.accountId ?? null, input.currency);
      const pocket = account.pockets.find((p) => p.kind === 'AVAILABLE' && p.currency === input.currency);
      if (!pocket) {
        throw new AppException(
          'NO_BALANCE_IN_CURRENCY',
          HttpStatus.UNPROCESSABLE_ENTITY,
          `${account.name} has no balance in ${input.currency}`,
        );
      }
      pocketId = pocket.id;
      accountId = account.id;
      sourceName = account.name;
    }
    const categoryId = await this.categoryFor(userId, input.type, input.description, input.categoryId);
    const category = categoryId
      ? await this.prisma.category.findFirst({ where: { id: categoryId, userId } })
      : null;
    const stored: MovementInput = {
      kind: input.cardId ? 'CHARGE' : 'TRANSACTION',
      type: input.type,
      pocketId,
      accountId,
      cardId: input.cardId ?? null,
      categoryId,
      amount: input.amount,
      currency: input.currency,
      date,
      description: input.description,
      installments: input.installments,
      amountIs: input.amountIs,
      startInstallment: input.startInstallment,
      startStatement: input.startStatement,
    };
    return { input: stored, view: this.movementView(stored, category?.name ?? null, sourceName, today) };
  }

  movementView(
    input: MovementInput,
    categoryName: string | null,
    sourceName: string,
    today: string,
  ): ProposalItemView {
    const total =
      input.amountIs === 'INSTALLMENT'
        ? Money.of(input.amount, input.currency).times(input.installments).toString()
        : input.amount;
    const each = Money.of(total, input.currency).split(input.installments)[0];
    const details = [
      categoryName ?? T.noCategory,
      sourceName,
      input.installments > 1
        ? T.installments(input.installments, money(each.toString(), input.currency), input.startInstallment)
        : null,
      input.date === today
        ? T.today
        : input.date === addDays(parseLocalDate(today), -1)
          ? T.yesterday
          : compareDates(parseLocalDate(input.date), parseLocalDate(today)) > 0
            ? T.scheduled(input.date)
            : input.date,
      input.description || null,
    ];
    return {
      title: input.kind === 'CHARGE' ? T.charge : T.types[input.type],
      amount: { amount: total, currency: input.currency },
      details: details.filter((detail): detail is string => !!detail),
      missingCategory: input.categoryId === null,
      categoryKind: input.type,
      categoryId: input.categoryId,
      // "Editar" (AGT-04): the quick entry with these data. Started purchases go by their form.
      draft:
        input.startInstallment > 1 || input.amountIs === 'INSTALLMENT'
          ? null
          : {
              type: input.type,
              amount: total,
              currency: input.currency,
              source:
                input.kind === 'CHARGE'
                  ? { kind: 'CARD', id: input.cardId as string }
                  : { kind: 'ACCOUNT', id: input.accountId as string },
              pocketId: input.pocketId,
              installments: input.installments,
              date: input.date,
              description: input.description,
              categoryId: input.categoryId,
            },
      affects: input.kind === 'CHARGE' ? AFFECTS.charge : AFFECTS.movement,
    };
  }

  /** The account named, or the one with a balance in that currency the person uses most. */
  private async accountFor(userId: string, accountId: string | null, currency: Currency) {
    if (accountId) {
      const account = await this.prisma.account.findFirst({
        where: { id: accountId, userId, archivedAt: null },
        include: { pockets: { where: { archivedAt: null } } },
      });
      if (!account) throw AppException.notFound('Account not found');
      return account;
    }
    const last = await this.textEntry.lastUsed(userId);
    const candidates = await this.prisma.account.findMany({
      where: {
        userId,
        archivedAt: null,
        pockets: { some: { kind: 'AVAILABLE', currency, archivedAt: null } },
      },
      include: { pockets: { where: { archivedAt: null } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const preferred =
      (last?.kind === 'ACCOUNT' && candidates.find((account) => account.id === last.id)) ||
      candidates[0];
    if (!preferred) {
      throw new AppException(
        'NO_BALANCE_IN_CURRENCY',
        HttpStatus.UNPROCESSABLE_ENTITY,
        `No account has a balance in ${currency}`,
      );
    }
    return preferred;
  }

  /** The order of "Carga por texto": own rules, global rules, then the model's suggestion. */
  private async categoryFor(
    userId: string,
    kind: 'EXPENSE' | 'INCOME',
    description: string,
    suggested: string | undefined,
  ): Promise<string | null> {
    const [context, categories] = await Promise.all([
      this.textEntry.context(userId),
      this.prisma.category.findMany({
        where: { userId, archivedAt: null, systemKey: null },
        select: { id: true, name: true, kind: true },
      }),
    ]);
    const byRule = description
      ? categoryByMerchantRules(description, kind, { ...context, categories })
      : null;
    if (byRule) return byRule;
    if (!suggested) return null;
    const category = categories.find((c) => c.id === suggested);
    if (!category || category.kind !== kind) {
      throw new AppException(
        'CATEGORY_KIND_MISMATCH',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'That category is not one of the person\'s categories of that type',
      );
    }
    return category.id;
  }

  private async categoryName(userId: string, id: string): Promise<string> {
    const category = await this.prisma.category.findFirst({ where: { id, userId } });
    return category?.name ?? '—';
  }

  private editMovement(): ActionTool {
    const input = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('TRANSACTION'), id: uuidSchema, changes: updateTransactionRequestSchema }),
      z.object({ kind: z.literal('CHARGE'), id: uuidSchema, changes: updateChargeRequestSchema }),
    ]);
    return actionTool({
      name: 'editar_movimiento',
      description:
        'Propone cambios en un ingreso o gasto (kind TRANSACTION) o en un consumo con tarjeta (kind CHARGE) que buscaste antes.',
      input,
      prepare: async ({ userId }, value) => {
        const current =
          value.kind === 'TRANSACTION'
            ? await this.transactions.get(userId, value.id)
            : await this.charges.get(userId, value.id);
        const name = 'description' in current ? current.description : null;
        return {
          input: value,
          view: view(T.edit, [name, ...Object.keys(value.changes).map((key) => T.field(key))], value.kind === 'CHARGE' ? AFFECTS.charge : AFFECTS.movement),
        };
      },
      execute: async (_tx, userId, stored) => {
        const value = input.parse(stored);
        if (value.kind === 'TRANSACTION') await this.transactions.update(userId, value.id, value.changes);
        else await this.charges.update(userId, value.id, value.changes);
        return [{ type: 'CHANGE', id: value.id }];
      },
    });
  }

  private confirmPending(): ActionTool {
    return actionTool({
      name: 'confirmar_pendiente',
      description: 'Propone confirmar movimientos pendientes, con el monto y la fecha reales si cambiaron.',
      input: confirmTransactionsRequestSchema,
      prepare: async ({ userId }, value) => {
        const rows = await this.prisma.transaction.findMany({
          where: { userId, id: { in: value.items.map((item) => item.id) }, status: 'PENDING' },
          include: { category: true },
        });
        if (rows.length !== value.items.length) throw AppException.notFound('Pending movement not found');
        return {
          input: value,
          view: view(
            T.confirmPending(rows.length),
            rows.map((row) => row.description ?? row.category?.name ?? '—'),
            AFFECTS.movement,
          ),
        };
      },
      execute: async (_tx, userId, stored) => {
        const value = confirmTransactionsRequestSchema.parse(stored);
        await this.transactions.confirm(userId, value);
        return value.items.map((item) => ({ type: 'CHANGE' as const, id: item.id }));
      },
    });
  }

  // ---------- Money between pockets and cards ----------

  private createTransfer(): ActionTool {
    return actionTool({
      name: 'crear_transferencia',
      description:
        'Propone una transferencia entre apartados o cuentas: pasar plata, comprar o vender moneda (con los dos montos), invertir o rescatar (con la cantidad si la inversión está vinculada a un instrumento).',
      input: createTransferRequestSchema,
      prepare: async ({ userId }, value) => {
        const [from, to] = await Promise.all([
          this.pockets.getOwned(userId, value.fromPocketId),
          this.pockets.getOwned(userId, value.toPocketId),
        ]);
        return {
          input: value,
          view: view(
            T.transfer,
            [T.fromTo(pocketName(from), pocketName(to)), value.amountIn ? money(value.amountIn, to.currency) : null, value.date],
            AFFECTS.movement,
            { amount: value.amountOut, currency: from.currency },
          ),
        };
      },
      execute: async (_tx, userId, stored) => {
        const transfer = await this.transfers.create(userId, createTransferRequestSchema.parse(stored));
        return [{ type: 'TRANSFER', id: transfer.id }];
      },
    });
  }

  private payStatement(): ActionTool {
    const input = payStatementRequestSchema.extend({ statementId: uuidSchema });
    return actionTool({
      name: 'pagar_resumen',
      description: 'Propone pagar, total o en parte, la parte en pesos o en dólares de un resumen de tarjeta desde un apartado.',
      input,
      prepare: async ({ userId }, value) => {
        const [statement, pocket] = await Promise.all([
          this.statements.detail(userId, value.statementId),
          this.pockets.getOwned(userId, value.pocketId),
        ]);
        return {
          input: value,
          view: view(T.payStatement, [statement.cardName, T.from(pocketName(pocket)), value.date], AFFECTS.charge, {
            amount: value.amount,
            currency: value.currency,
          }),
        };
      },
      execute: async (_tx, userId, stored) => {
        const { statementId, ...request } = input.parse(stored);
        await this.statements.pay(userId, statementId, request);
        return [{ type: 'CHANGE', id: statementId }];
      },
    });
  }

  private closeStatement(): ActionTool {
    const input = closeStatementRequestSchema.extend({ statementId: uuidSchema });
    return actionTool({
      name: 'cerrar_resumen',
      description:
        'Propone cerrar un resumen con los totales que dice el banco; la diferencia (intereses, impuestos, sellos) queda como ajuste en la categoría que se indique.',
      input,
      prepare: async ({ userId }, value) => {
        const statement = await this.statements.detail(userId, value.statementId);
        return {
          input: value,
          view: view(
            T.closeStatement,
            [
              statement.cardName,
              value.bankTotalArs ? money(value.bankTotalArs, 'ARS') : null,
              value.bankTotalUsd ? money(value.bankTotalUsd, 'USD') : null,
            ],
            AFFECTS.charge,
          ),
        };
      },
      execute: async (_tx, userId, stored) => {
        const { statementId, ...request } = input.parse(stored);
        await this.statements.close(userId, statementId, request);
        return [{ type: 'CHANGE', id: statementId }];
      },
    });
  }

  // ---------- Fixed items and goals ----------

  private manageFixed(): ActionTool {
    const input = z.discriminatedUnion('action', [
      z.object({ action: z.literal('create'), data: createFixedRequestSchema }),
      z.object({ action: z.literal('update'), fixedId: uuidSchema, data: updateFixedRequestSchema }),
      z.object({ action: z.literal('amount'), fixedId: uuidSchema, data: changeFixedAmountRequestSchema }),
    ]);
    return actionTool({
      name: 'gestionar_fijo',
      description:
        'Propone crear un fijo (action create), editarlo (update) o cambiar su monto desde un mes (amount).',
      input,
      prepare: async ({ userId }, value) => {
        if (value.action === 'create') {
          return {
            input: value,
            view: view(T.newFixed(value.data.name), [T.day(value.data.dayOfMonth), value.data.startPeriod], AFFECTS.fixed, {
              amount: value.data.amount,
              currency: value.data.currency ?? (await this.pockets.getOwned(userId, value.data.pocketId as string)).currency,
            }),
          };
        }
        const fixed = await this.fixed.get(userId, value.fixedId);
        return {
          input: value,
          view: view(
            value.action === 'amount' ? T.fixedAmount(fixed.name) : T.editFixed(fixed.name),
            value.action === 'amount' ? [value.data.effectiveFrom] : Object.keys(value.data).map((key) => T.field(key)),
            AFFECTS.fixed,
            value.action === 'amount' ? { amount: value.data.amount, currency: fixed.currency } : null,
          ),
        };
      },
      execute: async (_tx, userId, stored) => {
        const value = input.parse(stored);
        if (value.action === 'create') {
          const fixed = await this.fixed.create(userId, value.data);
          return [{ type: 'FIXED', id: fixed.id }];
        }
        if (value.action === 'update') await this.fixed.update(userId, value.fixedId, value.data);
        else await this.fixed.changeAmount(userId, value.fixedId, value.data);
        return [{ type: 'CHANGE', id: value.fixedId }];
      },
    });
  }

  private manageGoal(): ActionTool {
    const input = z.discriminatedUnion('action', [
      z.object({ action: z.literal('create'), data: createGoalRequestSchema }),
      z.object({ action: z.literal('update'), goalId: uuidSchema, data: updateGoalRequestSchema }),
    ]);
    return actionTool({
      name: 'gestionar_meta',
      description: 'Propone crear una meta de ahorro (action create) o editarla (update).',
      input,
      prepare: async ({ userId }, value) => {
        if (value.action === 'create') {
          return {
            input: value,
            view: view(T.newGoal(value.data.name), [value.data.targetPeriod], AFFECTS.goal, {
              amount: value.data.targetAmount,
              currency: value.data.currency,
            }),
          };
        }
        const goal = await this.goals.get(userId, value.goalId);
        return {
          input: value,
          view: view(T.editGoal(goal.name), Object.keys(value.data).map((key) => T.field(key)), AFFECTS.goal),
        };
      },
      execute: async (_tx, userId, stored) => {
        const value = input.parse(stored);
        if (value.action === 'create') {
          const goal = await this.goals.create(userId, value.data);
          return [{ type: 'GOAL', id: goal.id }];
        }
        await this.goals.update(userId, value.goalId, value.data);
        return [{ type: 'CHANGE', id: value.goalId }];
      },
    });
  }

  // ---------- Investments and balances ----------

  private manageInvestment(): ActionTool {
    const input = z.discriminatedUnion('action', [
      z.object({ action: z.literal('valuation'), data: createValuationsRequestSchema }),
      z.object({ action: z.literal('link'), pocketId: uuidSchema, data: holdingRequestSchema }),
      z.object({ action: z.literal('adjustment'), pocketId: uuidSchema, data: holdingAdjustmentRequestSchema }),
      z.object({ action: z.literal('termDeposit'), pocketId: uuidSchema, data: termDepositRequestSchema }),
    ]);
    return actionTool({
      name: 'gestionar_inversion',
      description:
        'Propone actualizar el valor de inversiones a mano (valuation), vincular una inversión a un instrumento con su cantidad (link), corregir la cantidad (adjustment) o cargar un plazo fijo (termDeposit).',
      input,
      prepare: async ({ userId }, value) => {
        if (value.action === 'valuation') {
          const names = await Promise.all(
            value.data.items.map(async (item) => pocketName(await this.pockets.getOwned(userId, item.pocketId))),
          );
          return { input: value, view: view(T.valuation(names.length), names, AFFECTS.investment) };
        }
        const pocket = await this.pockets.getOwned(userId, value.pocketId);
        const title =
          value.action === 'link'
            ? T.link
            : value.action === 'adjustment'
              ? T.adjustment
              : T.termDeposit;
        return { input: value, view: view(title, [pocketName(pocket)], AFFECTS.investment) };
      },
      execute: async (_tx, userId, stored) => {
        const value = input.parse(stored);
        switch (value.action) {
          case 'valuation':
            await this.investments.createValuations(userId, value.data);
            return value.data.items.map((item) => ({ type: 'CHANGE' as const, id: item.pocketId }));
          case 'link':
            await this.holdings.link(userId, value.pocketId, value.data);
            return [{ type: 'CHANGE', id: value.pocketId }];
          case 'adjustment': {
            const adjustment = await this.holdings.addAdjustment(userId, value.pocketId, value.data);
            return [{ type: 'HOLDING_ADJUSTMENT', id: adjustment.id }];
          }
          case 'termDeposit':
            await this.investments.putTermDeposit(userId, value.pocketId, value.data);
            return [{ type: 'CHANGE', id: value.pocketId }];
        }
      },
    });
  }

  private adjustBalance(): ActionTool {
    const input = adjustBalanceRequestSchema.extend({ pocketId: uuidSchema });
    return actionTool({
      name: 'ajustar_saldo',
      description: 'Propone ajustar el saldo de un apartado al saldo real que dice la persona (CTA-06).',
      input,
      prepare: async ({ userId }, value) => {
        const pocket = await this.pockets.getOwned(userId, value.pocketId);
        return { input: value, view: view(T.adjustBalance, [pocketName(pocket)], AFFECTS.movement) };
      },
      execute: async (_tx, userId, stored) => {
        const { pocketId, ...request } = input.parse(stored);
        await this.pockets.adjust(userId, pocketId, request);
        return [{ type: 'CHANGE', id: pocketId }];
      },
    });
  }

  // ---------- Accounts, cards and categories ----------

  private manageAccount(): ActionTool {
    const input = z.discriminatedUnion('action', [
      z.object({ action: z.literal('createAccount'), data: createAccountRequestSchema }),
      z.object({ action: z.literal('updateAccount'), accountId: uuidSchema, data: updateAccountRequestSchema }),
      z.object({ action: z.literal('createPocket'), accountId: uuidSchema, data: createPocketRequestSchema }),
      z.object({ action: z.literal('updatePocket'), pocketId: uuidSchema, data: updatePocketRequestSchema }),
    ]);
    return actionTool({
      name: 'gestionar_cuenta',
      description: 'Propone crear o editar una cuenta (createAccount, updateAccount) o una reserva (createPocket, updatePocket).',
      input,
      prepare: async ({ userId }, value) => {
        switch (value.action) {
          case 'createAccount':
            return { input: value, view: view(T.newAccount(value.data.name), [], AFFECTS.account) };
          case 'updateAccount': {
            const account = await this.accounts.get(userId, value.accountId);
            return { input: value, view: view(T.editAccount(account.name), Object.keys(value.data).map((key) => T.field(key)), AFFECTS.account) };
          }
          case 'createPocket': {
            const account = await this.accounts.get(userId, value.accountId);
            return { input: value, view: view(T.newPocket(value.data.name), [account.name], AFFECTS.account) };
          }
          case 'updatePocket': {
            const pocket = await this.pockets.getOwned(userId, value.pocketId);
            return { input: value, view: view(T.editPocket(pocketName(pocket)), Object.keys(value.data).map((key) => T.field(key)), AFFECTS.account) };
          }
        }
      },
      execute: async (_tx, userId, stored) => {
        const value = input.parse(stored);
        switch (value.action) {
          case 'createAccount': {
            const account = await this.accounts.create(userId, value.data);
            return [{ type: 'ACCOUNT', id: account.id }];
          }
          case 'updateAccount':
            await this.accounts.update(userId, value.accountId, value.data);
            return [{ type: 'CHANGE', id: value.accountId }];
          case 'createPocket': {
            const pocket = await this.pockets.create(userId, value.accountId, value.data);
            return [{ type: 'POCKET', id: pocket.id }];
          }
          case 'updatePocket':
            await this.pockets.update(userId, value.pocketId, value.data);
            return [{ type: 'CHANGE', id: value.pocketId }];
        }
      },
    });
  }

  private manageCard(): ActionTool {
    const input = z.discriminatedUnion('action', [
      z.object({ action: z.literal('create'), data: createCardRequestSchema }),
      z.object({ action: z.literal('update'), cardId: uuidSchema, data: updateCardRequestSchema }),
    ]);
    return actionTool({
      name: 'gestionar_tarjeta',
      description: 'Propone crear una tarjeta (action create) o editarla (update).',
      input,
      prepare: async ({ userId }, value) => {
        if (value.action === 'create') {
          return { input: value, view: view(T.newCard(value.data.name), [T.closesDue(value.data.closingDay, value.data.dueDay)], AFFECTS.card) };
        }
        const card = await this.cards.get(userId, value.cardId);
        return { input: value, view: view(T.editCard(card.name), Object.keys(value.data).map((key) => T.field(key)), AFFECTS.card) };
      },
      execute: async (_tx, userId, stored) => {
        const value = input.parse(stored);
        if (value.action === 'create') {
          const card = await this.cards.create(userId, value.data);
          return [{ type: 'CARD', id: card.id }];
        }
        await this.cards.update(userId, value.cardId, value.data);
        return [{ type: 'CHANGE', id: value.cardId }];
      },
    });
  }

  private manageCategory(): ActionTool {
    const input = z.discriminatedUnion('action', [
      z.object({ action: z.literal('createCategory'), data: createCategoryRequestSchema }),
      z.object({ action: z.literal('updateCategory'), categoryId: uuidSchema, data: updateCategoryRequestSchema }),
      z.object({ action: z.literal('createRule'), data: createMerchantRuleRequestSchema }),
      z.object({ action: z.literal('updateRule'), ruleId: uuidSchema, data: updateMerchantRuleRequestSchema }),
      z.object({
        action: z.literal('aliases'),
        target: z.enum(['ACCOUNT', 'CARD']),
        id: uuidSchema,
        data: putAliasesRequestSchema,
      }),
    ]);
    return actionTool({
      name: 'gestionar_categoria',
      description:
        'Propone crear o editar una categoría (createCategory, updateCategory), una regla de comercio (createRule, updateRule: "si el motivo dice X, la categoría es Y") o los nombres para escribir de una cuenta o tarjeta (aliases).',
      input,
      prepare: async ({ userId }, value) => {
        switch (value.action) {
          case 'createCategory':
            return { input: value, view: view(T.newCategory(value.data.name), [T.kinds[value.data.kind]], AFFECTS.category) };
          case 'updateCategory': {
            const category = await this.categories.getOwned(userId, value.categoryId);
            return { input: value, view: view(T.editCategory(category.name), Object.keys(value.data).map((key) => T.field(key)), AFFECTS.category) };
          }
          case 'createRule': {
            const category = await this.categories.getOwned(userId, value.data.categoryId);
            return { input: value, view: view(T.newRule(value.data.pattern, category.name), [], AFFECTS.category) };
          }
          case 'updateRule':
            return { input: value, view: view(T.editRule, Object.keys(value.data).map((key) => T.field(key)), AFFECTS.category) };
          case 'aliases':
            return { input: value, view: view(T.aliases, value.data.aliases, ['accounts', 'cards', 'text-entry']) };
        }
      },
      execute: async (_tx, userId, stored) => {
        const value = input.parse(stored);
        switch (value.action) {
          case 'createCategory': {
            const category = await this.categories.create(userId, value.data);
            return [{ type: 'CATEGORY', id: category.id }];
          }
          case 'updateCategory':
            await this.categories.update(userId, value.categoryId, value.data);
            return [{ type: 'CHANGE', id: value.categoryId }];
          case 'createRule': {
            const rule = await this.rules.create(userId, value.data, 'AGENT');
            return [{ type: 'MERCHANT_RULE', id: rule.id }];
          }
          case 'updateRule':
            await this.rules.update(userId, value.ruleId, value.data);
            return [{ type: 'CHANGE', id: value.ruleId }];
          case 'aliases':
            if (value.target === 'ACCOUNT') await this.aliases.putForAccount(userId, value.id, value.data.aliases);
            else await this.aliases.putForCard(userId, value.id, value.data.aliases);
            return [{ type: 'CHANGE', id: value.id }];
        }
      },
    });
  }
}

/** "Santander" for an account balance, "Santander › Vacaciones" for a reserve. */
function pocketName(pocket: { name: string; kind: string; account: { name: string } }): string {
  return pocket.kind === 'AVAILABLE' ? pocket.account.name : `${pocket.account.name} › ${pocket.name}`;
}
