import { HttpStatus, Injectable } from '@nestjs/common';
import type { CreateTransferRequest, Transfer } from '@platin/contracts';
import {
  Currency,
  Decimal,
  impliedRate,
  Money,
  transferHasAccount,
  TransferIntent,
  transferIntent,
  UNITS_DECIMALS,
} from '@platin/domain';
import { PocketsService } from '../accounts/pockets.service';
import { AppException } from '../common/app-exception';
import { CurrenciesService } from '../common/currencies.service';
import { ClockService } from '../common/clock.service';
import { date, money, toDbDate } from '../common/serialize';
import type { Pocket, Transfer as TransferRow } from '../generated/prisma/client';
import { assertUnitsNotNegative } from '../investments/holding-units';
import { PrismaService } from '../prisma/prisma.service';

export function toTransferDto(
  row: TransferRow,
  currencyOut: Currency,
  intent: TransferIntent | null,
): Transfer {
  const out = Money.of(row.amountOut.toFixed(2), currencyOut);
  const into = Money.of(row.amountIn.toFixed(2), row.currencyIn);
  return {
    id: row.id,
    fromPocketId: row.fromPocketId,
    toPocketId: row.toPocketId,
    intent,
    statementId: row.statementId,
    amountOut: money(row.amountOut),
    currencyOut,
    amountIn: money(row.amountIn),
    currencyIn: row.currencyIn,
    impliedRate: impliedRate(out, into) ?? null,
    date: date(row.date),
    description: row.description,
    units: row.units ? row.units.toFixed(UNITS_DECIMALS) : null,
    payout: row.payout,
  };
}

/**
 * MOV-02 / CTA-05, 06 / INV-02: money between account balances, or between an account balance
 * and a reserve, of the same account or of another one.
 * Between currencies the rate is the one implied by the two amounts the user typed.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pockets: PocketsService,
    private readonly currencies: CurrenciesService,
    private readonly clock: ClockService,
  ) {}

  async create(userId: string, request: CreateTransferRequest): Promise<Transfer> {
    // Transfers are not scheduled (MOV-08).
    this.clock.assertNotFuture(request.date);
    const from = await this.pockets.getActive(userId, request.fromPocketId);
    const to = await this.pockets.getActive(userId, request.toPocketId);
    await this.currencies.assertEnabled(userId, from.currency, to.currency);
    // An account balance on one end; the intent comes from the kinds (the request's is ignored).
    if (!transferHasAccount(from.kind, to.kind)) {
      throw new AppException(
        'TRANSFER_NEEDS_ACCOUNT',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Between two reserves the money goes through an account balance',
      );
    }
    const amountIn = this.amountIn(from, to, request);
    const payout = request.payout ?? false;
    if (payout) await this.assertPayout(from, to);
    const units = payout ? null : await this.units(from.id, to.id, request);

    const row = await this.prisma.transfer.create({
      data: {
        userId,
        fromPocketId: from.id,
        toPocketId: to.id,
        amountOut: Money.of(request.amountOut, from.currency).toString(),
        amountIn: amountIn.toString(),
        currencyIn: to.currency,
        date: toDbDate(request.date),
        description: request.description || null,
        units,
        payout,
      },
    });
    return toTransferDto(row, from.currency, transferIntent(from.kind, to.kind));
  }

  async get(userId: string, id: string): Promise<Transfer> {
    const row = await this.getOwned(userId, id);
    const from = await this.pockets.getOwned(userId, row.fromPocketId);
    const to = row.toPocketId ? await this.pockets.getOwned(userId, row.toPocketId) : null;
    return toTransferDto(row, from.currency, to ? transferIntent(from.kind, to.kind) : null);
  }

  async remove(userId: string, id: string): Promise<void> {
    const row = await this.getOwned(userId, id);
    if (row.statementId) {
      throw new AppException(
        'STATEMENT_PAYMENT',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Statement payments are removed from the card',
      );
    }
    // Deleting a purchase of a linked investment must not leave its units negative (INV-09).
    if (row.units) {
      for (const pocketId of [row.fromPocketId, row.toPocketId]) {
        if (pocketId)
          await assertUnitsNotNegative(this.prisma, pocketId, { withoutTransferId: id });
      }
    }
    await this.prisma.transfer.delete({ where: { id } });
  }

  /**
   * INV-09: a transfer to or from an investment linked to an instrument carries the units it
   * bought or sold; any other transfer has none. Selling more than there is is refused.
   */
  private async units(
    fromId: string,
    toId: string,
    request: CreateTransferRequest,
  ): Promise<string | null> {
    const holdings = await this.prisma.pocketHolding.findMany({
      where: { pocketId: { in: [fromId, toId] } },
      select: { pocketId: true },
    });
    if (holdings.length === 0) {
      if (request.units) {
        throw new AppException(
          'UNITS_NOT_LINKED',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'Units go only with an investment linked to an instrument',
        );
      }
      return null;
    }
    if (!request.units) {
      throw new AppException(
        'UNITS_REQUIRED',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'An investment linked to an instrument needs the units bought or sold',
      );
    }
    const units = new Decimal(request.units).toFixed(UNITS_DECIMALS);
    if (holdings.some((h) => h.pocketId === fromId)) {
      await assertUnitsNotNegative(this.prisma, fromId, {
        adding: { date: request.date, direction: 'OUT', units },
      });
    }
    return units;
  }

  /**
   * INV-14: a coupon or an amortization goes from a bond or an ON linked to an instrument to an
   * account balance (a REDEEM), without units: the face value stays and the price drops by itself.
   */
  private async assertPayout(from: Pocket, to: Pocket): Promise<void> {
    const holding = await this.prisma.pocketHolding.findUnique({
      where: { pocketId: from.id },
      include: { instrument: { select: { type: true } } },
    });
    const fixedIncome =
      holding?.instrument.type === 'BOND' || holding?.instrument.type === 'CORPORATE_BOND';
    if (!fixedIncome || transferIntent(from.kind, to.kind) !== TransferIntent.REDEEM) {
      throw new AppException(
        'PAYOUT_NOT_ALLOWED',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Only a bond or an ON linked to an instrument pays out to an account balance',
      );
    }
  }

  private amountIn(from: Pocket, to: Pocket, request: CreateTransferRequest): Money {
    if (from.currency === to.currency) {
      if (
        request.amountIn &&
        !Money.of(request.amountIn, to.currency).equals(Money.of(request.amountOut, to.currency))
      ) {
        throw new AppException(
          'TRANSFER_AMOUNTS_DIFFER',
          HttpStatus.UNPROCESSABLE_ENTITY,
          'Between pockets of the same currency both amounts must match',
        );
      }
      return Money.of(request.amountOut, to.currency);
    }
    if (!request.amountIn) {
      throw new AppException(
        'TRANSFER_AMOUNT_IN_REQUIRED',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Between currencies, the amount received is required',
      );
    }
    return Money.of(request.amountIn, to.currency);
  }

  private async getOwned(userId: string, id: string): Promise<TransferRow> {
    const row = await this.prisma.transfer.findFirst({ where: { id, userId } });
    if (!row) throw AppException.notFound('Transfer not found');
    return row;
  }
}
