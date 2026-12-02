import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  AdjustBalanceRequest,
  CreatePocketRequest,
  Pocket,
  Transaction,
  UpdatePocketRequest,
} from '@platin/contracts';
import {
  balanceAdjustment,
  canChangeKind,
  canPayCards,
  Currency,
  Decimal,
  LinkedStart,
  linkedStart,
  LocalDate,
  marketValue,
  Money,
  priceBase,
  RatesInput,
  UNITS_DECIMALS,
} from '@platin/domain';
import { AppException } from '../common/app-exception';
import { ClockService } from '../common/clock.service';
import { CurrenciesService } from '../common/currencies.service';
import { freezeBase } from '../common/base-conversion';
import { money, toDbDate } from '../common/serialize';
import { Prisma, type InstrumentType, type Pocket as PocketRow } from '../generated/prisma/client';
import { assertLinkable } from '../investments/holding-rules';
import { assertUnitsNotNegative } from '../investments/holding-units';
import { insertValuation, yieldCategoryId } from '../investments/valuation-writer';
import { EntitlementsService } from '../plans/entitlements.service';
import { PricesService } from '../prices/prices.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRates } from '../rates/user-rates.service';
import { toTransactionDto } from '../transactions/transaction.mapper';
import { PocketBalancesService } from './pocket-balances.service';

/** Name of the account balance (AVAILABLE pocket); the interface shows it as the account. */
export const AVAILABLE_POCKET_NAME = 'Disponible';

/** A pocket with the name of its account, as most queries load it. */
export type PocketWithAccount = PocketRow & { account: { name: string; archivedAt: Date | null } };

export const WITH_ACCOUNT = { account: { select: { name: true, archivedAt: true } } } as const;

/** What a new linked investment needs to be written (INV-16). */
interface LinkedCreation {
  instrumentId: string;
  units: string;
  start: LinkedStart;
  value: Money | null;
  today: LocalDate;
  rate: RatesInput | undefined;
  baseCurrency: Currency;
  currency: Currency;
}

export function toPocketDto(row: PocketWithAccount, balance: Money): Pocket {
  return {
    id: row.id,
    accountId: row.accountId,
    accountName: row.account.name,
    name: row.name,
    kind: row.kind,
    currency: row.currency,
    instrument: row.instrument,
    initialBalance: money(row.initialBalance),
    includeInNetWorth: row.includeInNetWorth,
    archived: row.archivedAt !== null,
    balance: balance.toString(),
  };
}

