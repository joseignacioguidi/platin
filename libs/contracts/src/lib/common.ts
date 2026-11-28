import { Currency, isLocalDate, isPeriod, LocalDate, Period, RateType } from '@platin/domain';
import { z } from 'zod';

/** Positive decimal amount as string, up to 2 decimals: "18500.00". */
export const amountSchema = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Ingresá un monto válido')
  .refine((value) => Number.parseFloat(value) > 0, 'El monto tiene que ser mayor a cero');

/** Signed decimal amount (balances, adjustments). */
export const signedAmountSchema = z
  .string()
  .regex(/^-?\d{1,16}(\.\d{1,2})?$/, 'Ingresá un monto válido');

/** Non-negative amount (initial balances, limits). */
export const nonNegativeAmountSchema = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Ingresá un monto válido');

/** Exchange rate (pesos per unit of a currency, or factor to base), up to 6 decimals. */
export const rateSchema = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,6})?$/, 'Ingresá una cotización válida')
  .refine((value) => Number.parseFloat(value) > 0, 'La cotización tiene que ser mayor a cero');

/**
 * Years a date or period may have. Outside them the calendar math reaches years the domain can't
 * write (the month after 9999-12 is "10000-01") and nobody manages money there (SEC-F10).
 */
export const MIN_YEAR = 1900;
export const MAX_YEAR = 2999;

const inYearRange = (value: string): boolean => {
  const year = Number(value.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR;
};

export const localDateSchema = z
  .string()
  .refine((value): value is LocalDate => isLocalDate(value), 'Fecha inválida (AAAA-MM-DD)')
  .refine(inYearRange, `El año tiene que estar entre ${MIN_YEAR} y ${MAX_YEAR}`)
  .transform((value) => value as LocalDate);

export const periodSchema = z
  .string()
  .refine((value): value is Period => isPeriod(value), 'Período inválido (AAAA-MM)')
  .refine(inYearRange, `El año tiene que estar entre ${MIN_YEAR} y ${MAX_YEAR}`)
  .transform((value) => value as Period);

/** Every currency a pocket, movement, fixed item, goal or investment can use (MON-02). */
export const currencySchema = z.enum([
  Currency.ARS,
  Currency.USD,
  Currency.EUR,
  Currency.BRL,
  Currency.CLP,
  Currency.UYU,
]);
/** Cards stay in pesos and dollars, like the banks' statements (MON-05). */
export const cardCurrencySchema = z.enum([Currency.ARS, Currency.USD]);
/** The user's base currency: pesos or dollars. */
export const baseCurrencySchema = z.enum([Currency.ARS, Currency.USD]);

/** One total of a currency, in lists that only include the currencies in use (MON-03). */
export const currencyAmountSchema = z.object({ currency: currencySchema, amount: z.string() });
export type CurrencyAmount = z.infer<typeof currencyAmountSchema>;
export const rateTypeSchema = z.enum([RateType.OFICIAL, RateType.MEP, RateType.BLUE]);

export const uuidSchema = z.uuid();

export const idParamSchema = z.object({ id: uuidSchema });

/** Cursor pagination: `?cursor=&limit=`. */
export const paginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function pageSchema<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: z.string().nullable() });
}

/** Units (CEDEARs, shares, fund units, coins, face value): up to 16 digits and 8 decimals. */
export const unitsSchema = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,8})?$/, 'Ingresá una cantidad válida');

/** Positive units: what a transfer or a correction moves. */
export const positiveUnitsSchema = unitsSchema.refine(
  (value) => /[1-9]/.test(value),
  'La cantidad tiene que ser mayor a cero',
);
