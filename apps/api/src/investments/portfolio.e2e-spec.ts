import type { Account, Investments, Pocket } from '@platin/contracts';
import { parseLocalDate } from '@platin/domain';
import { as, registerUser, TestUser } from '../../test/auth-helpers';
import { addPocket, createAccount } from '../../test/fixtures';
import { createTestApp, resetDatabase, TestContext } from '../../test/test-app';
import { ClockService } from '../common/clock.service';

/**
 * Phase 46: the portfolio is a view over the investment pockets (INV-17). Weights, composition by
 * currency and account, and the evolution with the rates of each month end.
 */
describe('portfolio', () => {
  let ctx: TestContext;
  let user: TestUser;
  let santander: Account;
  let mp: Account;
  let shares: Pocket;
  let bonds: Pocket;
  let fund: Pocket;

  const api = () => as(ctx.app, user);
  const created = (pocket: Pocket, day: string) =>
    ctx.prisma.pocket.update({
      where: { id: pocket.id },
      data: { createdAt: new Date(`${day}T15:00:00Z`) },
    });

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    const clock = ctx.app.get(ClockService);
    vi.spyOn(clock, 'today').mockReturnValue(parseLocalDate('2026-11-25'));
    vi.spyOn(clock, 'now').mockReturnValue(new Date('2026-11-25T15:00:00Z'));
    await resetDatabase(ctx.prisma);
    user = await registerUser(ctx.app);
    santander = await createAccount(ctx.app, user, { name: 'Santander', kind: 'BANK' });
    mp = await createAccount(ctx.app, user, { name: 'Mercado Pago', kind: 'WALLET' });
    const investment = (account: Account, name: string, currency: string, initialBalance: string) =>
      addPocket(ctx.app, user, account.id, {
        name,
        kind: 'INVESTMENT',
        instrument: currency === 'USD' ? 'BOND' : name === 'FCI' ? 'MUTUAL_FUND' : 'STOCK',
        currency,
        initialBalance,
      });
    shares = await investment(santander, 'Acciones', 'ARS', '1000000');
    bonds = await investment(santander, 'Bonos', 'USD', '500');
    fund = await investment(mp, 'FCI', 'ARS', '400000');
    await created(shares, '2026-09-15');
    await created(bonds, '2026-09-15');
    await created(fund, '2026-10-15');
    await api()
      .post('/api/v1/investments/valuations')
      .send({ items: [{ pocketId: shares.id, date: '2026-10-31', value: '1100000' }] })
      .expect(201);
    // A MEP dollar stored on 30/10 (today's comes from the fake provider: 1.200).
    await ctx.prisma.exchangeRate.create({
      data: {
        date: new Date('2026-10-30'),
        currency: 'USD',
        type: 'MEP',
        buy: '1090',
        sell: '1100',
        source: 'test',
      },
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
  });

  it("weights each position, type, currency and account in pesos with today's rates", async () => {
    const res: Investments = (await api().get('/api/v1/investments').expect(200)).body;
    // 1.100.000 + USD 500 × 1.200 + 400.000 = 2.100.000.
    expect(res.base.value).toBe('2100000.00');
    const weights = Object.fromEntries(
      res.accounts.flatMap((a) => a.pockets).map((p) => [p.name, p.weight]),
    );
    expect(weights).toEqual({ Acciones: '0.5238', Bonos: '0.2857', FCI: '0.1905' });
    expect(res.base.byCurrency).toEqual([
      { currency: 'ARS', value: '1500000.00', weight: '0.7143' },
      { currency: 'USD', value: '600000.00', weight: '0.2857' },
    ]);
    expect(res.base.byAccount).toEqual([
      {
        accountId: santander.id,
        name: 'Santander',
        value: '1700000.00',
        weight: '0.8095',
        invested: '1600000.00',
        yield: '100000.00',
        yieldRate: '0.0625',
      },
      {
        accountId: mp.id,
        name: 'Mercado Pago',
        value: '400000.00',
        weight: '0.1905',
        invested: '400000.00',
        yield: '0.00',
        yieldRate: '0.0000',
      },
    ]);
    const bondsRow = res.accounts[0].pockets.find((p) => p.name === 'Bonos');
    expect(bondsRow?.baseValue).toBe('600000.00');
    expect(res.base.byInstrument.map((part) => [part.instrument, part.weight])).toEqual([
      ['STOCK', '0.5238'],
      ['BOND', '0.2857'],
      ['MUTUAL_FUND', '0.1905'],
    ]);
    expect(res.base.unvalued).toEqual([]);
  });

  it("one account's portfolio weighs only its own positions", async () => {
    const res: Investments = (
      await api().get('/api/v1/investments').query({ accountId: santander.id }).expect(200)
    ).body;
    expect(res.accounts.map((a) => a.name)).toEqual(['Santander']);
    expect(res.base.value).toBe('1700000.00');
    expect(res.accounts[0].pockets.map((p) => p.weight)).toEqual(['0.6471', '0.3529']);
  });

  it("the evolution uses each month end's balances and rates, and ends at today's value", async () => {
    const res = (await api().get('/api/v1/investments/history').query({ months: 3 }).expect(200))
      .body;
    expect(res).toEqual({
      currency: 'ARS',
      points: [
        // Nothing existed yet.
        { period: '2026-08', value: '0.00', invested: '0.00' },
        // No dollar rate stored up to 30/09: only the pesos count.
        { period: '2026-09', value: '1000000.00', invested: '1000000.00' },
        // 1.100.000 (valued on 31/10) + USD 500 × 1.100 + 400.000.
        { period: '2026-10', value: '2050000.00', invested: '1950000.00' },
        { period: '2026-11', value: '2100000.00', invested: '2000000.00' },
      ],
    });
    const santanderOnly = (
      await api()
        .get('/api/v1/investments/history')
        .query({ accountId: santander.id, months: 1 })
        .expect(200)
    ).body;
    expect(santanderOnly.points).toEqual([
      { period: '2026-10', value: '1650000.00', invested: '1550000.00' },
      { period: '2026-11', value: '1700000.00', invested: '1600000.00' },
    ]);
    // Twelve month ends and today by default.
    expect((await api().get('/api/v1/investments/history').expect(200)).body.points).toHaveLength(
      13,
    );
  });

  it("isolation: another user's account answers 404", async () => {
    const other = await registerUser(ctx.app);
    await as(ctx.app, other).get('/api/v1/investments').query({ accountId: mp.id }).expect(404);
    await as(ctx.app, other)
      .get('/api/v1/investments/history')
      .query({ accountId: mp.id })
      .expect(404);
    const theirs = (await as(ctx.app, other).get('/api/v1/investments').expect(200)).body;
    expect(theirs.accounts).toEqual([]);
  });
});
