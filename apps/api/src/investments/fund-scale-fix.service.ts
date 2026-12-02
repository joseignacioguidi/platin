import { Injectable } from '@nestjs/common';
import {
  Decimal,
  fundScaleCorrections,
  isPriceScaleJump,
  marketValue,
  Money,
  priceBase,
  round2,
} from '@platin/domain';
import { PocketBalancesService } from '../accounts/pocket-balances.service';
import { WITH_ACCOUNT } from '../accounts/pockets.service';
import { freezeBase } from '../common/base-conversion';
import { ClockService } from '../common/clock.service';
import { date } from '../common/serialize';
import { PrismaService } from '../prisma/prisma.service';
import { PricesService } from '../prices/prices.service';
import { UserRates } from '../rates/user-rates.service';
import { yieldCategoryId } from './valuation-writer';

/** The migration that turned the stored fund prices into the value of one unit (ADR 0052). */
export const FUND_UNIT_PRICE_MIGRATION = '20261205120000_fund_unit_price';

export interface FundScaleItem {
  userId: string;
  pocketId: string;
  account: string;
  name: string;
  currency: string;
  /** "initial 184310.88 → 184.31", "2026-12-02 52764219.65 → 52764.22 (yield …)". */
  changes: string[];
}

/**
 * ADR 0052 (issue #27): fixes what was written with the fund prices that were 1.000 times their
 * real value. A fund's automatic valuation written before the migration of the prices finished
 * is divided by 1.000 (and dated now in createdAt, so a second run leaves it alone); a fund linked
 * without what was paid started at its inflated value and its initial balance is divided too.
 * Every valuation after a change keeps its value and gets its yield again. Investments that were
 * unlinked keep their type (FCI) and their automatic valuations, so they are found too.
 */
