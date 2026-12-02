import type { Instrument, InvestmentPocket, Investments } from '@platin/contracts';
import { Currency, CURRENCIES, Money, toDecimal } from '@platin/domain';
import { normalizeSearch, type PlStackSegment } from '@platin/web-ui';
import { ACCOUNTS_TEXTS } from '../accounts/accounts.texts';
import { INSTRUMENT_TONES } from './investment-format';

/** "0.2531" → "25,3 %" (a weight with one decimal, es-AR). */
export function formatWeight(weight: string): string {
  return `${toDecimal(weight).times(100).toDecimalPlaces(1).toFixed(1).replace('.', ',')} %`;
}

/** INV-17: the live value of some positions in each currency, in the app's order (MON-03). */
export function valueByCurrency(pockets: readonly InvestmentPocket[]): Money[] {
  const sums = new Map<Currency, Money>();
  for (const pocket of pockets) {
    const value = Money.of(pocket.pricing.marketValue, pocket.currency);
    sums.set(
      pocket.currency,
      (sums.get(pocket.currency) ?? Money.zero(pocket.currency)).add(value),
    );
  }
  return CURRENCIES.filter((currency) => sums.has(currency)).map(
    (currency) => sums.get(currency) as Money,
  );
}

/** INV-17: the composition by type of some positions, in the base currency, biggest first. */
export function compositionOf(
  pockets: readonly InvestmentPocket[],
  base: Currency,
): PlStackSegment[] {
  const sums = new Map<Instrument, Money>();
  for (const pocket of pockets) {
    const type = pocket.instrument ?? 'OTHER';
    const value = Money.of(pocket.baseValue, base);
    sums.set(type, (sums.get(type) ?? Money.zero(base)).add(value));
  }
  return [...sums.entries()]
    .filter(([, value]) => value.isPositive())
    .sort(([, a], [, b]) => b.compare(a))
    .map(([type, value]) => ({
      key: type,
      label: ACCOUNTS_TEXTS.instruments[type],
      amount: value.toString(),
      tone: INSTRUMENT_TONES[type],
    }));
}

/** The positions of a portfolio, the most valuable first (in the base currency). */
export function byValue(pockets: readonly InvestmentPocket[]): InvestmentPocket[] {
  return [...pockets].sort((a, b) => toDecimal(b.baseValue).comparedTo(toDecimal(a.baseValue)));
}

/** Issue #28: how the positions of a portfolio are ordered. */
export const POSITION_SORTS = ['value', 'yield', 'weight', 'name'] as const;
export type PositionSort = (typeof POSITION_SORTS)[number];

/** Issue #28: the search and filters of the positions of a portfolio. */
export interface PositionFilter {
  /** By name or ticker ("MIX", "GD35", "Superfondo"), without case or accents. */
  query: string;
  type: Instrument | null;
  currency: Currency | null;
  sort: PositionSort;
}

export const NO_POSITION_FILTER: PositionFilter = {
  query: '',
  type: null,
  currency: null,
  sort: 'value',
};

/** True when something narrows or reorders the list (the default order does not count). */
export function isFiltering(filter: PositionFilter): boolean {
  return (
    filter.query.trim() !== '' ||
    filter.type !== null ||
    filter.currency !== null ||
    filter.sort !== 'value'
  );
}

const yieldOf = (pocket: InvestmentPocket) =>
  pocket.pricing.liveYieldRate ?? pocket.summary.yieldRate;

/**
 * Issue #28: the positions that match the search, the type and the currency, in the chosen
 * order: value (default) and weight biggest first, yield % highest first (without one, last),
 * name alphabetically.
 */
export function filterPositions(
  pockets: readonly InvestmentPocket[],
  filter: PositionFilter,
): InvestmentPocket[] {
  const query = normalizeSearch(filter.query);
  const matches = pockets.filter((pocket) => {
    if (filter.type && (pocket.instrument ?? 'OTHER') !== filter.type) return false;
    if (filter.currency && pocket.currency !== filter.currency) return false;
    if (!query) return true;
    const listing = pocket.pricing.listing;
    return [pocket.name, listing?.symbol, listing?.name].some(
      (text) => !!text && normalizeSearch(text).includes(query),
    );
  });
  switch (filter.sort) {
    case 'name':
      return matches.sort((a, b) => a.name.localeCompare(b.name, 'es'));
    case 'weight':
      return matches.sort((a, b) => toDecimal(b.weight).comparedTo(toDecimal(a.weight)));
    case 'yield':
      return matches.sort((a, b) => {
        const [ra, rb] = [yieldOf(a), yieldOf(b)];
        if (ra === null || rb === null) return ra === rb ? 0 : ra === null ? 1 : -1;
        return toDecimal(rb).comparedTo(toDecimal(ra));
      });
    default:
      return byValue(matches);
  }
}

/** The filter remembered for a portfolio, or the default one when it is missing or broken. */
export function parsePositionFilter(raw: string | null): PositionFilter {
  try {
    const saved = JSON.parse(raw ?? 'null') as Partial<PositionFilter> | null;
    if (!saved || typeof saved !== 'object') return NO_POSITION_FILTER;
    return {
      query: typeof saved.query === 'string' ? saved.query : '',
      type:
        typeof saved.type === 'string' && saved.type in ACCOUNTS_TEXTS.instruments
          ? (saved.type as Instrument)
          : null,
      currency: CURRENCIES.includes(saved.currency as Currency)
        ? (saved.currency as Currency)
        : null,
      sort: POSITION_SORTS.includes(saved.sort as PositionSort)
        ? (saved.sort as PositionSort)
        : 'value',
    };
  } catch {
    return NO_POSITION_FILTER;
  }
}

/** One account's part of the overview, or null when it has no investments. */
export function accountPortfolio(data: Investments | undefined, accountId: string) {
  const account = data?.accounts.find((a) => a.id === accountId);
  if (!data || !account || account.pockets.length === 0) return null;
  return {
    pockets: account.pockets,
    share: data.base.byAccount.find((s) => s.accountId === accountId) ?? null,
    currency: data.base.currency,
  };
}
