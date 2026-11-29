import type { AgentConversation, AgentStatus, Category } from '@platin/contracts';
import { AGENT_CONSENT_VERSION } from '@platin/contracts';
import request from 'supertest';
import { as, registerUser, TestUser } from '../../test/auth-helpers';
import { ScriptedLlmClient, sseEvents } from '../../test/fake-llm';
import { createAccount } from '../../test/fixtures';
import { createTestApp, resetDatabase, TestContext, UNLIMITED } from '../../test/test-app';

const TODAY = '2026-12-01';

/** Reads a server-sent events response as text. */
function sse(req: request.Test): Promise<request.Response> {
  return req.buffer(true).parse((res, callback) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => (data += chunk));
    res.on('end', () => callback(null, data));
  });
}

describe('agent: base and queries (AGT-01 to 03, 07 to 09)', () => {
  let ctx: TestContext;
  let llm: ScriptedLlmClient;
  let user: TestUser;
  let other: TestUser;

  const api = (who: TestUser = user) => as(ctx.app, who);
  const activate = (who: TestUser = user) =>
    api(who).post('/api/v1/agent/activation').send({ consentVersion: AGENT_CONSENT_VERSION });
  const send = (text: string, conversation = 'new', who: TestUser = user) =>
    sse(api(who).post(`/api/v1/agent/conversations/${conversation}/messages`).send({ text }));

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
    user = await registerUser(ctx.app, { name: 'Jose' });
    other = await registerUser(ctx.app);
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  async function setDefaultPlan(limits: Partial<Record<keyof typeof UNLIMITED, number | boolean | null>>) {
    await ctx.prisma.plan.updateMany({
      where: { isDefault: true },
      data: { limits: { ...UNLIMITED, ...limits } },
    });
  }

  describe('status and activation (AGT-07)', () => {
    it('starts off; accepting the consent turns it on', async () => {
      const before = (await api().get('/api/v1/agent/status').expect(200)).body as AgentStatus;
      expect(before).toMatchObject({
        available: true,
        inPlan: true,
        enabled: false,
        consentVersion: AGENT_CONSENT_VERSION,
        provider: 'Proveedor de prueba',
        usage: { messagesToday: 0, maxMessagesPerDay: null },
      });
      const after = (await activate().expect(200)).body as AgentStatus;
      expect(after.enabled).toBe(true);
      expect(after.enabledAt).not.toBeNull();
    });

    it('without the consent, AGENT_NOT_ENABLED; an old consent version is rejected', async () => {
      const res = await send('hola');
      expect(res.status).toBe(403);
      expect(JSON.parse(res.body).code).toBe('AGENT_NOT_ENABLED');
      await api()
        .post('/api/v1/agent/activation')
        .send({ consentVersion: '2020-01-01' })
        .expect(400);
    });

    it('a plan without the agent: FEATURE_NOT_IN_PLAN, also to activate', async () => {
      await setDefaultPlan({ agent: false });
      const status = (await api().get('/api/v1/agent/status').expect(200)).body as AgentStatus;
      expect(status.inPlan).toBe(false);
      const res = await activate().expect(403);
      expect(res.body.code).toBe('FEATURE_NOT_IN_PLAN');
    });

    it('turning it off deletes the conversations', async () => {
      await activate().expect(200);
      llm.script({ text: 'Hola, ¿en qué te ayudo?' });
      await send('hola');
      expect(await ctx.prisma.agentConversation.count({ where: { userId: user.id } })).toBe(1);
      const off = (await api().delete('/api/v1/agent/activation').expect(200)).body as AgentStatus;
      expect(off.enabled).toBe(false);
      expect(await ctx.prisma.agentConversation.count({ where: { userId: user.id } })).toBe(0);
    });
  });

  describe('messages (AGT-02)', () => {
    beforeEach(async () => {
      await activate().expect(200);
    });

    it('"¿qué gastos tengo la semana que viene?" uses proximos_compromisos and streams the answer', async () => {
      const account = await createAccount(ctx.app, user, { name: 'Santander', kind: 'BANK' });
      const pocket = account.pockets.find((p) => p.kind === 'AVAILABLE');
      const categories = (await api().get('/api/v1/categories').expect(200)).body as Category[];
      const expense = categories.find((c) => c.kind === 'EXPENSE') as Category;
      await api()
        .post('/api/v1/fixed')
        .send({
          kind: 'EXPENSE',
          name: 'Alquiler',
          categoryId: expense.id,
          pocketId: pocket?.id,
          amount: '350000',
          dayOfMonth: 5,
          startPeriod: '2026-12',
        })
        .expect(201);

      llm.script(
        { tools: [{ name: 'proximos_compromisos', args: { months: 1 } }] },
        { text: 'La semana que viene tenés el alquiler: {{money:350000.00:ARS}} el 5/12.' },
      );
      const res = await send('¿qué gastos tengo la semana que viene?');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      const events = sseEvents(res.body);
      expect(events.map((e) => e.type)).toEqual([
        'conversation',
        'status',
        'text',
        'text',
        'message',
      ]);
      expect(events[1]).toEqual({ type: 'status', tool: 'proximos_compromisos' });
      const message = events[4].message as AgentConversation['messages'][number];
      expect(message.content).toContain('{{money:350000.00:ARS}}');

      // The model got the instructions with today, the tools and the tool result with the fixed.
      const second = llm.chats[1];
      expect(second.model).toBe('chat-test');
      expect(second.messages[0].content).toContain(`Hoy es martes ${TODAY}`);
      const toolResult = second.messages.find((m) => m.role === 'tool');
      expect(toolResult?.content).toContain('Alquiler');
      expect(second.tools.map((t) => t.name)).toContain('proximos_compromisos');
      // Providers reject a tool whose parameters are not an object at the root.
      for (const tool of second.tools) {
        expect({ tool: tool.name, type: tool.parameters['type'] }).toEqual({
          tool: tool.name,
          type: 'object',
        });
      }
    });

    it('keeps the conversation: the second message carries the first one', async () => {
      llm.script({ text: 'Tenés 2 cuentas.' }, { text: 'Sí, Santander.' });
      const first = sseEvents((await send('¿cuántas cuentas tengo?')).body);
      const id = first[0].id as string;
      await send('¿y la principal?', id);
      const history = llm.chats[1].messages.map((m) => `${m.role}:${m.content}`);
      expect(history.slice(1)).toEqual([
        'user:¿cuántas cuentas tengo?',
        'assistant:Tenés 2 cuentas.',
        'user:¿y la principal?',
      ]);
      const conversation = (await api().get(`/api/v1/agent/conversations/${id}`).expect(200))
        .body as AgentConversation;
      expect(conversation.title).toBe('¿cuántas cuentas tengo?');
      expect(conversation.messages.map((m) => m.role)).toEqual([
        'USER',
        'ASSISTANT',
        'USER',
        'ASSISTANT',
      ]);
    });

    it('a table, a link and choices end up as blocks of the answer (AGT-02, 03, 06)', async () => {
      llm.script(
        {
          tools: [
            {
              name: 'mostrar_tabla',
              args: {
                title: 'Próximos',
                columns: [{ label: 'Qué' }, { label: 'Monto', align: 'end' }],
                rows: [[{ type: 'text', value: 'Alquiler' }, { type: 'money', amount: '350000.00', currency: 'ARS' }]],
              },
            },
            { name: 'llevar_a_pantalla', args: { label: 'Ver fijos', path: '/app/fijos' } },
            { name: 'ofrecer_opciones', args: { options: ['Santander', 'Mercado Pago'] } },
          ],
        },
        { text: 'Acá tenés.' },
      );
      const events = sseEvents((await send('mostrame')).body);
      const message = events.at(-1)?.message as AgentConversation['messages'][number];
      expect(message.blocks.map((b) => b.kind)).toEqual(['table', 'link', 'choices']);
    });

    it('a link outside the app is rejected and the model gets the error', async () => {
      llm.script(
        { tools: [{ name: 'llevar_a_pantalla', args: { label: 'X', path: 'https://evil.example' } }] },
        { text: 'No puedo.' },
      );
      await send('llevame');
      const result = llm.chats[1].messages.find((m) => m.role === 'tool');
      expect(result?.content).toContain('VALIDATION_FAILED');
    });

    it('help: ayuda returns the section about started installments (AGT-03)', async () => {
      llm.script(
        { tools: [{ name: 'ayuda', args: { pregunta: '¿cómo cargo una compra en cuotas ya empezada?' } }] },
        { text: 'Así se hace.' },
      );
      await send('¿cómo cargo una compra en cuotas ya empezada?');
      const result = llm.chats[1].messages.find((m) => m.role === 'tool');
      expect(result?.content).toContain('Ya venía pagándola');
    });

    it('an unknown tool or invalid arguments go back to the model as errors', async () => {
      llm.script(
        { tools: [{ name: 'borrar_todo', args: {} }, { name: 'ver_cuotas', args: '{nope' }] },
        { text: 'Perdón.' },
      );
      await send('borrá todo');
      const results = llm.chats[1].messages.filter((m) => m.role === 'tool').map((m) => m.content);
      expect(results[0]).toContain('UNKNOWN_TOOL');
      expect(results[1]).toContain('INVALID_ARGUMENTS');
    });

    it('the tools only see the user: another user\'s card is 404 for the model', async () => {
      const visa = (
        await api(other).post('/api/v1/cards').send({ name: 'Visa', closingDay: 20, dueDay: 5 }).expect(201)
      ).body;
      llm.script({ tools: [{ name: 'ver_cuotas', args: { cardId: visa.id } }] }, { text: 'No la encuentro.' });
      await send('cuotas de la visa');
      const result = llm.chats[1].messages.find((m) => m.role === 'tool');
      expect(result?.content).toContain('NOT_FOUND');
    });

    it('a provider failure arrives as an event and does not count', async () => {
      llm.script({ fail: true });
      const events = sseEvents((await send('hola')).body);
      expect(events.at(-1)).toMatchObject({ type: 'error', code: 'AGENT_PROVIDER_ERROR' });
      const status = (await api().get('/api/v1/agent/status').expect(200)).body as AgentStatus;
      expect(status.usage.messagesToday).toBe(0);
    });
  });

  describe('limits (AGT-08)', () => {
    it('at the daily limit, AGENT_LIMIT_REACHED; the usage says "2 de 2"', async () => {
      await setDefaultPlan({ maxAgentMessagesPerDay: 2 });
      await activate().expect(200);
      llm.script({ text: 'uno' }, { text: 'dos' });
      await send('uno');
      await send('dos');
      const status = (await api().get('/api/v1/agent/status').expect(200)).body as AgentStatus;
      expect(status.usage).toMatchObject({ messagesToday: 2, maxMessagesPerDay: 2 });
      const res = await send('tres');
      expect(res.status).toBe(403);
      expect(JSON.parse(res.body)).toMatchObject({
        code: 'AGENT_LIMIT_REACHED',
        limit: 2,
        used: 2,
      });
    });
  });

  describe('history (AGT-09)', () => {
    beforeEach(async () => {
      await activate().expect(200);
    });

    it('lists the conversations of 30 days and deletes one or all', async () => {
      llm.script({ text: 'a' }, { text: 'b' });
      const a = sseEvents((await send('primera')).body)[0].id as string;
      await send('segunda');
      // One older than 30 days goes away.
      await ctx.prisma.agentConversation.create({
        data: { userId: user.id, title: 'vieja', lastMessageAt: new Date('2026-10-01T12:00:00Z') },
      });
      const list = (await api().get('/api/v1/agent/conversations').expect(200)).body;
      expect(list.map((c: { title: string }) => c.title).sort()).toEqual(['primera', 'segunda']);

      await api().delete(`/api/v1/agent/conversations/${a}`).expect(204);
      expect((await api().get('/api/v1/agent/conversations').expect(200)).body).toHaveLength(1);
      await api().delete('/api/v1/agent/conversations').expect(204);
      expect((await api().get('/api/v1/agent/conversations').expect(200)).body).toHaveLength(0);
    });

    it('another user\'s conversation is 404 (isolation)', async () => {
      await activate(other).expect(200);
      llm.script({ text: 'hola' });
      const id = sseEvents((await send('mía')).body)[0].id as string;
      await api(other).get(`/api/v1/agent/conversations/${id}`).expect(404);
      await api(other).delete(`/api/v1/agent/conversations/${id}`).expect(404);
      const res = await send('¿y esto?', id, other);
      expect(res.status).toBe(404);
      expect((await api(other).get('/api/v1/agent/conversations').expect(200)).body).toEqual([]);
    });
  });
});

describe('agent: without a provider', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('the status says it is not available and activating answers AGENT_UNAVAILABLE', async () => {
    await resetDatabase(ctx.prisma);
    const user = await registerUser(ctx.app);
    const status = (await as(ctx.app, user).get('/api/v1/agent/status').expect(200)).body;
    expect(status.available).toBe(false);
    const res = await as(ctx.app, user)
      .post('/api/v1/agent/activation')
      .send({ consentVersion: AGENT_CONSENT_VERSION })
      .expect(503);
    expect(res.body.code).toBe('AGENT_UNAVAILABLE');
  });
});
