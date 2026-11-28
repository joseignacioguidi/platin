import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Account, InstrumentResult, InvestmentPocket, Pocket } from '@platin/contracts';
import { parseLocalDate } from '@platin/domain';
import { as, registerUser, TestUser } from '../../test/auth-helpers';
import { addPocket, balanceOf, createAccount } from '../../test/fixtures';
import { createTestApp, resetDatabase, TestContext } from '../../test/test-app';
import { ClockService } from '../common/clock.service';
import { ArgentinaDatosProvider } from '../prices/argentinadatos.provider';
import { Data912Provider } from '../prices/data912.provider';
import { InvestmentsService } from './investments.service';

const fixture = (name: string) =>
  readFileSync(join(__dirname, '..', 'prices', 'fixtures', name), 'utf8');

/**
 * Phase 45: bonds and ONs with prices, coupons without units, the price in the search and a linked
 * creation that cannot disagree with its value (INV-13 to 16). The real providers run against a
 * fake fetch with the real panels of 2026-11-28.
 */
describe('bonds, ONs and consistent linked investments', () => {
  let ctx: TestContext;
  let user: TestUser;
  let bank: Account;
  let pesos: Pocket;
  let dollars: Pocket;
  let today = '2026-11-25';
  let spyPrice = '21420';

  const cedears = () =>
    `[{"symbol":"SPY","c":${spyPrice}},{"symbol":"SPYD","c":15.1},{"symbol":"KO","c":0}]`;
  const fund =
    '[{"fondo":"Super Ahorro $ - Clase A","fecha":"2026-11-24","vcp":20615.519,"ccp":1,"patrimonio":1}]';

  const api = () => as(ctx.app, user);
  const setToday = (day: string, now = `${day}T15:00:00Z`) => {
    today = day;
    vi.spyOn(ctx.app.get(ClockService), 'today').mockReturnValue(parseLocalDate(day));
    vi.spyOn(ctx.app.get(ClockService), 'now').mockReturnValue(new Date(now));
  };
  const search = async (type: string, q: string): Promise<InstrumentResult[]> =>
    (await api().get('/api/v1/instruments').query({ type, q }).expect(200)).body.items;
  const find = async (type: string, symbol: string) =>
    (await search(type, symbol)).find((i) => i.symbol === symbol) as InstrumentResult;
  const createLinked = (
    instrument: string,
    holding: Record<string, string>,
    extra: Record<string, unknown> = {},
  ) =>
    api()
      .post(`/api/v1/accounts/${bank.id}/pockets`)
      .send({
        name: `Inversión ${holding['instrumentId'].slice(0, 6)}`,
        kind: 'INVESTMENT',
        currency: 'ARS',
        instrument,
        holding,
        ...extra,
      });
  const pocketOf = async (id: string): Promise<InvestmentPocket> =>
    (await api().get(`/api/v1/pockets/${id}/investment`).expect(200)).body;

  beforeAll(async () => {
    const day = () => parseLocalDate(today);
    ctx = await createTestApp(
      {},
      {
        priceProviders: [
          new Data912Provider('https://d912.test', day),
          new ArgentinaDatosProvider('https://ad.test', day),
        ],
      },
    );
    const realFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (!url.hostname.endsWith('.test')) return realFetch(input, init);
      const path = url.pathname;
      if (path === '/live/arg_cedears') return new Response(cedears());
      if (path === '/live/arg_stocks') return new Response('[]');
      if (path === '/live/arg_bonds') return new Response(fixture('data912-bonds.json'));
      if (path === '/live/arg_corp') return new Response(fixture('data912-corp.json'));
      if (path.endsWith('/mercadoDinero/ultimo')) return new Response(fund);
      if (path.startsWith('/v1/')) return new Response('[]');
      return new Response('{"Error":"Nahh no tengo ese ticker loko"}');
    });
  });

  beforeEach(async () => {
    spyPrice = '21420';
    setToday('2026-11-25');
    await resetDatabase(ctx.prisma);
    user = await registerUser(ctx.app);
    bank = await createAccount(ctx.app, user, {
      name: 'Santander',
      kind: 'BANK',
      initialBalance: '5000000',
    });
    pesos = bank.pockets[0];
    dollars = await addPocket(ctx.app, user, bank.id, {
      kind: 'AVAILABLE',
      currency: 'USD',
      instrument: null,
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await ctx.app.close();
  });

  it('"GD46" lists it in pesos, MEP and cable, each with its price and date; "PN35" as an ON', async () => {
    const found = await search('BOND', 'GD46');
    expect(found.map((i) => [i.symbol, i.currency, i.price, i.priceDate])).toEqual([
      ['GD46', 'ARS', '99000.000000', '2026-11-25'],
      ['GD46C', 'USD', '56.100000', '2026-11-25'],
      ['GD46D', 'USD', '59.720000', '2026-11-25'],
    ]);
    expect(found[2].name).toBe('GD46 · Bono en dólares MEP');
    const on = await search('CORPORATE_BOND', 'PN35');
    expect(on.map((i) => [i.symbol, i.currency, i.name])).toEqual([
      ['PN35D', 'USD', 'PN35D · ON en dólares MEP'],
      ['PN35O', 'ARS', 'PN35O · ON en pesos'],
    ]);
  });

  it('the FCI search shows the unit value of "Super Ahorro $ - Clase A" with its date', async () => {
    const [classA] = await search('MUTUAL_FUND', 'super ahorro');
    expect(classA).toMatchObject({
      name: 'Super Ahorro $ - Clase A',
      price: '20615.519000',
      priceDate: '2026-11-24',
    });
  });

  it('1.000 VN of AL30D at USD 49,61 are worth USD 496,10; a USD 10 coupon keeps the 1.000 VN', async () => {
    const al30d = await find('BOND', 'AL30D');
    const created = await api()
      .post(`/api/v1/accounts/${bank.id}/pockets`)
      .send({
        name: 'AL30',
        kind: 'INVESTMENT',
        currency: 'USD',
        instrument: 'BOND',
        holding: { instrumentId: al30d.id, units: '1000' },
      })
      .expect(201);
    expect(created.body.balance).toBe('496.10');
    const bond = await pocketOf(created.body.id);
    expect(bond.pricing).toMatchObject({
      mode: 'MARKET',
      units: '1000.00000000',
      price: '49.610000',
      marketValue: '496.10',
      liveYield: '0.00',
    });

    const payout = await api()
      .post('/api/v1/transfers')
      .send({
        fromPocketId: bond.id,
        toPocketId: dollars.id,
        amountOut: '10',
        date: '2026-11-25',
        payout: true,
      })
      .expect(201);
    expect(payout.body).toMatchObject({ payout: true, units: null, amountOut: '10.00' });
    expect((await pocketOf(bond.id)).pricing.units).toBe('1000.00000000');
    expect(await balanceOf(ctx.app, user, dollars.id)).toBe('10.00');
    const movements = (await api().get(`/api/v1/movements?pocketId=${bond.id}`).expect(200)).body;
    expect(movements.items[0]).toMatchObject({ kind: 'TRANSFER', intent: 'REDEEM', payout: true });

    // A coupon never carries units.
    const withUnits = await api()
      .post('/api/v1/transfers')
      .send({
        fromPocketId: bond.id,
        toPocketId: dollars.id,
        amountOut: '10',
        date: '2026-11-25',
        payout: true,
        units: '1',
      })
      .expect(400);
    expect(withUnits.body.code).toBe('VALIDATION_FAILED');
  });

  it('a coupon from a CEDEAR, or into an investment, is PAYOUT_NOT_ALLOWED', async () => {
    const spy = await find('CEDEAR', 'SPY');
    const cedear = (await createLinked('CEDEAR', { instrumentId: spy.id, units: '1' }).expect(201))
      .body as Pocket;
    const res = await api()
      .post('/api/v1/transfers')
      .send({
        fromPocketId: cedear.id,
        toPocketId: pesos.id,
        amountOut: '100',
        date: '2026-11-25',
        payout: true,
      })
      .expect(422);
    expect(res.body.code).toBe('PAYOUT_NOT_ALLOWED');
    const gd46 = await find('BOND', 'GD46');
    const bond = (await createLinked('BOND', { instrumentId: gd46.id, units: '100' }).expect(201))
      .body as Pocket;
    const into = await api()
      .post('/api/v1/transfers')
      .send({
        fromPocketId: pesos.id,
        toPocketId: bond.id,
        amountOut: '100',
        date: '2026-11-25',
        payout: true,
      })
      .expect(422);
    expect(into.body.code).toBe('PAYOUT_NOT_ALLOWED');
  });

  it('60 SPY paid 1.625.000 are worth 1.285.200 from day one: −339.800 (−20,9 %); without the cost, 0 %', async () => {
    const spy = await find('CEDEAR', 'SPY');
    expect(spy).toMatchObject({ price: '21420.000000', priceDate: '2026-11-25' });
    const paid = await createLinked('CEDEAR', {
      instrumentId: spy.id,
      units: '60',
      cost: '1625000',
    }).expect(201);
    expect(paid.body).toMatchObject({ initialBalance: '1625000.00', balance: '1285200.00' });
    const investment = await pocketOf(paid.body.id);
    expect(investment.summary).toMatchObject({ invested: '1625000.00', value: '1285200.00' });
    expect(investment.pricing).toMatchObject({
      marketValue: '1285200.00',
      liveYield: '-339800.00',
      liveYieldRate: '-0.2091',
    });
    expect(investment.lastValuation).toMatchObject({
      date: '2026-11-25',
      source: 'AUTO',
      yield: '-339800.00',
    });

    const free = await createLinked(
      'CEDEAR',
      { instrumentId: spy.id, units: '60' },
      { name: 'SPY 2' },
    ).expect(201);
    expect(free.body).toMatchObject({ initialBalance: '1285200.00', balance: '1285200.00' });
    expect((await pocketOf(free.body.id)).pricing).toMatchObject({
      liveYield: '0.00',
      liveYieldRate: '0.0000',
    });
    expect((await pocketOf(free.body.id)).lastValuation).toBeNull();
  });

  it('a linked creation does not take a balance, and without a price it needs what was paid', async () => {
    const spy = await find('CEDEAR', 'SPY');
    const typed = await createLinked(
      'CEDEAR',
      { instrumentId: spy.id, units: '60' },
      { initialBalance: '50000' },
    ).expect(422);
    expect(typed.body.code).toBe('INITIAL_BALANCE_WITH_HOLDING');
    // KO came with a zero price: it has none yet.
    const ko = await find('CEDEAR', 'KO');
    expect(ko).toMatchObject({ price: null, priceDate: null });
    const noCost = await createLinked('CEDEAR', { instrumentId: ko.id, units: '5' }).expect(422);
    expect(noCost.body.code).toBe('COST_REQUIRED');
    const withCost = await createLinked('CEDEAR', {
      instrumentId: ko.id,
      units: '5',
      cost: '80000',
    }).expect(201);
    expect(withCost.body.balance).toBe('80000.00');
    // In another currency or type, as when linking.
    const spyd = await find('CEDEAR', 'SPYD');
    expect(
      (await createLinked('CEDEAR', { instrumentId: spyd.id, units: '1' }).expect(422)).body.code,
    ).toBe('INSTRUMENT_CURRENCY_MISMATCH');
    expect(
      (await createLinked('BOND', { instrumentId: spy.id, units: '1' }).expect(422)).body.code,
    ).toBe('INSTRUMENT_TYPE_MISMATCH');
  });

  it('linking one that went by hand values it at market today; automatic ones take no manual value', async () => {
    const manual = await addPocket(ctx.app, user, bank.id, {
      name: 'GD46',
      kind: 'INVESTMENT',
      instrument: 'BOND',
      initialBalance: '50000',
    });
    const gd46 = await find('BOND', 'GD46');
    await api()
      .put(`/api/v1/pockets/${manual.id}/holding`)
      .send({ instrumentId: gd46.id, initialUnits: '1000' })
      .expect(200);
    // 1.000 VN × 99.000 ÷ 100.
    expect(await balanceOf(ctx.app, user, manual.id)).toBe('990000.00');
    const linked = await pocketOf(manual.id);
    expect(linked.summary.invested).toBe('50000.00');
    expect(linked.lastValuation).toMatchObject({ date: '2026-11-25', source: 'AUTO' });

    const res = await api()
      .post('/api/v1/investments/valuations')
      .send({ items: [{ pocketId: manual.id, date: '2026-11-25', value: '1' }] })
      .expect(409);
    expect(res.body.code).toBe('VALUATION_AUTOMATIC');
    const deposit = await addPocket(ctx.app, user, bank.id, {
      name: 'Plazo fijo',
      kind: 'INVESTMENT',
      instrument: 'TERM_DEPOSIT',
    });
    await api()
      .put(`/api/v1/pockets/${deposit.id}/term-deposit`)
      .send({ principal: '1000000', tna: '0.30', startDate: '2026-11-01', endDate: '2026-12-01' })
      .expect(200);
    const termDeposit = await api()
      .post('/api/v1/investments/valuations')
      .send({ items: [{ pocketId: deposit.id, date: '2026-11-25', value: '1' }] })
      .expect(409);
    expect(termDeposit.body.code).toBe('VALUATION_AUTOMATIC');
  });

  it('the reconciliation lists the linked ones whose balance is not their value; dry run writes nothing', async () => {
    const spy = await find('CEDEAR', 'SPY');
    const created = (
      await createLinked('CEDEAR', { instrumentId: spy.id, units: '60' }).expect(201)
    ).body as Pocket;
    // The next day SPY is at 22.000: the balance (1.285.200) is behind the value (1.320.000).
    spyPrice = '22000';
    setToday('2026-11-26');
    const service = ctx.app.get(InvestmentsService);
    const dry = await service.reconcileLinked(true);
    expect(dry).toEqual([
      expect.objectContaining({
        pocketId: created.id,
        symbol: 'SPY',
        balance: '1285200.00',
        value: '1320000.00',
        difference: '34800.00',
        action: 'VALUE',
      }),
    ]);
    expect(await balanceOf(ctx.app, user, created.id)).toBe('1285200.00');
    await service.reconcileLinked(false);
    expect(await balanceOf(ctx.app, user, created.id)).toBe('1320000.00');
    expect((await service.reconcileLinked(true))[0].action).toBe('OK');
  });

  it('isolation: another user cannot create in my account, link to my investment or collect my coupon', async () => {
    const gd46 = await find('BOND', 'GD46');
    const bond = (await createLinked('BOND', { instrumentId: gd46.id, units: '100' }).expect(201))
      .body as Pocket;
    const other = await registerUser(ctx.app);
    const them = () => as(ctx.app, other);
    await them()
      .post(`/api/v1/accounts/${bank.id}/pockets`)
      .send({
        name: 'Mío',
        kind: 'INVESTMENT',
        currency: 'ARS',
        instrument: 'BOND',
        holding: { instrumentId: gd46.id, units: '1' },
      })
      .expect(404);
    const theirs = await createAccount(ctx.app, other, { name: 'Otro', kind: 'BANK' });
    await them()
      .post('/api/v1/transfers')
      .send({
        fromPocketId: bond.id,
        toPocketId: theirs.pockets[0].id,
        amountOut: '10',
        date: '2026-11-25',
        payout: true,
      })
      .expect(404);
    expect(await balanceOf(ctx.app, user, bond.id)).toBe('99000.00');
  });
});
