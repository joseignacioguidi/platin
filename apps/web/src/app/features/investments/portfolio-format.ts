import type { Instrument, InvestmentPocket, Investments } from '@platin/contracts';
import { Currency, CURRENCIES, Money, toDecimal } from '@platin/domain';
import type { PlStackSegment } from '@platin/web-ui';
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
      label: ACCOUNTS_TEXTS.instruments[type],
      amount: value.toString(),
      tone: INSTRUMENT_TONES[type],
    }));
}

/** The positions of a portfolio, the most valuable first (in the base currency). */
export function byValue(pockets: readonly InvestmentPocket[]): InvestmentPocket[] {
  return [...pockets].sort((a, b) => toDecimal(b.baseValue).comparedTo(toDecimal(a.baseValue)));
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
