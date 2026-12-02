import { LocalDate } from './dates';
import { Money } from './money';
import { yieldFromValuation } from './investments';

/** A valuation as it is stored, with the balance its investment had at its date. */
export interface StoredValuation {
  id: string;
  date: LocalDate;
  value: Money;
  /** Its YIELD movement (zero when it recorded none). */
  yieldAmount: Money;
  /** The balance at its date as stored, its own yield included. */
  balanceAt: Money;
  /** Valued with a fund price 1.000 times too big: its value is divided by 1.000. */
  inflated: boolean;
}

export interface ValuationCorrection {
  id: string;
  date: LocalDate;
  value: Money;
  yieldAmount: Money;
  /** Its value was divided by 1.000; otherwise only its yield moved. */
  rescaled: boolean;
}

/**
 * ADR 0052: the corrections after the fund prices that were 1.000 times their real value. In date
 * order, an inflated valuation is divided by 1.000; every other one keeps its value. Each records
 * a new yield (value − balance before it, with the changes before it), so the balance after each
 * one is still its value. `initialChange` is what the initial balance moved. Returns only the
 * valuations that change.
 */
export function fundScaleCorrections(
  valuations: readonly StoredValuation[],
  initialChange: Money,
): ValuationCorrection[] {
  const sorted = [...valuations].sort((a, b) => a.date.localeCompare(b.date));
  const corrections: ValuationCorrection[] = [];
  let change = initialChange;
  for (const valuation of sorted) {
    const before = valuation.balanceAt.subtract(valuation.yieldAmount).add(change);
    const rescaled = valuation.inflated;
    const value = rescaled ? valuation.value.times('0.001') : valuation.value;
    const yieldAmount = yieldFromValuation(before, value);
    change = change.add(yieldAmount.subtract(valuation.yieldAmount));
    if (rescaled || !yieldAmount.equals(valuation.yieldAmount)) {
      corrections.push({ id: valuation.id, date: valuation.date, value, yieldAmount, rescaled });
    }
  }
  return corrections;
}
