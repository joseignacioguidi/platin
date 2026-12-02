import type { Instrument, Pricing } from '@platin/contracts';
import { Currency, dateParts, LocalDate, priceBase, toDecimal } from '@platin/domain';
import { priceMoneyText, type PlStackTone } from '@platin/web-ui';
import { INVESTMENTS_TEXTS } from './investments.texts';

/** Color of each instrument in the composition bar and the list (palette tokens only). */
export const INSTRUMENT_TONES: Record<Instrument, PlStackTone> = {
  CEDEAR: 'transfer',
  STOCK: 'card',
  MUTUAL_FUND: 'savings',
  TERM_DEPOSIT: 'brand',
  CRYPTO: 'pending',
  BOND: 'ink',
  CORPORATE_BOND: 'muted',
  OTHER: 'expense',
};

/** Background class of each tone, for legend dots and row markers. */
export const TONE_BG: Record<PlStackTone, string> = {
  expense: 'bg-expense',
  muted: 'bg-muted',
  card: 'bg-card',
  brand: 'bg-brand',
  pending: 'bg-pending',
  transfer: 'bg-transfer',
  savings: 'bg-savings',
  ink: 'bg-ink',
};

/** "$ 21.420,00", "$ 184,310881" or, for bonds and ONs, "USD 49,61 c/100" (INV-13, 15). */
export function priceText(
  price: string,
  currency: Currency,
  type: Instrument,
  hidden: boolean,
): string {
  const text = priceMoneyText(price, currency, hidden);
  return priceBase(type) === '1' ? text : INVESTMENTS_TEXTS.units.per100(text);
}

/** INV-15: "60 CEDEARs × $ 21.420,00" or "1.000 VN × USD 49,61 c/100"; null without a price. */
export function unitsTimesPrice(
  pricing: Pricing,
  currency: Currency,
  hidden: boolean,
): string | null {
  const listing = pricing.listing;
  if (!listing || !pricing.units || !pricing.price) return null;
  const t = INVESTMENTS_TEXTS.units;
  const units = t.count(formatUnits(pricing.units), t.countNames[listing.type] || listing.symbol);
  return `${units} × ${priceText(pricing.price, currency, listing.type, hidden)}`;
}

/** "0.0790" → "+7,9 %" (one decimal, es-AR, always signed). */
export function formatRate(rate: string): string {
  const percent = toDecimal(rate).times(100).toDecimalPlaces(1);
  const sign = percent.isNegative() ? '−' : '+';
  return `${sign}${percent.abs().toFixed(1).replace('.', ',')} %`;
}

/** "30" or "29,5" (a percentage as typed) → "0.300000"; undefined if it is not a rate. */
export function tnaFromPercent(typed: string): string | undefined {
  const value = typed.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(value)) return undefined;
  const ratio = toDecimal(value).dividedBy(100);
  return ratio.greaterThanOrEqualTo(100) ? undefined : ratio.toFixed(6);
}

/** "0.300000" → "30"; "0.295000" → "29,5". */
export function percentFromTna(tna: string): string {
  return toDecimal(tna).times(100).toDecimalPlaces(4).toString().replace('.', ',');
}

/** Units as typed ("24,25357324" or "24.25"): up to 8 decimals; undefined otherwise. */
export function parseTypedUnits(typed: string): string | undefined {
  const value = typed.trim().replace(/\s/g, '').replace(',', '.');
  return /^\d{1,16}(\.\d{1,8})?$/.test(value) ? value.replace(/^0+(?=\d)/, '') : undefined;
}

/** "174.25357324" → "174,25357324"; "150.00000000" → "150" (es-AR, no trailing zeros). */
export function formatUnits(units: string): string {
  const [whole, decimals = ''] = toDecimal(units).toFixed(8).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const trimmed = decimals.replace(/0+$/, '');
  return trimmed ? `${grouped},${trimmed}` : grouped;
}

/** "27/11": the date of a price next to it (INV-15). */
export function dayMonth(date: LocalDate): string {
  const { day, month } = dateParts(date);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`;
}
