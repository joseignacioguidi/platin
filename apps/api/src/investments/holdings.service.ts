import { HttpStatus, Injectable } from '@nestjs/common';
import type {
  HoldingAdjustment,
  HoldingAdjustmentRequest,
  HoldingAdjustmentsResponse,
  HoldingRequest,
  InvestmentPocket,
} from '@platin/contracts';
import {
  compareDates,
  Decimal,
  holdingUnits,
  marketValue,
  priceBase,
  UNITS_DECIMALS,
} from '@platin/domain';
import { PocketsService, PocketWithAccount } from '../accounts/pockets.service';
import { AppException } from '../common/app-exception';
import { ClockService } from '../common/clock.service';
import { date, toDbDate } from '../common/serialize';
import type { HoldingAdjustment as AdjustmentRow } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PricesService } from '../prices/prices.service';
import { assertLinkable } from './holding-rules';
import { assertUnitsNotNegative, unitChanges } from './holding-units';
import { InvestmentsService } from './investments.service';
import { insertValuation, PreparedValuation, yieldCategoryId } from './valuation-writer';

const units = (value: string) => new Decimal(value).toFixed(UNITS_DECIMALS);

function toAdjustmentDto(row: AdjustmentRow): HoldingAdjustment {
  return {
    id: row.id,
    pocketId: row.pocketId,
    date: date(row.date),
    units: row.units.toFixed(UNITS_DECIMALS),
    direction: row.direction,
    note: row.note,
  };
}

/**
 * INV-07 / INV-10: an investment linked to an instrument of the catalog, its corrections of
 * units, and going back to manual. Links hang from the pocket and are filtered by its user.
 */
@Injectable()
export class HoldingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pockets: PocketsService,
    private readonly investments: InvestmentsService,
    private readonly clock: ClockService,
    private readonly prices: PricesService,
  ) {}

  /**
   * Links (or relinks) the pocket to an instrument with the units it already had. INV-16: in the
   * same transaction it is valued at market today (units × last stored price), unless it already
   * has a valuation today or later, or the instrument has no price yet.
   */
  async link(userId: string, pocketId: string, request: HoldingRequest): Promise<InvestmentPocket> {
    const pocket = await this.investmentPocket(userId, pocketId);
    const instrument = await this.prisma.instrument.findUnique({
      where: { id: request.instrumentId },
    });
    const current = await this.prisma.pocketHolding.findUnique({ where: { pocketId } });
    assertLinkable(pocket, instrument, current?.instrumentId);
    const initialUnits = units(request.initialUnits);
    const today = this.clock.today();
    const price = (await this.prices.stored([instrument.id])).get(instrument.id);
    const latest = await this.prisma.pocketValuation.findFirst({
      where: { pocketId },
      orderBy: { date: 'desc' },
    });
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    let valuation: PreparedValuation | null = null;
    if (price && (!latest || compareDates(date(latest.date), today) < 0)) {
      const held = holdingUnits(initialUnits, await unitChanges(this.prisma, pocketId), today);
      const value = marketValue(held, price.price, pocket.currency, priceBase(instrument.type));
      valuation = await this.investments.prepareValuation(
        userId,
        user.baseCurrency,
        pocket,
        today,
        value,
      );
    }
    const categoryId = await yieldCategoryId(this.prisma, userId);
    await this.prisma.$transaction(async (tx) => {
      // A pocket is either linked or a term deposit, never both.
      await tx.termDeposit.deleteMany({ where: { pocketId } });
      await assertUnitsNotNegative(tx, pocketId, { initialUnits });
      await tx.pocketHolding.upsert({
        where: { pocketId },
        // The injected clock, not the DB default: since() reads it as a business date (INV-11).
        create: {
          pocketId,
          instrumentId: instrument.id,
          initialUnits,
          createdAt: this.clock.now(),
        },
        update: { instrumentId: instrument.id, initialUnits },
      });
      if (valuation) {
        await insertValuation(
          tx,
          { userId, baseCurrency: user.baseCurrency, yieldCategoryId: categoryId },
          valuation,
          'AUTO',
        );
      }
    });
    return this.investments.pocket(userId, pocketId);
  }

  /** Back to manual: valuations and movements stay; the corrections go with the link. */
  async unlink(userId: string, pocketId: string): Promise<InvestmentPocket> {
    await this.investmentPocket(userId, pocketId);
    await this.prisma.$transaction([
      this.prisma.holdingAdjustment.deleteMany({ where: { pocketId } }),
      this.prisma.pocketHolding.deleteMany({ where: { pocketId } }),
    ]);
    return this.investments.pocket(userId, pocketId);
  }

  async adjustments(userId: string, pocketId: string): Promise<HoldingAdjustmentsResponse> {
    await this.investmentPocket(userId, pocketId, { active: false });
    const rows = await this.prisma.holdingAdjustment.findMany({
      where: { pocketId },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    });
    return { items: rows.map(toAdjustmentDto) };
  }

  /** INV-10: adds or subtracts units with a date and a reason, without moving money. */
  async addAdjustment(
    userId: string,
    pocketId: string,
    request: HoldingAdjustmentRequest,
  ): Promise<HoldingAdjustment> {
    await this.investmentPocket(userId, pocketId);
    this.clock.assertNotFuture(request.date);
    const holding = await this.prisma.pocketHolding.findUnique({ where: { pocketId } });
    if (!holding) throw this.notLinked();
    const amount = units(request.units);
    await assertUnitsNotNegative(this.prisma, pocketId, {
      adding: { date: request.date, direction: request.direction, units: amount },
    });
    const row = await this.prisma.holdingAdjustment.create({
      data: {
        pocketId,
        date: toDbDate(request.date),
        units: amount,
        direction: request.direction,
        note: request.note || null,
      },
    });
    return toAdjustmentDto(row);
  }

  async removeAdjustment(userId: string, id: string): Promise<void> {
    const row = await this.prisma.holdingAdjustment.findFirst({
      where: { id, pocket: { userId } },
    });
    if (!row) throw AppException.notFound('Correction not found');
    await assertUnitsNotNegative(this.prisma, row.pocketId, { withoutAdjustmentId: id });
    await this.prisma.holdingAdjustment.delete({ where: { id } });
  }

  private async investmentPocket(
    userId: string,
    pocketId: string,
    { active = true }: { active?: boolean } = {},
  ): Promise<PocketWithAccount> {
    const pocket = active
      ? await this.pockets.getActive(userId, pocketId)
      : await this.pockets.getOwned(userId, pocketId);
    if (pocket.kind !== 'INVESTMENT') {
      throw new AppException(
        'NOT_AN_INVESTMENT',
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Only investment pockets are linked to instruments',
      );
    }
    return pocket;
  }

  private notLinked(): AppException {
    return new AppException(
      'HOLDING_NOT_LINKED',
      HttpStatus.UNPROCESSABLE_ENTITY,
      'The investment is not linked to an instrument',
    );
  }
}
