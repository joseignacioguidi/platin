import { daysBetween, LocalDate } from './dates';
import { Currency } from './enums';
import { splitInstallments } from './installments';
import { Money } from './money';
import { normalizeText } from './text-entry';

/** How a line of a bank statement is classified (IMP-02, "Cómo se lee"). */
export type StatementLineKind = 'CHARGE' | 'ADJUSTMENT' | 'PAYMENT';

export interface StatementLine {
  date: LocalDate | null;
  description: string;
  /** Always positive; `credit` marks a bonus or a refund that subtracts. */
  amount: string;
  currency: Currency;
  credit: boolean;
  /** "cuota k de N". */
  installment: { number: number; count: number } | null;
  kind: StatementLineKind;
}

/** A charge already in platin on that card. */
export interface ExistingCharge {
  id: string;
  date: LocalDate;
  description: string;
  totalAmount: string;
  currency: Currency;
  installmentsCount: number;
}

export type ReviewReason =
  /** Same amount, but the date is more than 3 days away. */
  | 'DATE_OUTSIDE_WINDOW'
  /** Two charges fit equally well. */
  | 'SEVERAL_CANDIDATES'
  /** Same day and a similar description, another amount. */
  | 'OTHER_AMOUNT';

export type LineMatch =
  | { status: 'ALREADY_LOADED'; chargeId: string }
  | { status: 'REVIEW'; reason: ReviewReason; chargeIds: string[] }
  | { status: 'NEW' };

/** "Hasta 3 días antes o después". */
export const MATCH_WINDOW_DAYS = 3;
/** A charge's last installment carries the rounding difference: one cent is still the same. */
const INSTALLMENT_TOLERANCE = Money.of('0.01', 'ARS');

function sameAmount(a: Money, b: Money, tolerance: boolean): boolean {
  if (a.currency !== b.currency) return false;
  const difference = a.subtract(b).abs();
  return tolerance
    ? !difference.greaterThan(Money.of(INSTALLMENT_TOLERANCE.amount, a.currency))
    : difference.isZero();
}

/** The amount of installment `number` of a charge, as platin splits it. */
function installmentOf(charge: ExistingCharge, number: number): Money | null {
  if (number < 1 || number > charge.installmentsCount) return null;
  return splitInstallments(Money.of(charge.totalAmount, charge.currency), charge.installmentsCount)[
    number - 1
  ].amount;
}

function firstWord(text: string): string {
  return normalizeText(text).split(' ')[0] ?? '';
}

function similar(a: string, b: string): boolean {
  const left = firstWord(a);
  const right = firstWord(b);
  return left.length >= 3 && left === right;
}

/**
 * IMP-02/03: which lines of a statement are already in platin. For each charge line, in order
 * and never using the same platin charge twice:
 * - one payment: a charge in the same currency, same exact amount, up to 3 days apart (the
 *   closest; two equally close need review);
 * - installment k of N: a charge of N installments whose installment k has the same amount (or one
 *   cent off) and whose purchase date is up to 3 days apart;
 * - review: same amount out of the window, or same day and a similar description with another
 *   amount;
 * - new: nothing of the above.
 * Adjustment and payment lines are not charges: they get `null`.
 */
