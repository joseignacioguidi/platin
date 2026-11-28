import type { Currency, LocalDate, Money, RatesInput } from '@platin/domain';
import { freezeBase } from '../common/base-conversion';
import { toDbDate } from '../common/serialize';
import type { Prisma } from '../generated/prisma/client';

/** A valuation ready to be written: its yield (value − balance at its date) is already known. */
export interface PreparedValuation {
  pocketId: string;
  currency: Currency;
  day: LocalDate;
  value: Money;
  /** value − balance at the date; zero records the valuation without a movement. */
  difference: Money;
  /** The rates of the day, when the pocket is not in the base currency. */
  rate: RatesInput | undefined;
}

/**
 * INV-04 / INV-11 / INV-16: writes a valuation and, when it changes the balance, its YIELD
 * movement with the base amount frozen. Runs inside the caller's transaction. Returns its id.
 */
export async function insertValuation(
  tx: Prisma.TransactionClient,
  context: { userId: string; baseCurrency: Currency; yieldCategoryId: string },
  item: PreparedValuation,
  source: 'MANUAL' | 'AUTO',
): Promise<string> {
  let transactionId: string | null = null;
  if (!item.difference.isZero()) {
    const frozen = freezeBase(item.difference, context.baseCurrency, item.rate);
    const movement = await tx.transaction.create({
      data: {
        userId: context.userId,
        pocketId: item.pocketId,
        categoryId: context.yieldCategoryId,
        type: 'YIELD',
        origin: 'VALUATION',
        status: 'CONFIRMED',
        amount: item.difference.toString(),
        currency: item.currency,
        rateToBase: frozen.rateToBase,
        baseAmount: frozen.baseAmount,
        date: toDbDate(item.day),
      },
    });
    transactionId = movement.id;
  }
  const valuation = await tx.pocketValuation.create({
    data: {
      pocketId: item.pocketId,
      date: toDbDate(item.day),
      value: item.value.toString(),
      transactionId,
      source,
    },
  });
  return valuation.id;
}

/** The id of the user's YIELD category, where valuations record their yield. */
export async function yieldCategoryId(
  client: Prisma.TransactionClient | { category: Prisma.TransactionClient['category'] },
  userId: string,
): Promise<string> {
  const category = await client.category.findUniqueOrThrow({
    where: { userId_systemKey: { userId, systemKey: 'YIELD' } },
    select: { id: true },
  });
  return category.id;
}
