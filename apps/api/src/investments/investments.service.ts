import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type {
  CreateValuationsRequest,
  InvestmentHistory,
  InvestmentHistoryQuery,
  InvestmentPocket,
  Investments,
  TermDepositRequest,
  Valuation,
  ValuationsResponse,
} from '@platin/contracts';
import {
  addMonths,
  autoValuationsDue,
  lastDayOf,
  periodOf,
  portfolioBreakdown,
  PortfolioMonth,
  portfolioHistory,
  PortfolioPosition,
  canConvert,
  compareDates,
  CURRENCIES,
  Currency,
  Decimal,
  investmentSummary,
  LocalDate,
  localDateAt,
  maxDate,
  Money,
  parseLocalDate,
  valuationOverdue,
  valueIn,
  yieldFromValuation,
} from '@platin/domain';
import { PocketBalancesService } from '../accounts/pocket-balances.service';
import {
  PocketsService,
  PocketWithAccount,
  toPocketDto,
  WITH_ACCOUNT,
} from '../accounts/pockets.service';
import { AppException } from '../common/app-exception';
import { ClockService } from '../common/clock.service';
import { baseCurrency, date, money, toDbDate } from '../common/serialize';
import { Prisma } from '../generated/prisma/client';
import { EntitlementsService } from '../plans/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { UserRates } from '../rates/user-rates.service';
import { InvestmentPricingService, PricingData } from './investment-pricing.service';
import { insertValuation, PreparedValuation } from './valuation-writer';

const VALUATION_INCLUDE = { transaction: { select: { amount: true } } } as const;

/** A valuation to record; `replaces` is the one of the same day it takes the place of (#25). */
interface ValuationToWrite {
  pocket: PocketWithAccount;
  day: LocalDate;
  value: Money;
  replaces?: { id: string; transactionId: string | null; yieldAmount: Money };
}
type ValuationRow = Prisma.PocketValuationGetPayload<{ include: typeof VALUATION_INCLUDE }>;

function toValuationDto(row: ValuationRow): Valuation {
  return {
    id: row.id,
    pocketId: row.pocketId,
    date: date(row.date),
    value: money(row.value),
    source: row.source,
    yield: row.transaction ? money(row.transaction.amount) : '0.00',
    transactionId: row.transactionId,
  };
}

/** One linked investment as the reconciliation script reports it. */
export interface ReconcileItem {
  userId: string;
  pocketId: string;
  account: string;
  name: string;
  symbol: string | null;
  currency: Currency;
  balance: string;
  value: string;
  /** value − balance: the yield the valuation records. */
  difference: string;
  /** VALUE: gets (or would get) today's valuation; the rest are left as they are. */
  action: 'VALUE' | 'OK' | 'NO_PRICE' | 'VALUED_TODAY';
}

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** Valued by hand: neither linked to an instrument nor a term deposit. */
const isManual = (pocketId: string, data: PricingData): boolean =>
  !data.holdings.has(pocketId) && !data.termDeposits.has(pocketId);

/** yield ÷ invested as a ratio with 4 decimals; null without money invested. */
const rateOf = (yieldAmount: Money, invested: Money): string | null =>
  invested.amount.greaterThan(0)
    ? yieldAmount.amount.dividedBy(invested.amount).toFixed(4, Decimal.ROUND_HALF_UP)
    : null;

const emptyTotals = (currency: Currency) => ({
  invested: Money.zero(currency),
  value: Money.zero(currency),
  yield: Money.zero(currency),
});

/**
 * INV-01..05: investments are pockets of kind INVESTMENT valued by hand. Each valuation records
 * the difference to the calculated balance as a YIELD movement, so the balance becomes the
 * value entered.
 */
