import type { Account, AgentMessage, AgentProposal, Card, Category } from '@platin/contracts';
import { AGENT_CONSENT_VERSION } from '@platin/contracts';
import request from 'supertest';
import { as, registerUser, TestUser } from '../../test/auth-helpers';
import { ScriptedLlmClient, type ScriptedTurn, sseEvents } from '../../test/fake-llm';
import { createAccount } from '../../test/fixtures';
import { createTestApp, resetDatabase, TestContext } from '../../test/test-app';

const TODAY = '2026-12-01';

function sse(req: request.Test): Promise<request.Response> {
  return req.buffer(true).parse((res, callback) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => (data += chunk));
    res.on('end', () => callback(null, data));
  });
}

describe('agent: actions with a proposal (AGT-04 to 06)', () => {
  let ctx: TestContext;
  let llm: ScriptedLlmClient;
  let user: TestUser;
  let other: TestUser;
  let account: Account;
  let visa: Card;
  let categories: Category[];

  const api = (who: TestUser = user) => as(ctx.app, who);
  const categoryId = (name: string) => (categories.find((c) => c.name === name) as Category).id;
  /** The ids the model "knows" come from a read tool: every script starts with one. */
  const lookUp: ScriptedTurn = {
    tools: [
      { name: 'listar_cuentas', args: {} },
      { name: 'listar_tarjetas', args: {} },
      { name: 'listar_categorias', args: {} },
    ],
  };

  async function ask(text: string, ...turns: ScriptedTurn[]): Promise<AgentMessage> {
    llm.script(...turns);
    const res = await sse(
      api().post('/api/v1/agent/conversations/new/messages').send({ text }),
    );
    const events = sseEvents(res.body);
    const last = events.at(-1);
    if (last?.type !== 'message') throw new Error(`No answer: ${res.body}`);
    return last.message as AgentMessage;
  }

  const confirm = (proposal: AgentProposal, itemIds = proposal.items.map((i) => i.id), who = user) =>
    api(who).post(`/api/v1/agent/proposals/${proposal.id}/confirm`).send({ itemIds });

  async function movements() {
    return (await api().get('/api/v1/movements').expect(200)).body.items as {
      kind: string;
      description: string;
      channel?: string;
    }[];
  }

  beforeAll(async () => {
    llm = new ScriptedLlmClient();
    ctx = await createTestApp(
      { CLOCK_TODAY: TODAY, AGENT_CHAT_MODEL: 'chat-test', AGENT_FILES_MODEL: 'files-test' },
      { llmClient: llm },
    );
  });

  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    llm.reset();
    user = await registerUser(ctx.app);
    other = await registerUser(ctx.app);
    for (const who of [user, other]) {
      await api(who)
        .post('/api/v1/agent/activation')
        .send({ consentVersion: AGENT_CONSENT_VERSION })
        .expect(200);
    }
    account = await createAccount(ctx.app, user, { name: 'Efectivo', initialBalance: '100000' });
    visa = (
      await api().post('/api/v1/cards').send({ name: 'Visa', closingDay: 20, dueDay: 5 }).expect(201)
    ).body;
    categories = (await api().get('/api/v1/categories').expect(200)).body;
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('"cargame una compra en el súper de 15000": a proposal, confirmed, with channel AGENT', async () => {
    const message = await ask(
      'cargame una compra en el súper de 15000',
      lookUp,
      {
        tools: [
          {
            name: 'crear_movimiento',
            args: {
              type: 'EXPENSE',
              amount: '15000',
              description: 'súper',
              categoryId: categoryId('Supermercado'),
            },
          },
        ],
      },
      { text: 'Te preparé el gasto: revisalo y confirmá.' },
    );
    const proposal = message.proposal as AgentProposal;
    expect(proposal.status).toBe('OPEN');
    expect(proposal.items).toHaveLength(1);
    expect(proposal.items[0]).toMatchObject({
      tool: 'crear_movimiento',
      checked: true,
      status: 'PENDING',
      view: {
        title: 'Gasto',
        amount: { amount: '15000', currency: 'ARS' },
        details: ['Supermercado', 'Efectivo', 'hoy', 'súper'],
        missingCategory: false,
      },
    });
    // Nothing exists until it is confirmed.
    expect(await ctx.prisma.transaction.count({ where: { userId: user.id } })).toBe(0);

    const confirmed = (await confirm(proposal).expect(200)).body as AgentProposal;
    expect(confirmed.status).toBe('CONFIRMED');
    expect(confirmed.items[0].status).toBe('DONE');
    const row = await ctx.prisma.transaction.findFirstOrThrow({ where: { userId: user.id } });
    expect(row).toMatchObject({ channel: 'AGENT', type: 'EXPENSE', description: 'súper' });
    expect(row.amount.toFixed(2)).toBe('15000.00');

    // A second "Confirmar" never creates another one.
    const again = await confirm(proposal).expect(409);
    expect(again.body.code).toBe('PROPOSAL_NOT_OPEN');
  });

  it('"café 3500 y nafta 12000 con la visa": two items; only the checked one is created (AGT-05)', async () => {
    const message = await ask(
      'pagué 3500 de café y 12000 de nafta con la visa',
      lookUp,
      {
        tools: [
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '3500', description: 'café', categoryId: categoryId('Salidas') } },
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '12000', description: 'nafta', cardId: visa.id, categoryId: categoryId('Nafta') } },
        ],
      },
      { text: 'Listo, dos ítems.' },
    );
    const proposal = message.proposal as AgentProposal;
    expect(proposal.items.map((i) => i.view.title)).toEqual(['Gasto', 'Consumo con tarjeta']);
    expect(proposal.items[1].view.details).toEqual(['Nafta', 'Visa', 'hoy', 'nafta']);

    await confirm(proposal, [proposal.items[1].id]).expect(200);
    expect(await ctx.prisma.transaction.count({ where: { userId: user.id } })).toBe(0);
    const charge = await ctx.prisma.cardCharge.findFirstOrThrow({ where: { userId: user.id } });
    expect(charge).toMatchObject({ channel: 'AGENT', description: 'nafta', cardId: visa.id });
  });

  it('merchant rules win over the model; without either, "Elegí una categoría" (AGT-06)', async () => {
    const message = await ask(
      'coto 4500 y kiosco 800',
      lookUp,
      {
        tools: [
          // The model suggests Salidas, but "coto" is a global rule for Supermercado.
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '4500', description: 'coto', categoryId: categoryId('Salidas') } },
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '800', description: 'kiosco xyz' } },
        ],
      },
      { text: 'Falta una categoría.' },
    );
    const proposal = message.proposal as AgentProposal;
    expect(proposal.items[0].view.details[0]).toBe('Supermercado');
    expect(proposal.items[1]).toMatchObject({ checked: false, view: { missingCategory: true } });

    // Confirming it without a category fails and nothing is created.
    const failed = (await confirm(proposal).expect(200)).body as AgentProposal;
    expect(failed.status).toBe('OPEN');
    expect(failed.items[1].error).toBe('CATEGORY_REQUIRED');
    expect(await ctx.prisma.transaction.count({ where: { userId: user.id } })).toBe(0);

    const fixed = (
      await api()
        .patch(`/api/v1/agent/proposals/${proposal.id}/items/${proposal.items[1].id}`)
        .send({ categoryId: categoryId('Salidas') })
        .expect(200)
    ).body as AgentProposal;
    expect(fixed.items[1]).toMatchObject({ checked: true, error: null, view: { missingCategory: false } });
    await confirm(fixed).expect(200);
    expect(await ctx.prisma.transaction.count({ where: { userId: user.id, channel: 'AGENT' } })).toBe(2);
  });

  it('if one item fails when confirming, nothing is created and that item says why', async () => {
    const message = await ask(
      'café 3500 y nafta 12000 con la visa',
      lookUp,
      {
        tools: [
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '3500', description: 'café', categoryId: categoryId('Salidas') } },
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '12000', description: 'nafta', cardId: visa.id, categoryId: categoryId('Nafta') } },
        ],
      },
      { text: 'Listo.' },
    );
    const proposal = message.proposal as AgentProposal;
    // The card is archived between the proposal and the confirmation.
    await api().patch(`/api/v1/cards/${visa.id}`).send({ archived: true }).expect(200);
    const result = (await confirm(proposal).expect(200)).body as AgentProposal;
    expect(result.status).toBe('OPEN');
    expect(result.items[0].error).toBeNull();
    expect(result.items[1].error).toBe('CARD_ARCHIVED');
    // The first item was written and rolled back: all or nothing.
    expect(await ctx.prisma.transaction.count({ where: { userId: user.id } })).toBe(0);
    expect(await ctx.prisma.cardCharge.count({ where: { userId: user.id } })).toBe(0);
  });

  it('an id that no read tool returned is UNKNOWN_REFERENCE', async () => {
    const mine = await createAccount(ctx.app, other, { name: 'Ajena' });
    const message = await ask(
      'cargá 100 en esa cuenta',
      { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '100', accountId: mine.id } }] },
      { text: 'No la encuentro.' },
    );
    expect(message.proposal).toBeNull();
    const result = llm.chats[1].messages.find((m) => m.role === 'tool');
    expect(result?.content).toContain('UNKNOWN_REFERENCE');
  });

  it('another user\'s account is 404 even if the model knows its id (isolation)', async () => {
    const mine = await createAccount(ctx.app, other, { name: 'Ajena' });
    // Pretend the conversation saw it.
    llm.script(
      { tools: [{ name: 'listar_cuentas', args: {} }] },
      { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '100', accountId: mine.id } }] },
      { text: 'No.' },
    );
    const first = sseEvents(
      (await sse(api().post('/api/v1/agent/conversations/new/messages').send({ text: 'x' }))).body,
    );
    expect(first.at(-1)?.type).toBe('message');
    const conversationId = first[0].id as string;
    await ctx.prisma.agentConversation.update({
      where: { id: conversationId },
      data: { knownIds: { push: mine.id } },
    });
    llm.script(
      { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '100', accountId: mine.id } }] },
      { text: 'No.' },
    );
    await sse(api().post(`/api/v1/agent/conversations/${conversationId}/messages`).send({ text: 'y' }));
    const result = llm.chats.at(-1)?.messages.filter((m) => m.role === 'tool').at(-1);
    expect(result?.content).toContain('NOT_FOUND');
  });

  it('another user cannot confirm, change, cancel or undo the proposal', async () => {
    const message = await ask(
      'súper 15000',
      lookUp,
      { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '15000', categoryId: categoryId('Supermercado') } }] },
      { text: 'Listo.' },
    );
    const proposal = message.proposal as AgentProposal;
    await confirm(proposal, undefined, other).expect(404);
    await api(other)
      .patch(`/api/v1/agent/proposals/${proposal.id}/items/${proposal.items[0].id}`)
      .send({ checked: false })
      .expect(404);
    await api(other).post(`/api/v1/agent/proposals/${proposal.id}/cancel`).expect(404);
    await api(other).post(`/api/v1/agent/proposals/${proposal.id}/undo`).expect(404);
  });

  it('an expired proposal cannot be confirmed; a new one replaces the open one', async () => {
    const first = (
      await ask(
        'súper 15000',
        lookUp,
        { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '15000', categoryId: categoryId('Supermercado') } }] },
        { text: 'Listo.' },
      )
    ).proposal as AgentProposal;
    await ctx.prisma.agentProposal.update({
      where: { id: first.id },
      data: { expiresAt: new Date('2020-01-01T00:00:00Z') },
    });
    const res = await confirm(first).expect(410);
    expect(res.body.code).toBe('PROPOSAL_EXPIRED');

    // In the same conversation, "no, con la visa" replaces the open proposal.
    llm.script(
      lookUp,
      { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '15000', categoryId: categoryId('Supermercado') } }] },
      { text: 'Uno.' },
    );
    const events = sseEvents(
      (await sse(api().post('/api/v1/agent/conversations/new/messages').send({ text: 'súper' }))).body,
    );
    const conversationId = events[0].id as string;
    const one = (events.at(-1)?.message as AgentMessage).proposal as AgentProposal;
    llm.script(
      { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '15000', cardId: visa.id, categoryId: categoryId('Supermercado') } }] },
      { text: 'Cambiado.' },
    );
    const second = sseEvents(
      (
        await sse(
          api().post(`/api/v1/agent/conversations/${conversationId}/messages`).send({ text: 'no, con la visa' }),
        )
      ).body,
    );
    const two = (second.at(-1)?.message as AgentMessage).proposal as AgentProposal;
    expect(two.items[0].view.title).toBe('Consumo con tarjeta');
    const replaced = await confirm(one).expect(409);
    expect(replaced.body.code).toBe('PROPOSAL_NOT_OPEN');
    // The conversation shows each answer with its proposal.
    const conversation = (await api().get(`/api/v1/agent/conversations/${conversationId}`).expect(200)).body;
    const shown = conversation.messages.filter((m: AgentMessage) => m.proposal);
    expect(shown.map((m: AgentMessage) => m.proposal?.status)).toEqual(['CANCELLED', 'OPEN']);
  });

  it('"Deshacer" deletes what it created within 5 minutes', async () => {
    const message = await ask(
      'café 3500 y nafta 12000 con la visa',
      lookUp,
      {
        tools: [
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '3500', categoryId: categoryId('Salidas') } },
          { name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '12000', cardId: visa.id, categoryId: categoryId('Nafta') } },
        ],
      },
      { text: 'Listo.' },
    );
    const proposal = message.proposal as AgentProposal;
    const confirmed = (await confirm(proposal).expect(200)).body as AgentProposal;
    expect(confirmed.undoUntil).not.toBeNull();
    expect((await movements()).length).toBe(2);

    const undone = (await api().post(`/api/v1/agent/proposals/${proposal.id}/undo`).expect(200))
      .body as AgentProposal;
    expect(undone.status).toBe('UNDONE');
    expect(await ctx.prisma.transaction.count({ where: { userId: user.id } })).toBe(0);
    expect(await ctx.prisma.cardCharge.count({ where: { userId: user.id } })).toBe(0);
    await api().post(`/api/v1/agent/proposals/${proposal.id}/undo`).expect(409);
  });

  it('after 5 minutes, or after editing something, there is no "Deshacer"', async () => {
    const created = (
      await ask(
        'súper 15000',
        lookUp,
        { tools: [{ name: 'crear_movimiento', args: { type: 'EXPENSE', amount: '15000', categoryId: categoryId('Supermercado') } }] },
        { text: 'Listo.' },
      )
    ).proposal as AgentProposal;
    await confirm(created).expect(200);
    await ctx.prisma.agentProposal.update({
      where: { id: created.id },
      data: { confirmedAt: new Date(Date.now() - 6 * 60 * 1000) },
    });
    const late = await api().post(`/api/v1/agent/proposals/${created.id}/undo`).expect(409);
    expect(late.body.code).toBe('PROPOSAL_NOT_UNDOABLE');

    const goal = (
      await ask(
        'una meta para el auto',
        { tools: [{ name: 'gestionar_meta', args: { input: { action: 'create', data: { name: 'Auto', targetAmount: '10000', currency: 'USD', targetPeriod: '2027-12', pocketIds: [] } } } }] },
        { text: 'Listo.' },
      )
    ).proposal as AgentProposal;
    expect(goal.items[0].view.title).toBe('Nueva meta: Auto');
    const done = (await confirm(goal).expect(200)).body as AgentProposal;
    expect(done.undoUntil).not.toBeNull();
    expect(await ctx.prisma.goal.count({ where: { userId: user.id } })).toBe(1);

    const rename = (
      await ask(
        'llamala Autito',
        { tools: [{ name: 'ver_metas', args: {} }] },
        { tools: [{ name: 'gestionar_meta', args: { action: 'update', goalId: (await ctx.prisma.goal.findFirstOrThrow({ where: { userId: user.id } })).id, data: { name: 'Autito' } } }] },
        { text: 'Listo.' },
      )
    ).proposal as AgentProposal;
    const renamed = (await confirm(rename).expect(200)).body as AgentProposal;
    expect(renamed.undoUntil).toBeNull();
  });

  it('a transfer between the balance and a reserve', async () => {
    const reserve = (
      await api()
        .post(`/api/v1/accounts/${account.id}/pockets`)
        .send({ name: 'Vacaciones', kind: 'SAVINGS', currency: 'ARS', initialBalance: '0' })
        .expect(201)
    ).body;
    const balance = account.pockets.find((p) => p.kind === 'AVAILABLE');
    const message = await ask(
      'pasá 20000 a vacaciones',
      lookUp,
      { tools: [{ name: 'crear_transferencia', args: { fromPocketId: balance?.id, toPocketId: reserve.id, amountOut: '20000', date: TODAY } }] },
      { text: 'Listo.' },
    );
    const proposal = message.proposal as AgentProposal;
    expect(proposal.items[0].view).toMatchObject({
      title: 'Transferencia',
      details: ['Efectivo → Efectivo › Vacaciones', TODAY],
    });
    await confirm(proposal).expect(200);
    expect(await ctx.prisma.transfer.count({ where: { userId: user.id } })).toBe(1);
  });
});