@Injectable()
export class FundScaleFixService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly balances: PocketBalancesService,
    private readonly prices: PricesService,
    private readonly userRates: UserRates,
    private readonly clock: ClockService,
  ) {}

  async run(dryRun: boolean): Promise<FundScaleItem[]> {
    const cutoff = await this.cutoff();
    const pockets = await this.prisma.pocket.findMany({
      where: {
        kind: 'INVESTMENT',
        OR: [
          { holding: { instrument: { source: 'ARGENTINADATOS' } } },
          {
            instrument: 'MUTUAL_FUND',
            holding: { is: null },
            termDeposit: { is: null },
            valuations: { some: { source: 'AUTO', createdAt: { lt: cutoff } } },
          },
        ],
      },
      include: {
        ...WITH_ACCOUNT,
        holding: { include: { instrument: true } },
        valuations: { include: { transaction: true }, orderBy: { date: 'asc' } },
      },
      orderBy: [{ userId: 'asc' }, { accountId: 'asc' }, { sortOrder: 'asc' }],
    });
    const items: FundScaleItem[] = [];
    for (const pocket of pockets) {
      const currency = pocket.currency;
      const initial = Money.of(pocket.initialBalance.toFixed(2), currency);
      let newInitial = initial;
      if (pocket.holding && pocket.createdAt < cutoff) {
        const price = (await this.prices.stored([pocket.holding.instrumentId])).get(
          pocket.holding.instrumentId,
        );
        const expected =
          price &&
          marketValue(
            pocket.holding.initialUnits.toString(),
            price.price,
            currency,
            priceBase(pocket.holding.instrument.type),
          );
        if (expected && isPriceScaleJump(expected.amount, initial.amount)) {
          newInitial = initial.times('0.001');
        }
      }
      const stored = [];
      for (const valuation of pocket.valuations) {
        const day = date(valuation.date);
        stored.push({
          id: valuation.id,
          date: day,
          value: Money.of(valuation.value.toFixed(2), currency),
          yieldAmount: Money.of(valuation.transaction?.amount.toFixed(2) ?? '0', currency),
          balanceAt: await this.balances.balance(pocket.userId, pocket, day),
          inflated: valuation.source === 'AUTO' && valuation.createdAt < cutoff,
        });
      }
      const corrections = fundScaleCorrections(stored, newInitial.subtract(initial));
      if (corrections.length === 0 && newInitial.equals(initial)) continue;

      const changes: string[] = [];
      if (!newInitial.equals(initial)) changes.push(`initial ${initial} → ${newInitial}`);
      for (const correction of corrections) {
        const before = stored.find((v) => v.id === correction.id);
        changes.push(
          `${correction.date} value ${before?.value} → ${correction.value}, yield ${before?.yieldAmount} → ${correction.yieldAmount}`,
        );
      }
      items.push({
        userId: pocket.userId,
        pocketId: pocket.id,
        account: pocket.account.name,
        name: pocket.name,
        currency,
        changes,
      });
      if (dryRun) continue;

      const user = await this.prisma.user.findUniqueOrThrow({ where: { id: pocket.userId } });
      const categoryId = await yieldCategoryId(this.prisma, pocket.userId);
      const rates = new Map<string, Awaited<ReturnType<UserRates['tableFor']>>>();
      for (const correction of corrections) {
        const row = pocket.valuations.find((v) => v.id === correction.id);
        if (
          !row?.transaction &&
          !correction.yieldAmount.isZero() &&
          currency !== user.baseCurrency
        ) {
          rates.set(correction.id, await this.userRates.tableFor(pocket.userId, correction.date));
        }
      }
      const now = this.clock.now();
      await this.prisma.$transaction(async (tx) => {
        if (!newInitial.equals(initial)) {
          await tx.pocket.update({
            where: { id: pocket.id },
            data: { initialBalance: newInitial.toString() },
          });
        }
        for (const correction of corrections) {
          const row = pocket.valuations.find((v) => v.id === correction.id);
          if (!row) continue;
          let transactionId = row.transactionId;
          if (row.transaction && correction.yieldAmount.isZero()) {
            transactionId = null;
          } else if (row.transaction) {
            await tx.transaction.update({
              where: { id: row.transaction.id },
              data: {
                amount: correction.yieldAmount.toString(),
                baseAmount: round2(
                  correction.yieldAmount.amount.times(
                    new Decimal(row.transaction.rateToBase.toString()),
                  ),
                ).toFixed(2),
              },
            });
          } else if (!correction.yieldAmount.isZero()) {
            const frozen = freezeBase(
              correction.yieldAmount,
              user.baseCurrency,
              rates.get(correction.id),
            );
            const movement = await tx.transaction.create({
              data: {
                userId: pocket.userId,
                pocketId: pocket.id,
                categoryId,
                type: 'YIELD',
                origin: 'VALUATION',
                status: 'CONFIRMED',
                amount: correction.yieldAmount.toString(),
                currency,
                rateToBase: frozen.rateToBase,
                baseAmount: frozen.baseAmount,
                date: row.date,
              },
            });
            transactionId = movement.id;
          }
          await tx.pocketValuation.update({
            where: { id: row.id },
            data: {
              value: correction.value.toString(),
              transactionId,
              ...(correction.rescaled ? { createdAt: now } : {}),
            },
          });
          if (row.transaction && transactionId === null) {
            await tx.transaction.delete({ where: { id: row.transaction.id } });
          }
        }
      });
    }
    return items;
  }

  /** When the migration of the prices finished: what was valued before used the old prices. */
  private async cutoff(): Promise<Date> {
    const rows = await this.prisma.$queryRaw<{ finished_at: Date | null }[]>`
      SELECT finished_at FROM "_prisma_migrations"
      WHERE migration_name = ${FUND_UNIT_PRICE_MIGRATION} AND finished_at IS NOT NULL`;
    const finished = rows[0]?.finished_at;
    if (!finished) throw new Error(`Migration ${FUND_UNIT_PRICE_MIGRATION} has not been applied`);
    return finished;
  }
}
