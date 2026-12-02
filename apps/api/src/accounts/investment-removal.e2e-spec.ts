import type { AccountsResponse, Pocket } from '@platin/contracts';
import { as, registerUser, TestUser } from '../../test/auth-helpers';
import { addPocket, balanceOf, createPocket } from '../../test/fixtures';
import { createTestApp, resetDatabase, TestContext } from '../../test/test-app';

/** Issue #26: an investment is archived with a balance, and deleted with everything it has. */
describe('archiving and deleting an investment', () => {
  let ctx: TestContext;
  let user: TestUser;
  let santander: Pocket;
  let fund: Pocket;
  const api = () => as(ctx.app, user);
  const accounts = async (): Promise<AccountsResponse> =>
    (await api().get('/api/v1/accounts').expect(200)).body;

  beforeAll(async () => {
    ctx = await createTestApp({ CLOCK_TODAY: '2026-12-02' });
  });

  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    user = await registerUser(ctx.app);
    santander = await createPocket(ctx.app, user, { name: 'Santander', initialBalance: '1000000' });
    fund = await addPocket(ctx.app, user, santander.accountId, {
      name: 'Supergestión MIX VI',
      kind: 'INVESTMENT',
      instrument: 'MUTUAL_FUND',
    });
    await api()
      .post('/api/v1/transfers')
      .send({
        fromPocketId: santander.id,
        toPocketId: fund.id,
        amountOut: '400000',
        date: '2026-11-02',
      })
      .expect(201);
    await api()
      .post('/api/v1/investments/valuations')
      .send({ items: [{ pocketId: fund.id, date: '2026-12-01', value: '420000' }] })
      .expect(201);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('an investment is archived with its balance and leaves the totals; other reserves still need zero', async () => {
    expect((await accounts()).totals).toEqual([{ currency: 'ARS', amount: '1020000.00' }]);
    const archived = await api()
      .patch(`/api/v1/pockets/${fund.id}`)
      .send({ archived: true })
      .expect(200);
    expect(archived.body).toMatchObject({ archived: true, balance: '420000.00' });
    // Out of the totals and of the account, as any archived pocket.
    const after = await accounts();
    expect(after.totals).toEqual([{ currency: 'ARS', amount: '600000.00' }]);
    expect(after.items[0].totals).toEqual([{ currency: 'ARS', amount: '600000.00' }]);
    // It does not block archiving its account once the account balance is at zero.
    await api()
      .post(`/api/v1/pockets/${santander.id}/adjust`)
      .send({ balance: '0', date: '2026-12-02' })
      .expect(200);
    await api()
      .patch(`/api/v1/accounts/${santander.accountId}`)
      .send({ archived: true })
      .expect(200);

    const trip = await addPocket(ctx.app, user, (await createPocket(ctx.app, user)).accountId, {
      name: 'Viaje',
      kind: 'SAVINGS',
      initialBalance: '5000',
    });
    const refused = await api()
      .patch(`/api/v1/pockets/${trip.id}`)
      .send({ archived: true })
      .expect(422);
    expect(refused.body.code).toBe('POCKET_NOT_EMPTY');
  });

  it('deleting it takes its movements, valuations and transfers: the money goes back', async () => {
    await api().delete(`/api/v1/pockets/${fund.id}`).expect(204);
    await api().get(`/api/v1/pockets/${fund.id}`).expect(404);
    // The 400.000 invested come back to the account balance: the transfer is gone whole.
    expect(await balanceOf(ctx.app, user, santander.id)).toBe('1000000.00');
    expect(await ctx.prisma.transfer.count()).toBe(0);
    expect(await ctx.prisma.transaction.count({ where: { pocketId: fund.id } })).toBe(0);
    expect(await ctx.prisma.pocketValuation.count()).toBe(0);
    expect((await accounts()).totals).toEqual([{ currency: 'ARS', amount: '1000000.00' }]);
  });

  it('an archived investment can be deleted too', async () => {
    await api().patch(`/api/v1/pockets/${fund.id}`).send({ archived: true }).expect(200);
    await api().delete(`/api/v1/pockets/${fund.id}`).expect(204);
    expect(await balanceOf(ctx.app, user, santander.id)).toBe('1000000.00');
  });

  it('only an investment is deleted: the account balance or a reserve is archived', async () => {
    const res = await api().delete(`/api/v1/pockets/${santander.id}`).expect(422);
    expect(res.body.code).toBe('POCKET_NOT_DELETABLE');
    expect(await balanceOf(ctx.app, user, santander.id)).toBe('600000.00');
  });

  it('isolation: another user cannot archive or delete my investment', async () => {
    const other = await registerUser(ctx.app);
    await as(ctx.app, other).delete(`/api/v1/pockets/${fund.id}`).expect(404);
    await as(ctx.app, other)
      .patch(`/api/v1/pockets/${fund.id}`)
      .send({ archived: true })
      .expect(404);
    expect(await balanceOf(ctx.app, user, fund.id)).toBe('420000.00');
  });
});