export function matchStatementLines(
  lines: readonly StatementLine[],
  charges: readonly ExistingCharge[],
): (LineMatch | null)[] {
  const used = new Set<string>();
  return lines.map((line) => {
    if (line.kind !== 'CHARGE' || line.date === null || line.credit) return null;
    const date = line.date;
    const amount = Money.of(line.amount, line.currency);
    const free = charges.filter((charge) => !used.has(charge.id) && charge.currency === line.currency);
    const fits = (charge: ExistingCharge): boolean => {
      if (line.installment) {
        if (charge.installmentsCount !== line.installment.count) return false;
        const installment = installmentOf(charge, line.installment.number);
        return installment !== null && sameAmount(installment, amount, true);
      }
      return charge.installmentsCount === 1 && sameAmount(Money.of(charge.totalAmount, charge.currency), amount, false);
    };
    const distance = (charge: ExistingCharge) => Math.abs(daysBetween(charge.date, date));

    const sameAmountCharges = free.filter(fits);
    const inWindow = sameAmountCharges
      .filter((charge) => distance(charge) <= MATCH_WINDOW_DAYS)
      .sort((a, b) => distance(a) - distance(b));
    if (inWindow.length > 0) {
      const [best, second] = inWindow;
      if (second && distance(second) === distance(best)) {
        return { status: 'REVIEW', reason: 'SEVERAL_CANDIDATES', chargeIds: [best.id, second.id] };
      }
      used.add(best.id);
      return { status: 'ALREADY_LOADED', chargeId: best.id };
    }
    if (sameAmountCharges.length > 0) {
      return {
        status: 'REVIEW',
        reason: 'DATE_OUTSIDE_WINDOW',
        chargeIds: sameAmountCharges.map((charge) => charge.id),
      };
    }
    const sameDay = free.filter(
      (charge) => distance(charge) === 0 && similar(charge.description, line.description),
    );
    if (sameDay.length > 0) {
      return { status: 'REVIEW', reason: 'OTHER_AMOUNT', chargeIds: sameDay.map((charge) => charge.id) };
    }
    return { status: 'NEW' };
  });
}

export interface ChecksumByCurrency {
  currency: Currency;
  /** Charges plus adjustments of the file (credits subtract). */
  lines: Money;
  bank: Money;
  ok: boolean;
}

/** "Control de suma": up to $ 1 of difference per currency. */
export const CHECKSUM_TOLERANCE = '1.00';

/**
 * IMP-02 "Control de suma": charges + adjustments of each currency have to give the bank's
 * total, within $ 1. Payment lines (of the previous statement) do not count. A currency with a
 * bank total and no lines, or lines and no bank total, does not add up.
 */
export function statementChecksum(
  lines: readonly StatementLine[],
  totals: readonly { currency: Currency; amount: string }[],
): { ok: boolean; byCurrency: ChecksumByCurrency[] } {
  const currencies = new Set<Currency>([
    ...totals.map((total) => total.currency),
    ...lines.filter((line) => line.kind !== 'PAYMENT').map((line) => line.currency),
  ]);
  const byCurrency = [...currencies].map((currency): ChecksumByCurrency => {
    const sum = lines
      .filter((line) => line.kind !== 'PAYMENT' && line.currency === currency)
      .reduce((total, line) => {
        const amount = Money.of(line.amount, currency);
        return line.credit ? total.subtract(amount) : total.add(amount);
      }, Money.zero(currency));
    const bank = Money.of(totals.find((total) => total.currency === currency)?.amount ?? '0', currency);
    const ok = !sum.subtract(bank).abs().greaterThan(Money.of(CHECKSUM_TOLERANCE, currency));
    return { currency, lines: sum, bank, ok };
  });
  return { ok: byCurrency.every((entry) => entry.ok), byCurrency };
}

/** Labels of personal data lines in a statement (the holder, the address, tax ids). */
const PERSONAL = /^(\s*(?:titular|nombre(?: y apellido)?|apellido y nombre|domicilio|direcci[oó]n|localidad|c\.?p\.?|cuit|cuil|dni|documento|e-?mail|tel[eé]fono)\s*[:.]?)(.*)$/gim;
/** 13 to 19 digits, maybe grouped by spaces or dashes: a card number. */
const CARD_NUMBER = /\b(?:\d[ -]?){12,18}\d\b/g;

/**
 * IMP-01 / "Privacidad": before a statement's text goes to the model, the full card number keeps
 * only its last 4 digits and the lines with the holder's name, address or ids lose their value.
 */
export function redactStatementText(text: string): string {
  return text
    .replace(CARD_NUMBER, (match) => {
      const digits = match.replace(/\D/g, '');
      return `XXXX XXXX XXXX ${digits.slice(-4)}`;
    })
    .replace(PERSONAL, (_line, label: string) => `${label.trimEnd()} [oculto]`);
}
