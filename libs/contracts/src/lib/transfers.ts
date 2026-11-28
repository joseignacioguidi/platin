import { TransferIntent } from '@platin/domain';
import { z } from 'zod';
import { amountSchema, currencySchema, localDateSchema, uuidSchema } from './common';
import { positiveUnitsSchema } from './common';

export const transferIntentSchema = z.enum([
  TransferIntent.SAVE,
  TransferIntent.INVEST,
  TransferIntent.REDEEM,
  TransferIntent.MOVE,
]);

/**
 * MOV-02 / CTA-05: money between two pockets, of the same account or of another one. Buying
 * dollars is a transfer from a peso pocket to a dollar pocket; the rate is the one implied by
 * the two amounts.
 */
export const createTransferRequestSchema = z
  .object({
    fromPocketId: uuidSchema,
    toPocketId: uuidSchema,
    amountOut: amountSchema,
    /** Required when the pockets have different currencies; otherwise equals amountOut. */
    amountIn: amountSchema.optional(),
    date: localDateSchema,
    description: z.string().trim().max(120).optional(),
    /**
     * INV-09: units bought or sold, required when one side is an investment linked to an
     * instrument (UNITS_REQUIRED) and not allowed otherwise (UNITS_NOT_LINKED).
     */
    units: positiveUnitsSchema.optional(),
    /**
     * INV-14: "Cobro de renta o amortización" of a bond or an ON: money out of the bond without
     * units (PAYOUT_NOT_ALLOWED for anything else).
     */
    payout: z.boolean().optional(),
    /** Ignored: the API derives the intent from the pockets' kinds (iteration 6). */
    intent: transferIntentSchema.optional(),
  })
  .refine((t) => t.fromPocketId !== t.toPocketId, {
    message: 'Elegí dos cuentas o reservas distintas',
    path: ['toPocketId'],
  })
  .refine((t) => !(t.payout && t.units), {
    message: 'Un cobro de renta no cambia la cantidad',
    path: ['units'],
  });

export const transferSchema = z.object({
  id: uuidSchema,
  fromPocketId: uuidSchema,
  toPocketId: uuidSchema.nullable(),
  /** Only for transfers between pockets (null for statement payments). */
  intent: transferIntentSchema.nullable(),
  statementId: uuidSchema.nullable(),
  amountOut: z.string(),
  currencyOut: currencySchema,
  amountIn: z.string(),
  currencyIn: currencySchema,
  /**
   * When the currencies differ: pesos per unit of the other currency, or (between two others)
   * units received per unit sent.
   */
  impliedRate: z.string().nullable(),
  date: z.string(),
  description: z.string().nullable(),
  /** Units of the linked investment it bought or sold (INV-09). */
  units: z.string().nullable(),
  /** A coupon or amortization of a bond or an ON (INV-14). */
  payout: z.boolean(),
});

export type CreateTransferRequest = z.infer<typeof createTransferRequestSchema>;
export type Transfer = z.infer<typeof transferSchema>;