/** CTA-02, 04, 06, 07: the pockets inside an account. */
@Injectable()
export class PocketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: PocketBalancesService,
    private readonly rates: UserRates,
    private readonly entitlements: EntitlementsService,
    private readonly currencies: CurrenciesService,
    private readonly clock: ClockService,
    private readonly prices: PricesService,
  ) {}

  async get(userId: string, id: string): Promise<Pocket> {
    const row = await this.getOwned(userId, id);
    return toPocketDto(row, await this.balances.balance(userId, row));
  }

  async create(userId: string, accountId: string, request: CreatePocketRequest): Promise<Pocket> {
    const account = await this.prisma.account.findFirst({ where: { id: accountId, userId } });
    if (!account) throw AppException.notFound('Account not found');
    if (account.archivedAt) throw this.archived('ACCOUNT_ARCHIVED', 'The account is archived');
    await this.currencies.assertEnabled(userId, request.currency);
    const isBalance = request.kind === 'AVAILABLE';
    // The account balance in another currency (one per currency); reserves count for the plan.
    if (isBalance) await this.assertNoBalance(accountId, request.currency);
    if (request.kind === 'INVESTMENT') await this.entitlements.assertFeature(userId, 'investments');
    const instrument = request.kind === 'INVESTMENT' ? (request.instrument ?? 'OTHER') : null;
    const linked = request.holding
      ? await this.linkedStart(userId, { instrument, currency: request.currency }, request)
      : null;
    const needs = isBalance ? {} : { pockets: 1 };
    try {
      const row = await this.entitlements.withinLimits(userId, needs, async (tx) => {
        const created = await tx.pocket.create({
          data: {
            userId,
            accountId,
            name: isBalance ? AVAILABLE_POCKET_NAME : request.name,
            kind: request.kind,
            currency: request.currency,
            instrument,
            initialBalance:
              linked?.start.initialBalance.toString() ?? request.initialBalance ?? '0',
            includeInNetWorth: request.includeInNetWorth ?? true,
            sortOrder: await tx.pocket.count({ where: { accountId } }),
          },
          include: WITH_ACCOUNT,
        });
        if (linked) await this.writeLinked(tx, userId, created.id, linked);
        return created;
      });
      const balance = Money.of(row.initialBalance.toFixed(2), row.currency);
      const yieldToday = linked?.start.todayYield;
      return toPocketDto(row, yieldToday ? balance.add(yieldToday) : balance);
    } catch (error) {
      throw this.duplicate(error);
    }
  }

  /**
   * INV-16: a new linked investment. What was paid is its initial balance (today's value without
   * it); the difference with units × last stored price is today's automatic valuation. Uses the
   * stored price only: no request to a price source holds a write.
   */
  private async linkedStart(
    userId: string,
    pocket: { instrument: InstrumentType | null; currency: Currency },
    request: CreatePocketRequest,
  ): Promise<LinkedCreation> {
    const holding = request.holding as NonNullable<CreatePocketRequest['holding']>;
    if (request.initialBalance !== undefined) {
      throw new AppException(
        'INITIAL_BALANCE_WITH_HOLDING',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'A linked investment is worth its units × price: its balance is not typed',
      );
    }
    const instrument = await this.prisma.instrument.findUnique({
      where: { id: holding.instrumentId },
    });
    assertLinkable(pocket, instrument);
    const price = (await this.prices.stored([instrument.id])).get(instrument.id);
    const value = price
      ? marketValue(holding.units, price.price, pocket.currency, priceBase(instrument.type))
      : null;
    const paid = holding.cost ? Money.of(holding.cost, pocket.currency) : null;
    if (!value && !paid) {
      throw new AppException(
        'COST_REQUIRED',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'The instrument has no price yet: enter what you paid',
      );
    }
    const start = linkedStart(value, paid);
    const today = this.clock.today();
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const rate =
      start.todayYield && pocket.currency !== user.baseCurrency
        ? await this.rates.tableFor(userId, today)
        : undefined;
    return {
      instrumentId: instrument.id,
      units: new Decimal(holding.units).toFixed(UNITS_DECIMALS),
      start,
      value,
      today,
      rate,
      baseCurrency: user.baseCurrency,
      currency: pocket.currency,
    };
  }

  private async writeLinked(
    tx: Prisma.TransactionClient,
    userId: string,
    pocketId: string,
    linked: LinkedCreation,
  ): Promise<void> {
    await tx.pocketHolding.create({
      // The injected clock, not the DB default: since() reads it as a business date (INV-11).
      data: {
        pocketId,
        instrumentId: linked.instrumentId,
        initialUnits: linked.units,
        createdAt: this.clock.now(),
      },
    });
    if (!linked.start.todayYield || !linked.value) return;
    await insertValuation(
      tx,
      {
        userId,
        baseCurrency: linked.baseCurrency,
        yieldCategoryId: await yieldCategoryId(tx, userId),
      },
      {
        pocketId,
        currency: linked.currency,
        day: linked.today,
        value: linked.value,
        difference: linked.start.todayYield,
        rate: linked.rate,
      },
      'AUTO',
    );
  }

  /**
   * CTA-07: a pocket is archived only with a zero balance; its history stays. An investment is
   * archived with whatever it is worth (issue #26): from then on it is left out of the totals
   * and the net worth, like any archived pocket.
   */
  async update(userId: string, id: string, changes: UpdatePocketRequest): Promise<Pocket> {
    const current = await this.getOwned(userId, id);
    const { archived, instrument, kind, ...rest } = changes;
    // The account balance is not renamed and is archived only with its account.
    if (
      current.kind === 'AVAILABLE' &&
      ((rest.name !== undefined && rest.name !== current.name) || archived !== undefined)
    ) {
      throw new AppException(
        'ACCOUNT_BALANCE_LOCKED',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'The account balance is not renamed and is archived with its account',
      );
    }
    if (kind && !canChangeKind(current.kind, kind)) {
      throw new AppException(
        'POCKET_KIND_NOT_ALLOWED',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'A reserve changes only between spending, savings and investment',
      );
    }
    if (archived && current.kind !== 'INVESTMENT') {
      const balance = await this.balances.balance(userId, current);
      if (!balance.isZero()) {
        throw new AppException(
          'POCKET_NOT_EMPTY',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'Only a pocket with a zero balance can be archived',
        );
      }
    }
    // A pocket that comes back needs its currency enabled again (MON-04 lets history stay).
    if (archived === false && current.archivedAt) {
      await this.currencies.assertEnabled(userId, current.currency);
    }
    if (archived === false && current.account.archivedAt) {
      throw this.archived('ACCOUNT_ARCHIVED', 'The account is archived');
    }
    const nextKind = kind ?? current.kind;
    const nextInstrument =
      nextKind === 'INVESTMENT' ? (instrument ?? current.instrument ?? 'OTHER') : null;
    // Becoming an investment needs the feature, as creating one does (SEC-F07).
    if (nextKind === 'INVESTMENT' && current.kind !== 'INVESTMENT') {
      await this.entitlements.assertFeature(userId, 'investments');
    }
    // A pocket counts for the plan while active and not the "Disponible": restoring it or
    // turning a "Disponible" into another kind makes it count again (SEC-F05).
    const countsNow = !current.archivedAt && current.kind !== 'AVAILABLE';
    const countsAfter = !(archived ?? current.archivedAt !== null) && nextKind !== 'AVAILABLE';
    const needs = countsAfter && !countsNow ? { pockets: 1 } : {};
    try {
      const row = await this.entitlements.withinLimits(userId, needs, async (tx) => {
        // Another type or use drops the automatic value: it goes back to being valued by hand,
        // keeping its valuations and movements (ADR 0040).
        if (nextInstrument !== 'TERM_DEPOSIT') {
          await tx.termDeposit.deleteMany({ where: { pocketId: id } });
        }
        if (nextInstrument !== current.instrument) {
          await tx.pocketHolding.deleteMany({ where: { pocketId: id } });
        }
        return tx.pocket.update({
          where: { id },
          data: {
            ...rest,
            kind: nextKind,
            instrument: nextInstrument,
            ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }),
          },
          include: WITH_ACCOUNT,
        });
      });
      return toPocketDto(row, await this.balances.balance(userId, row));
    } catch (error) {
      throw this.duplicate(error);
    }
  }

  /** CTA-06: records the difference to the real balance as a signed ADJUSTMENT movement. */
  async adjust(
    userId: string,
    id: string,
    request: AdjustBalanceRequest,
  ): Promise<Transaction | null> {
    const pocket = await this.getActive(userId, id);
    if (pocket.kind === 'INVESTMENT') {
      // An investment changes value through a valuation (INV-03), not an adjustment.
      throw new AppException(
        'USE_VALUATION',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Update the value of an investment pocket with a valuation',
      );
    }
    this.clock.assertNotFuture(request.date);
    const current = await this.balances.balance(userId, pocket);
    const difference = balanceAdjustment(current, Money.of(request.balance, pocket.currency));
    if (!difference) return null;

    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const rate =
      request.exchangeRate ??
      (pocket.currency === user.baseCurrency
        ? undefined
        : await this.rates.tableFor(userId, request.date));
    const frozen = freezeBase(difference, user.baseCurrency, rate);
    const category = await this.prisma.category.findUnique({
      where: { userId_systemKey: { userId, systemKey: 'ADJUSTMENT' } },
      select: { id: true },
    });
    const row = await this.prisma.transaction.create({
      data: {
        userId,
        pocketId: pocket.id,
        categoryId: category?.id ?? null,
        type: 'ADJUSTMENT',
        origin: 'ADJUSTMENT',
        status: 'CONFIRMED',
        amount: difference.toString(),
        currency: pocket.currency,
        rateToBase: frozen.rateToBase,
        baseAmount: frozen.baseAmount,
        date: toDbDate(request.date),
        description: 'Ajuste de saldo',
      },
    });
    return toTransactionDto(row);
  }

  /** A pocket of the user (404 otherwise). */
  async getOwned(userId: string, id: string): Promise<PocketWithAccount> {
    const row = await this.prisma.pocket.findFirst({
      where: { id, userId },
      include: WITH_ACCOUNT,
    });
    if (!row) throw AppException.notFound('Pocket not found');
    return row;
  }

  /**
   * Issue #26: deletes an investment (archived or not) with everything it has: its movements,
   * valuations, units and terms, and its transfers whole, so the money of a transfer goes back to
   * the pocket at the other end, as if it had never moved. Only investments: any other pocket is
   * archived. Refused while a fixed item uses it, or when it would leave another investment with
   * negative units.
   */
  async remove(userId: string, id: string): Promise<void> {
    const pocket = await this.getOwned(userId, id);
    if (pocket.kind !== 'INVESTMENT') {
      throw new AppException(
        'POCKET_NOT_DELETABLE',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Only an investment is deleted; any other pocket is archived',
      );
    }
    if (await this.prisma.fixedItem.count({ where: { pocketId: id } })) {
      throw new AppException(
        'POCKET_HAS_FIXED',
        HttpStatus.CONFLICT,
        'A fixed item uses this pocket: change it or end it first',
      );
    }
    const transfers = await this.prisma.transfer.findMany({
      where: { OR: [{ fromPocketId: id }, { toPocketId: id }] },
      select: { id: true, fromPocketId: true, toPocketId: true, units: true },
    });
    const others = new Set(
      transfers
        .filter((transfer) => transfer.units)
        .flatMap((transfer) => [transfer.fromPocketId, transfer.toPocketId])
        .filter((other): other is string => !!other && other !== id),
    );
    await this.prisma.$transaction(async (tx) => {
      // Valuations first: their yields can't go while a valuation points at them.
      await tx.pocketValuation.deleteMany({ where: { pocketId: id } });
      await tx.transaction.deleteMany({ where: { pocketId: id } });
      await tx.transfer.deleteMany({ where: { id: { in: transfers.map((t) => t.id) } } });
      await tx.creditCard.updateMany({
        where: { defaultPaymentPocketId: id },
        data: { defaultPaymentPocketId: null },
      });
      // Holding, corrections, term deposit and goal links go with it (cascade).
      await tx.pocket.delete({ where: { id } });
      for (const other of others) await assertUnitsNotNegative(tx, other, {});
    });
  }

  /** A pocket of the user, not archived and in an active account (new movements need one). */
  async getActive(userId: string, id: string): Promise<PocketWithAccount> {
    const row = await this.getOwned(userId, id);
    if (row.archivedAt) throw this.archived('POCKET_ARCHIVED', 'The pocket is archived');
    if (row.account.archivedAt) throw this.archived('ACCOUNT_ARCHIVED', 'The account is archived');
    return row;
  }

  /** An account balance (AVAILABLE pocket), where incomes, expenses and fixed items go. */
  async getAccountBalance(userId: string, id: string): Promise<PocketWithAccount> {
    const row = await this.getActive(userId, id);
    if (row.kind !== 'AVAILABLE') throw this.balanceRequired();
    return row;
  }

  /** Where a statement is paid from: an account balance or a spending reserve (ADR 0024). */
  async getCardPayer(userId: string, id: string): Promise<PocketWithAccount> {
    const row = await this.getActive(userId, id);
    if (!canPayCards(row.kind)) throw this.balanceRequired();
    return row;
  }

  private balanceRequired(): AppException {
    return new AppException(
      'ACCOUNT_BALANCE_REQUIRED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Choose an account balance, not a reserve',
    );
  }

  private async assertNoBalance(accountId: string, currency: PocketRow['currency']): Promise<void> {
    const existing = await this.prisma.pocket.count({
      where: { accountId, kind: 'AVAILABLE', currency },
    });
    if (existing) {
      throw new AppException(
        'ACCOUNT_BALANCE_EXISTS',
        HttpStatus.CONFLICT,
        'The account already has a balance in that currency',
      );
    }
  }

  private archived(code: string, detail: string): AppException {
    return new AppException(code, HttpStatus.UNPROCESSABLE_ENTITY, detail);
  }

  private duplicate(error: unknown): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return new AppException(
        'POCKET_EXISTS',
        HttpStatus.CONFLICT,
        'The account already has a pocket with that name and currency',
      );
    }
    return error;
  }
}