@Injectable()
export class InvestmentsService {
  private readonly logger = new Logger(InvestmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: PocketBalancesService,
    private readonly pockets: PocketsService,
    private readonly rates: RatesService,
    private readonly userRates: UserRates,
    private readonly clock: ClockService,
    private readonly pricing: InvestmentPricingService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /**
   * INV-05 / INV-17: every investment pocket with its summary, pricing, weight, totals and
   * composition; with an account, only that account's portfolio (404 if it is not the user's).
   */
  async overview(userId: string, accountId?: string): Promise<Investments> {
    if (accountId) await this.assertAccount(userId, accountId);
    return this.build(userId, this.portfolioWhere(userId, accountId));
  }

  /**
   * INV-17: value and invested at the end of each of the last `months` months, in the base
   * currency with the rates of that day (or the closest previous one), and today's live value as
   * the last point. A month end counts the investments that existed then, with their balance at
   * that date: after the automatic valuation, their market value.
   */
  async history(userId: string, query: InvestmentHistoryQuery): Promise<InvestmentHistory> {
    if (query.accountId) await this.assertAccount(userId, query.accountId);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const base = baseCurrency(user.baseCurrency);
    const rows = await this.prisma.pocket.findMany({
      where: this.portfolioWhere(userId, query.accountId),
      select: { id: true, currency: true, initialBalance: true, createdAt: true },
    });
    const ids = rows.map((row) => row.id);
    const transfers = await this.prisma.transfer.findMany({
      where: { userId, OR: [{ fromPocketId: { in: ids } }, { toPocketId: { in: ids } }] },
      select: { fromPocketId: true, toPocketId: true, amountOut: true, amountIn: true, date: true },
    });
    const current = periodOf(this.clock.today());
    const months: PortfolioMonth[] = [];
    for (let back = query.months; back >= 1; back -= 1) {
      const period = addMonths(current, -back);
      const day = lastDayOf(period);
      const existing = rows.filter((row) => compareDates(localDateAt(row.createdAt), day) <= 0);
      const balances = await this.balances.balances(userId, existing, day);
      const invested = existing.map((row) => {
        const moved = transfers.filter((t) => compareDates(date(t.date), day) <= 0);
        const amount = (value: Prisma.Decimal) => Money.of(value.toFixed(2), row.currency);
        return moved.reduce(
          (sum, t) =>
            sum
              .add(t.toPocketId === row.id ? amount(t.amountIn) : Money.zero(row.currency))
              .subtract(t.fromPocketId === row.id ? amount(t.amountOut) : Money.zero(row.currency)),
          Money.of(row.initialBalance.toFixed(2), row.currency),
        );
      });
      months.push({
        period,
        values: existing.map((row) => balances.get(row.id) ?? Money.zero(row.currency)),
        invested,
        rates: await this.rates.historicalTable(user.valuationRate, day),
      });
    }
    const live = await this.overview(userId, query.accountId);
    const points = portfolioHistory(months, base).map((point) => ({
      period: point.period,
      value: point.value.toString(),
      invested: point.invested.toString(),
    }));
    return {
      currency: base,
      points: [
        ...points,
        { period: current as string, value: live.base.value, invested: live.base.invested },
      ],
    };
  }

  private portfolioWhere(userId: string, accountId?: string): Prisma.PocketWhereInput {
    return {
      userId,
      kind: 'INVESTMENT',
      archivedAt: null,
      account: { archivedAt: null },
      ...(accountId ? { accountId } : {}),
    };
  }

  private async assertAccount(userId: string, accountId: string): Promise<void> {
    const account = await this.prisma.account.findFirst({ where: { id: accountId, userId } });
    if (!account) throw AppException.notFound('Account not found');
  }

  /** One investment pocket as GET /investments shows it (also archived), for its detail. */
  async pocket(userId: string, pocketId: string): Promise<InvestmentPocket> {
    const owned = await this.pockets.getOwned(userId, pocketId);
    if (owned.kind !== 'INVESTMENT') throw this.notAnInvestment();
    const result = await this.build(userId, { id: pocketId, userId });
    return result.accounts[0].pockets[0];
  }

  private async build(userId: string, where: Prisma.PocketWhereInput): Promise<Investments> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const rows = await this.prisma.pocket.findMany({
      where,
      include: {
        account: { select: { id: true, name: true, archivedAt: true } },
        valuations: { orderBy: { date: 'asc' }, include: VALUATION_INCLUDE },
      },
      orderBy: [{ account: { sortOrder: 'asc' } }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    const ids = rows.map((row) => row.id);
    const pricingData = await this.pricing.load(userId, ids);
    const [balances, transfers, latest] = await Promise.all([
      this.balances.balances(userId, rows),
      this.prisma.transfer.findMany({
        where: { userId, OR: [{ fromPocketId: { in: ids } }, { toPocketId: { in: ids } }] },
        select: { fromPocketId: true, toPocketId: true, amountOut: true, amountIn: true },
      }),
      this.pricing.latestPrices(pricingData),
    ]);
    const baseCode = baseCurrency(user.baseCurrency);
    const rates = await this.rates.tableFor(user.valuationRate, this.clock.today());
    // A currency without a known rate can't be valued: it adds zero to the base totals.
    const toBase = (amount: Money) =>
      canConvert(amount.currency, baseCode, rates)
        ? valueIn(amount, baseCode, rates)
        : Money.zero(baseCode);

    const totals = new Map<Currency, ReturnType<typeof emptyTotals>>();
    const base = emptyTotals(baseCode);
    const positions: PortfolioPosition[] = [];
    const byAccountTotals = new Map<string, ReturnType<typeof emptyTotals>>();
    const accounts: Investments['accounts'] = [];

    for (const row of rows) {
      const balance = balances.get(row.id) ?? Money.zero(row.currency);
      const summary = investmentSummary(
        { initialBalance: Money.of(row.initialBalance.toFixed(2), row.currency), balance },
        transfers.flatMap((t) => [
          ...(t.toPocketId === row.id
            ? [{ direction: 'IN' as const, amount: t.amountIn.toFixed(2) }]
            : []),
          ...(t.fromPocketId === row.id
            ? [{ direction: 'OUT' as const, amount: t.amountOut.toFixed(2) }]
            : []),
        ]),
        row.valuations.map((v) => ({
          amount: v.transaction ? v.transaction.amount.toFixed(2) : '0',
        })),
      );
      const last = row.valuations.at(-1);
      const pricing = this.pricing.pricingFor(
        row,
        {
          invested: summary.investedNet,
          value: summary.currentValue,
          yield: summary.accumulatedYield,
          yieldRate: summary.yieldRate,
        },
        pricingData,
        latest,
      );
      // The totals use the live value of the automatic ones (ADR 0040).
      const value = Money.of(pricing.marketValue, row.currency);
      const yieldAmount = Money.of(pricing.liveYield, row.currency);
      const pocket: InvestmentPocket = {
        ...toPocketDto(row, balance),
        summary: {
          invested: summary.investedNet.toString(),
          value: summary.currentValue.toString(),
          yield: summary.accumulatedYield.toString(),
          yieldRate: summary.yieldRate,
          lastYield: summary.lastYield.toString(),
        },
        pricing,
        lastValuation: last ? toValuationDto(last) : null,
        weight: '0.0000',
        baseValue: toBase(value).toString(),
      };
      let group = accounts.find((a) => a.id === row.account.id);
      if (!group) {
        group = { id: row.account.id, name: row.account.name, pockets: [] };
        accounts.push(group);
      }
      group.pockets.push(pocket);

      const sums = totals.get(row.currency) ?? emptyTotals(row.currency);
      totals.set(row.currency, sums);
      sums.invested = sums.invested.add(summary.investedNet);
      sums.value = sums.value.add(value);
      sums.yield = sums.yield.add(yieldAmount);
      base.invested = base.invested.add(toBase(summary.investedNet));
      base.value = base.value.add(toBase(value));
      base.yield = base.yield.add(toBase(yieldAmount));
      const perAccount = byAccountTotals.get(row.account.id) ?? emptyTotals(baseCode);
      byAccountTotals.set(row.account.id, perAccount);
      perAccount.invested = perAccount.invested.add(toBase(summary.investedNet));
      perAccount.yield = perAccount.yield.add(toBase(yieldAmount));
      positions.push({
        id: row.id,
        accountId: row.account.id,
        instrument: row.instrument ?? 'OTHER',
        value,
      });
    }

    // INV-17: weights and composition in the base currency with today's rates.
    const breakdown = portfolioBreakdown(positions, baseCode, rates);
    const weights = new Map(breakdown.positions.map((share) => [share.key, share.weight]));
    for (const pocket of accounts.flatMap((account) => account.pockets)) {
      pocket.weight = weights.get(pocket.id) ?? '0.0000';
    }

    // "Valores cargados a mano": the automatic ones have their own date (INV-11).
    const manual = rows.filter((row) => isManual(row.id, pricingData));
    const lastValuationDate = this.lastValuationDate(manual.flatMap((row) => row.valuations));
    const totalsDto = (t: ReturnType<typeof emptyTotals>) => ({
      invested: t.invested.toString(),
      value: t.value.toString(),
      yield: t.yield.toString(),
    });
    return {
      accounts,
      // One line per currency with investments, in the app's order (MON-03).
      totals: CURRENCIES.filter((currency) => totals.has(currency)).map((currency) => ({
        currency,
        ...totalsDto(totals.get(currency) as ReturnType<typeof emptyTotals>),
      })),
      base: {
        currency: baseCode,
        ...totalsDto(base),
        yieldRate: rateOf(base.yield, base.invested),
        byInstrument: breakdown.byInstrument.map((share) => ({
          instrument: share.key,
          value: share.value.toString(),
          weight: share.weight,
        })),
        byCurrency: breakdown.byCurrency.map((share) => ({
          currency: share.key,
          value: share.value.toString(),
          weight: share.weight,
        })),
        byAccount: breakdown.byAccount.map((share) => {
          const sums = byAccountTotals.get(share.key) ?? emptyTotals(baseCode);
          return {
            accountId: share.key,
            name: accounts.find((account) => account.id === share.key)?.name ?? '',
            value: share.value.toString(),
            weight: share.weight,
            invested: sums.invested.toString(),
            yield: sums.yield.toString(),
            yieldRate: rateOf(sums.yield, sums.invested),
          };
        }),
        unvalued: breakdown.unvalued,
      },
      lastValuationDate,
      overdue: this.isOverdue(manual),
    };
  }

  /** INV-03 for the home screen: is it time to update the values? */
  async overdue(userId: string): Promise<boolean> {
    const rows = await this.prisma.pocket.findMany({
      // Only the ones valued by hand: the automatic ones value themselves (INV-11).
      where: {
        userId,
        kind: 'INVESTMENT',
        archivedAt: null,
        account: { archivedAt: null },
        holding: { is: null },
        termDeposit: { is: null },
      },
      select: {
        createdAt: true,
        valuations: { select: { date: true }, orderBy: { date: 'desc' }, take: 1 },
      },
    });
    return this.isOverdue(rows);
  }

  /**
   * INV-03/04: one valuation per pocket. Each records the difference to the balance at its
   * date as a YIELD movement (none when it is 0), in one transaction for the whole batch.
   */
  async createValuations(
    userId: string,
    request: CreateValuationsRequest,
  ): Promise<ValuationsResponse> {
    const today = this.clock.today();
    const items: ValuationToWrite[] = [];
    for (const item of request.items) {
      const day = parseLocalDate(item.date);
      const pocket = await this.pockets.getActive(userId, item.pocketId);
      if (pocket.kind !== 'INVESTMENT') throw this.notAnInvestment();
      // INV-16: a linked investment or a term deposit is worth what its price or terms say.
      const automatic = await this.prisma.pocket.count({
        where: {
          id: pocket.id,
          OR: [{ holding: { isNot: null } }, { termDeposit: { isNot: null } }],
        },
      });
      if (automatic > 0) {
        throw new AppException(
          'VALUATION_AUTOMATIC',
          HttpStatus.CONFLICT,
          'A linked investment or a term deposit is valued automatically',
        );
      }
      if (compareDates(day, today) > 0) {
        throw new AppException(
          'VALUATION_IN_FUTURE',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'A valuation cannot be dated in the future',
        );
      }
      const latest = await this.prisma.pocketValuation.findFirst({
        where: { pocketId: pocket.id },
        orderBy: { date: 'desc' },
      });
      const order = latest ? compareDates(day, date(latest.date)) : 1;
      if (order < 0) {
        throw new AppException(
          'VALUATION_NOT_LATEST',
          HttpStatus.CONFLICT,
          'There is already a later valuation',
        );
      }
      // Issue #25: the same day again is a replacement, only when asked (the app confirms it).
      if (latest && order === 0 && !request.replace) {
        throw new AppException(
          'VALUATION_SAME_DAY',
          HttpStatus.CONFLICT,
          'There is already a valuation on that date',
          undefined,
          { pocketId: pocket.id, date: item.date },
        );
      }
      const replaces =
        latest && order === 0
          ? {
              id: latest.id,
              transactionId: latest.transactionId,
              yieldAmount: await this.yieldOf(latest.transactionId, pocket.currency),
            }
          : undefined;
      items.push({ pocket, day, value: Money.of(item.value, pocket.currency), replaces });
    }
    const ids = await this.writeValuations(userId, items, 'MANUAL');
    const rows = await this.prisma.pocketValuation.findMany({
      where: { id: { in: ids } },
      include: VALUATION_INCLUDE,
    });
    return {
      items: ids.map((id) => toValuationDto(rows.find((r) => r.id === id) as ValuationRow)),
    };
  }

  /**
   * INV-11 (POST /sync): the month-end valuation of each investment with an automatic value,
   * dated the last day of the previous month, with the same YIELD movement as a manual one.
   * Idempotent: autoValuationsDue skips the ones already valued, and a concurrent sync that
   * created the same row first wins (unique pocket and date). Never throws: a sync does not fail
   * because a price is missing. Returns how many it created.
   */
  async autoValuate(userId: string): Promise<number> {
    try {
      if (!(await this.entitlements.includes(userId, 'investments'))) return 0;
      const rows = await this.prisma.pocket.findMany({
        where: {
          userId,
          kind: 'INVESTMENT',
          archivedAt: null,
          account: { archivedAt: null },
          OR: [{ holding: { isNot: null } }, { termDeposit: { isNot: null } }],
        },
        include: {
          ...WITH_ACCOUNT,
          valuations: { select: { date: true }, orderBy: { date: 'desc' }, take: 1 },
        },
      });
      if (rows.length === 0) return 0;
      const data = await this.pricing.load(
        userId,
        rows.map((row) => row.id),
      );
      const due = autoValuationsDue(
        rows.flatMap((row) => {
          const since = this.pricing.since(row.id, data);
          const last = row.valuations[0];
          return since
            ? [{ pocketId: row.id, since, lastValuation: last ? date(last.date) : null }]
            : [];
        }),
        this.clock.today(),
      );
      const items: ValuationToWrite[] = [];
      for (const { pocketId, date: day } of due) {
        const pocket = rows.find((row) => row.id === pocketId) as PocketWithAccount;
        const value = await this.pricing.valueAt(pocket, data, day);
        if (value) items.push({ pocket, day, value });
      }
      if (items.length === 0) return 0;
      return (await this.writeValuations(userId, items, 'AUTO')).length;
    } catch (error) {
      if (isUniqueViolation(error)) return 0;
      this.logger.warn(`Automatic valuations failed: ${(error as Error).message}`);
      return 0;
    }
  }

  /**
   * INV-16, one-off (scripts/reconcile-linked-investments.mjs): every active linked investment
   * whose balance today does not match its market value gets an automatic valuation dated today,
   * with the same logic as GET /investments and the month-end valuation. What was invested stays
   * as it was loaded. With dryRun nothing is written.
   */
  async reconcileLinked(dryRun: boolean): Promise<ReconcileItem[]> {
    const today = this.clock.today();
    const rows = await this.prisma.pocket.findMany({
      where: {
        kind: 'INVESTMENT',
        archivedAt: null,
        account: { archivedAt: null },
        holding: { isNot: null },
      },
      include: {
        ...WITH_ACCOUNT,
        valuations: { select: { date: true }, orderBy: { date: 'desc' }, take: 1 },
      },
      orderBy: [{ userId: 'asc' }, { accountId: 'asc' }, { sortOrder: 'asc' }],
    });
    const items: ReconcileItem[] = [];
    for (const row of rows) {
      const investment = await this.pocket(row.userId, row.id);
      const balance = Money.of(investment.balance, row.currency);
      const value = Money.of(investment.pricing.marketValue, row.currency);
      const last = row.valuations[0];
      const action: ReconcileItem['action'] = !investment.pricing.price
        ? 'NO_PRICE'
        : balance.equals(value)
          ? 'OK'
          : last && compareDates(date(last.date), today) >= 0
            ? 'VALUED_TODAY'
            : 'VALUE';
      if (action === 'VALUE' && !dryRun) {
        await this.writeValuations(row.userId, [{ pocket: row, day: today, value }], 'AUTO');
      }
      items.push({
        userId: row.userId,
        pocketId: row.id,
        account: row.account.name,
        name: row.name,
        symbol: investment.pricing.listing?.symbol ?? null,
        currency: row.currency,
        balance: balance.toString(),
        value: value.toString(),
        difference: value.subtract(balance).toString(),
        action,
      });
    }
    return items;
  }

  /** The yield a valuation recorded (zero when it recorded none). */
  private async yieldOf(transactionId: string | null, currency: Currency): Promise<Money> {
    if (!transactionId) return Money.zero(currency);
    const row = await this.prisma.transaction.findUniqueOrThrow({
      where: { id: transactionId },
      select: { amount: true },
    });
    return Money.of(row.amount.toFixed(2), currency);
  }

  /**
   * Records valuations and their yields in one transaction. A valuation that replaces another
   * of the same day takes its place: the old one and its yield go, and the new yield is measured
   * against the balance without it. Returns their ids in order.
   */
  private async writeValuations(
    userId: string,
    items: readonly ValuationToWrite[],
    source: 'MANUAL' | 'AUTO',
  ): Promise<string[]> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const category = await this.prisma.category.findUniqueOrThrow({
      where: { userId_systemKey: { userId, systemKey: 'YIELD' } },
      select: { id: true },
    });
    const prepared: PreparedValuation[] = [];
    for (const { pocket, day, value, replaces } of items) {
      prepared.push(
        await this.prepareValuation(
          userId,
          user.baseCurrency,
          pocket,
          day,
          value,
          replaces?.yieldAmount,
        ),
      );
    }
    const context = { userId, baseCurrency: user.baseCurrency, yieldCategoryId: category.id };
    return this.prisma.$transaction(async (tx) => {
      const created: string[] = [];
      for (const [index, item] of prepared.entries()) {
        const replaces = items[index].replaces;
        if (replaces) {
          await tx.pocketValuation.delete({ where: { id: replaces.id } });
          if (replaces.transactionId) {
            await tx.transaction.delete({ where: { id: replaces.transactionId } });
          }
        }
        created.push(await insertValuation(tx, context, item, source));
      }
      return created;
    });
  }

  /**
   * The yield a valuation would record: value − balance at its date, with the day's rates.
   * `replacedYield` is the yield of the valuation it replaces, left out of the balance.
   */
  async prepareValuation(
    userId: string,
    baseCurrency: Currency,
    pocket: PocketWithAccount,
    day: LocalDate,
    value: Money,
    replacedYield?: Money,
  ): Promise<PreparedValuation> {
    const balance = await this.balances.balance(userId, pocket, day);
    const difference = yieldFromValuation(
      replacedYield ? balance.subtract(replacedYield) : balance,
      value,
    );
    const rate =
      pocket.currency === baseCurrency || difference.isZero()
        ? undefined
        : await this.userRates.tableFor(userId, day);
    return { pocketId: pocket.id, currency: pocket.currency, day, value, difference, rate };
  }

  /**
   * INV-12: sets or changes the terms of a term deposit (changing them renews it). Only for an
   * investment pocket of type term deposit, never linked to an instrument.
   */
  async putTermDeposit(
    userId: string,
    pocketId: string,
    request: TermDepositRequest,
  ): Promise<InvestmentPocket> {
    const pocket = await this.pockets.getActive(userId, pocketId);
    if (pocket.kind !== 'INVESTMENT') throw this.notAnInvestment();
    if (pocket.instrument !== 'TERM_DEPOSIT') {
      throw new AppException(
        'INSTRUMENT_TYPE_MISMATCH',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Only an investment of type term deposit has terms',
      );
    }
    if (compareDates(request.endDate, request.startDate) <= 0) {
      throw new AppException(
        'TERM_DEPOSIT_DATES',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'The end date has to be after the start date',
      );
    }
    const terms = {
      principal: request.principal,
      tna: request.tna,
      startDate: toDbDate(request.startDate),
      endDate: toDbDate(request.endDate),
    };
    await this.prisma.$transaction([
      // A pocket is either linked or a term deposit, never both.
      this.prisma.pocketHolding.deleteMany({ where: { pocketId } }),
      this.prisma.termDeposit.upsert({
        where: { pocketId },
        create: { pocketId, ...terms },
        update: terms,
      }),
    ]);
    return this.pocket(userId, pocketId);
  }

  private notAnInvestment(): AppException {
    return new AppException(
      'NOT_AN_INVESTMENT',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'Only investment pockets are valued',
    );
  }

  /** The valuations of one investment pocket, newest first. */
  async valuationsOf(userId: string, pocketId: string): Promise<ValuationsResponse> {
    await this.pockets.getOwned(userId, pocketId);
    const rows = await this.prisma.pocketValuation.findMany({
      where: { pocketId },
      orderBy: { date: 'desc' },
      include: VALUATION_INCLUDE,
    });
    return { items: rows.map(toValuationDto) };
  }

  /** Deleting the last valuation deletes its yield; earlier ones stay while a later one exists. */
  async removeValuation(userId: string, id: string): Promise<void> {
    const row = await this.prisma.pocketValuation.findFirst({ where: { id, pocket: { userId } } });
    if (!row) throw AppException.notFound('Valuation not found');
    const later = await this.prisma.pocketValuation.count({
      where: { pocketId: row.pocketId, date: { gt: row.date } },
    });
    if (later > 0) {
      throw new AppException(
        'VALUATION_NOT_LATEST',
        HttpStatus.CONFLICT,
        'Only the last valuation of an investment can be deleted',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.pocketValuation.delete({ where: { id } });
      if (row.transactionId) await tx.transaction.delete({ where: { id: row.transactionId } });
    });
  }

  private lastValuationDate(valuations: readonly { date: Date }[]): LocalDate | null {
    return valuations.reduce<LocalDate | null>(
      (last, v) => (last ? maxDate(last, date(v.date)) : date(v.date)),
      null,
    );
  }

  /** Overdue since the last valuation or, without any, since the oldest investment. */
  private isOverdue(
    pockets: readonly { createdAt: Date; valuations: { date: Date }[] }[],
  ): boolean {
    if (pockets.length === 0) return false;
    const since =
      this.lastValuationDate(pockets.flatMap((p) => p.valuations)) ??
      pockets
        .map((p) => localDateAt(p.createdAt))
        .reduce((a, b) => (compareDates(a, b) <= 0 ? a : b));
    return valuationOverdue(since, this.clock.today());
  }
}
