import { Currency, InstrumentType } from './enums';
import { canConvert, RatesInput, valueIn } from './exchange';
import { Decimal, Money } from './money';

/** One investment of a portfolio, valued in its own currency (INV-17). */
export interface PortfolioPosition {
  id: string;
  accountId: string;
  instrument: InstrumentType;
  /** Its live value (units × price, the term deposit's value or its balance). */
  value: Money;
}

export interface PortfolioShare<K> {
  key: K;
  /** In the base currency. */
  value: Money;
  /** Share of the portfolio as a ratio with 4 decimals ("0.2531"); "0.0000" on an empty one. */
  weight: string;
}

export interface PortfolioBreakdown {
  /** Everything that could be valued, in the base currency. */
  total: Money;
  /** Each position in the base currency with its weight, in the order given. */
  positions: PortfolioShare<string>[];
  /** Biggest first; parts worth zero are left out. */
  byInstrument: PortfolioShare<InstrumentType>[];
  byCurrency: PortfolioShare<Currency>[];
  byAccount: PortfolioShare<string>[];
  /** Currencies without a rate: their positions are worth zero here and the screen warns. */
  unvalued: Currency[];
}

const WEIGHT_DECIMALS = 4;

function weightOf(value: Money, total: Money): string {
  return total.amount.greaterThan(0)
    ? value.amount.dividedBy(total.amount).toFixed(WEIGHT_DECIMALS, Decimal.ROUND_HALF_UP)
    : new Decimal(0).toFixed(WEIGHT_DECIMALS);
}

/** Converts to the base currency; a currency without a rate is worth zero (INV-05, INV-17). */
export function toBaseOrZero(amount: Money, base: Currency, rates: RatesInput | null): Money {
  return canConvert(amount.currency, base, rates)
    ? valueIn(amount, base, rates as RatesInput)
    : Money.zero(base);
}

function group<K>(
  entries: readonly { key: K; value: Money }[],
  base: Currency,
  total: Money,
): PortfolioShare<K>[] {
  const sums = new Map<K, Money>();
  for (const { key, value } of entries) {
    sums.set(key, (sums.get(key) ?? Money.zero(base)).add(value));
  }
  return [...sums.entries()]
    .filter(([, value]) => value.amount.greaterThan(0))
    .sort(([, a], [, b]) => b.compare(a))
    .map(([key, value]) => ({ key, value, weight: weightOf(value, total) }));
}

/**
 * INV-17: the composition of a portfolio. Every position is valued in the base currency with the
 * given rates; the weight of a position (or a type, a currency, an account) is its value ÷ the
 * portfolio's value. A currency without a rate adds zero and is reported in `unvalued`. Negative
 * values count as zero.
 */
export function portfolioBreakdown(
  positions: readonly PortfolioPosition[],
  base: Currency,
  rates: RatesInput | null,
): PortfolioBreakdown {
  const unvalued = new Set<Currency>();
  const valued = positions.map((position) => {
    if (!canConvert(position.value.currency, base, rates)) unvalued.add(position.value.currency);
    const inBase = toBaseOrZero(position.value, base, rates);
    return { position, value: inBase.isNegative() ? Money.zero(base) : inBase };
  });
  const total = Money.sum(
    valued.map((v) => v.value),
    base,
  );
  return {
    total,
    positions: valued.map(({ position, value }) => ({
      key: position.id,
      value,
      weight: weightOf(value, total),
    })),
    byInstrument: group(
      valued.map(({ position, value }) => ({ key: position.instrument, value })),
      base,
      total,
    ),
    byCurrency: group(
      valued.map(({ position, value }) => ({ key: position.value.currency, value })),
      base,
      total,
    ),
    byAccount: group(
      valued.map(({ position, value }) => ({ key: position.accountId, value })),
      base,
      total,
    ),
    unvalued: [...unvalued],
  };
}

/** The portfolio at the end of one month: what each investment had and had invested. */
export interface PortfolioMonth {
  /** "YYYY-MM". */
  period: string;
  values: readonly Money[];
  invested: readonly Money[];
  /** The rates of that day or the closest previous one; null without any. */
  rates: RatesInput | null;
}

export interface PortfolioPoint {
  period: string;
  value: Money;
  invested: Money;
}

/**
 * INV-17: the evolution of a portfolio, month by month, in the base currency. Each month uses its
 * own rates; a currency without a rate that month adds zero (only what is in the base currency
 * counts).
 */
export function portfolioHistory(
  months: readonly PortfolioMonth[],
  base: Currency,
): PortfolioPoint[] {
  const sum = (amounts: readonly Money[], rates: RatesInput | null) =>
    Money.sum(
      amounts.map((amount) => toBaseOrZero(amount, base, rates)),
      base,
    );
  return months.map((month) => ({
    period: month.period,
    value: sum(month.values, month.rates),
    invested: sum(month.invested, month.rates),
  }));
}
