import type { AgentMessage, AgentProposal, Card, Category, StatementReview } from '@platin/contracts';
import { AGENT_CONSENT_VERSION } from '@platin/contracts';
import request from 'supertest';
import { as, registerUser, TestUser } from '../../test/auth-helpers';
import { ScriptedLlmClient, sseEvents } from '../../test/fake-llm';
import { PNG_BYTES, textPdf } from '../../test/pdf';
import { createTestApp, resetDatabase, TestContext, UNLIMITED } from '../../test/test-app';

const TODAY = '2026-12-01';

function sse(req: request.Test): Promise<request.Response> {
  return req.buffer(true).parse((res, callback) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => (data += chunk));
    res.on('end', () => callback(null, data));
  });
}

/** The Visa statement of November of docs/agente.md, as the model would read it. */
function visaExtract(overrides: Record<string, unknown> = {}) {
  return {
    bank: 'Banco Galicia',
    last4: '3704',
    closingDate: '2026-11-26',
    dueDate: '2026-12-05',
    totals: [
      { currency: 'ARS', amount: '122783.33' },
      { currency: 'USD', amount: '12.99' },
    ],
    lines: [
      { date: '2026-11-03', description: 'COTO', amount: '45200.00', currency: 'ARS', credit: false, installment: null, kind: 'CHARGE', categoryName: 'Supermercado' },
      { date: '2026-11-05', description: 'SHELL', amount: '18000.00', currency: 'ARS', credit: false, installment: null, kind: 'CHARGE', categoryName: 'Nafta' },
      { date: '2026-11-10', description: 'NETFLIX', amount: '12.99', currency: 'USD', credit: false, installment: null, kind: 'CHARGE', categoryName: 'Suscripciones' },
      { date: '2026-08-14', description: 'FRAVEGA', amount: '33333.33', currency: 'ARS', credit: false, installment: { number: 4, count: 12 }, kind: 'CHARGE', categoryName: null },
      { date: '2026-09-20', description: 'GARBARINO', amount: '25000.00', currency: 'ARS', credit: false, installment: { number: 3, count: 6 }, kind: 'CHARGE', categoryName: 'Otros gastos' },
      { date: null, description: 'IMPUESTO DE SELLOS', amount: '1250.00', currency: 'ARS', credit: false, installment: null, kind: 'ADJUSTMENT', categoryName: null },
      { date: '2026-11-02', description: 'SU PAGO EN PESOS', amount: '90000.00', currency: 'ARS', credit: false, installment: null, kind: 'PAYMENT', categoryName: null },
    ],
    ...overrides,
  };
}

const STATEMENT_TEXT = [
  'BANCO GALICIA - RESUMEN DE CUENTA VISA',
  'VISA SIGNATURE 4509 9535 6623 3704',
  'Titular: JOSE PEREZ',
  'Domicilio: Av. Siempre Viva 742, CABA',
  'Cierre actual 26-Nov-26  Vencimiento 05-Dic-26',
  '03-11-26 COTO SUC 45                    45.200,00',
  '05-11-26 SHELL ESTACION                 18.000,00',
  '10-11-26 NETFLIX.COM            USD         12,99',
  '14-08-26 FRAVEGA C.04/12                33.333,33',
  '20-09-26 GARBARINO C.03/06              25.000,00',
  'IMPUESTO DE SELLOS                       1.250,00',
  'SALDO ACTUAL $ 122.783,33   USD 12,99',
];

describe('agent: importing a card statement (IMP-01 to 05)', () => {
  let ctx: TestContext;
  let llm: ScriptedLlmClient;
  let user: TestUser;
  let other: TestUser;
  let visa: Card;
  let categories: Category[];

  const api = (who: TestUser = user) => as(ctx.app, who);
  const categoryId = (name: string) => (categories.find((c) => c.name === name) as Category).id;

  function upload(file: Buffer, name: string, who: TestUser = user) {
    return api(who).post('/api/v1/agent/uploads').attach('file', file, name);
  }

  /** Uploads the file and asks the agent to import it; returns the answer. */
  async function importFile(
    file: Buffer,
    name: string,
    extract: unknown,
    cardId?: string,
  ): Promise<AgentMessage> {
    const uploaded = (await upload(file, name).expect(201)).body;
    llm.answerExtract(extract);
    llm.script(
      { tools: [{ name: 'importar_resumen', args: { uploadId: uploaded.id, ...(cardId ? { cardId } : {}) } }] },
      { text: 'Ya revisé el resumen.' },
    );
    const res = await sse(
      api().post('/api/v1/agent/conversations/new/messages').send({ text: 'importá este resumen', uploadId: uploaded.id }),
    );
    const last = sseEvents(res.body).at(-1);
    if (last?.type !== 'message') throw new Error(res.body);
    return last.message as AgentMessage;
  }

  const toolResult = () => llm.chats.at(-1)?.messages.filter((m) => m.role === 'tool').at(-1)?.content ?? '';

  beforeAll(async () => {
    llm = new ScriptedLlmClient();
    ctx = await createTestApp(
      {
        CLOCK_TODAY: TODAY,
        AGENT_CHAT_MODEL: 'chat-test',
        AGENT_FILES_MODEL: 'files-test',
        AGENT_FILE_KEY: Buffer.alloc(32, 7).toString('base64'),
      },
      { llmClient: llm },
    );
  });

  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    llm.reset();
    user = await registerUser(ctx.app);
    other = await registerUser(ctx.app);
    for (const who of [user, other]) {
      await api(who).post('/api/v1/agent/activation').send({ consentVersion: AGENT_CONSENT_VERSION }).expect(200);
    }
    visa = (
      await api().post('/api/v1/cards').send({ name: 'Visa', closingDay: 26, dueDay: 5, last4: '3704' }).expect(201)
    ).body;
    categories = (await api().get('/api/v1/categories').expect(200)).body;
    // What was already loaded: Coto, the nafta 2 days later and Frávega in 12 installments.
    const charge = (body: object) => api().post(`/api/v1/cards/${visa.id}/charges`).send(body).expect(201);
    await charge({ date: '2026-11-03', description: 'Coto', categoryId: categoryId('Supermercado'), totalAmount: '45200', currency: 'ARS' });
    await charge({ date: '2026-11-07', description: 'Nafta', categoryId: categoryId('Nafta'), totalAmount: '18000', currency: 'ARS' });
    await charge({ date: '2026-08-14', description: 'Heladera', categoryId: categoryId('Otros gastos'), totalAmount: '400000', currency: 'ARS', installmentsCount: 12 });
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('uploads', () => {
    it('only PDF, images, CSV and XLSX; an old XLS asks for XLSX or CSV', async () => {
      const bad = await upload(Buffer.from('MZ'), 'virus.exe').expect(415);
      expect(bad.body.code).toBe('FILE_TYPE_NOT_SUPPORTED');
      const xls = await upload(Buffer.from('x'), 'tenencia.xls').expect(415);
      expect(xls.body.code).toBe('XLS_NOT_SUPPORTED');
      const ok = (await upload(textPdf(['hola']), 'resumen.pdf').expect(201)).body;
      expect(ok).toMatchObject({ kind: 'STATEMENT', fileName: 'resumen.pdf' });
      // Stored encrypted: the bytes in the database are not the file.
      const row = await ctx.prisma.agentUpload.findUniqueOrThrow({ where: { id: ok.id } });
      expect(Buffer.from(row.data as Uint8Array).includes(Buffer.from('%PDF'))).toBe(false);
    });

    it('another user\'s file is 404 when sent with a message (isolation)', async () => {
      const mine = (await upload(textPdf(['hola']), 'resumen.pdf').expect(201)).body;
      const res = await sse(
        api(other).post('/api/v1/agent/conversations/new/messages').send({ text: 'importá', uploadId: mine.id }),
      );
      expect(res.status).toBe(404);
    });
  });

  it('the Visa example: 3 already loaded, 2 new (one started 3 of 6), the stamp duty closes it', async () => {
    const message = await importFile(textPdf(STATEMENT_TEXT), 'visa-noviembre.pdf', visaExtract());

    // The text went to the files model without the card number, the holder or the address.
    const extract = llm.extracts[0];
    expect(extract.model).toBe('files-test');
    expect(extract.attachments).toEqual([]);
    expect(extract.user).toContain('XXXX XXXX XXXX 3704');
    expect(extract.user).not.toContain('4509 9535 6623 3704');
    expect(extract.user).toContain('Titular: [oculto]');
    expect(extract.user).not.toContain('Siempre Viva');
    expect(extract.system).toContain('Supermercado');

    const proposal = message.proposal as AgentProposal;
    const review = proposal.review as StatementReview;
    expect(review).toMatchObject({ kind: 'STATEMENT', cardName: 'Visa', closingDate: '2026-11-26' });
    expect(review.checksum.ok).toBe(true);
    expect(review.lines.map((line) => line.status)).toEqual([
      'ALREADY_LOADED',
      'ALREADY_LOADED',
      'NEW',
      'ALREADY_LOADED',
      'NEW',
      'ADJUSTMENT',
      'PAYMENT',
    ]);
    expect(review.lines[1].matched).toEqual({ description: 'Nafta', date: '2026-11-07' });

    // Netflix, Garbarino and the closing.
    expect(proposal.items.map((item) => item.view.title)).toEqual([
      'Consumo con tarjeta',
      'Consumo con tarjeta',
      'Cerrar resumen con el total del banco',
    ]);
    expect(proposal.items[1].view.details).toContain('6 cuotas de {{money:25000.00:ARS}}, desde la 3');
    expect(proposal.items.every((item) => item.checked)).toBe(true);
    expect(review.closeItemId).toBe(proposal.items[2].id);
    expect(review.lines[2].itemId).toBe(proposal.items[0].id);

    const confirmed = (
      await api()
        .post(`/api/v1/agent/proposals/${proposal.id}/confirm`)
        .send({ itemIds: proposal.items.map((item) => item.id) })
        .expect(200)
    ).body as AgentProposal;
    expect(confirmed.status).toBe('CONFIRMED');

    const netflix = await ctx.prisma.cardCharge.findFirstOrThrow({ where: { userId: user.id, description: 'NETFLIX' } });
    expect(netflix).toMatchObject({ currency: 'USD', channel: 'AGENT' });
    const garbarino = await ctx.prisma.cardCharge.findFirstOrThrow({
      where: { userId: user.id, description: 'GARBARINO' },
      include: { installments: { include: { statement: true }, orderBy: { number: 'asc' } } },
    });
    expect(garbarino).toMatchObject({ installmentsCount: 6, startInstallment: 3 });
    expect(garbarino.totalAmount.toFixed(2)).toBe('150000.00');
    // Installment 3 goes to the statement just closed (TAR-03).
    expect(garbarino.installments[0].number).toBe(3);
    expect(garbarino.installments[0].statement.closingDate.toISOString().slice(0, 10)).toBe('2026-11-26');

    const statement = await ctx.prisma.cardStatement.findFirstOrThrow({
      where: { cardId: visa.id, closingDate: new Date('2026-11-26T00:00:00Z') },
      include: { adjustments: true },
    });
    expect(statement.status).toBe('CLOSED');
    expect(statement.bankTotalArs?.toFixed(2)).toBe('122783.33');
    expect(statement.adjustments.map((a) => [a.amount.toFixed(2), a.currency])).toEqual([['1250.00', 'ARS']]);

    // The file's content is gone; its hash stays. The import counted.
    const row = await ctx.prisma.agentUpload.findFirstOrThrow({ where: { userId: user.id } });
    expect(row.data).toBeNull();
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    const status = (await api().get('/api/v1/agent/status').expect(200)).body;
    expect(status.usage.importsThisMonth).toBe(1);

    // IMP-05: the same file again says so, with what was loaded from it.
    const again = await importFile(textPdf(STATEMENT_TEXT), 'visa-noviembre.pdf', visaExtract());
    expect(again.proposal).toBeNull();
    expect(toolResult()).toContain('"alreadyImported":true');
    expect(toolResult()).toContain('NETFLIX');
    expect(llm.extracts).toHaveLength(1);
  });

  it('a total that does not add up is said and the statement is not closed', async () => {
    const message = await importFile(
      textPdf(STATEMENT_TEXT),
      'visa.pdf',
      visaExtract({ totals: [{ currency: 'ARS', amount: '130000.00' }, { currency: 'USD', amount: '12.99' }] }),
    );
    const proposal = message.proposal as AgentProposal;
    const review = proposal.review as StatementReview;
    expect(review.checksum.ok).toBe(false);
    expect(review.closeItemId).toBeNull();
    expect(proposal.items).toHaveLength(2);
    expect(toolResult()).toContain('"checksumOk":false');
  });

  it('an older statement is rejected', async () => {
    const message = await importFile(textPdf(STATEMENT_TEXT), 'visa.pdf', visaExtract({ closingDate: '2026-10-26' }));
    expect(message.proposal).toBeNull();
    expect(toolResult()).toContain('STATEMENT_TOO_OLD');
  });

  it('a photo goes to the model as an image; without the last 4 digits and two cards, it asks', async () => {
    await api().post('/api/v1/cards').send({ name: 'Master', closingDay: 20, dueDay: 2 }).expect(201);
    const message = await importFile(PNG_BYTES, 'foto.png', visaExtract({ last4: null }));
    expect(llm.extracts[0].attachments?.map((a) => [a.kind, a.mimeType])).toEqual([['image', 'image/png']]);
    expect(message.proposal).toBeNull();
    expect(toolResult()).toContain('"needsCard":true');
    expect(toolResult()).toContain('Master');
  });

  it('at the imports of the month, AGENT_IMPORT_LIMIT_REACHED before reading the file', async () => {
    await ctx.prisma.plan.updateMany({
      where: { isDefault: true },
      data: { limits: { ...UNLIMITED, maxAgentImportsPerMonth: 0 } },
    });
    const message = await importFile(textPdf(STATEMENT_TEXT), 'visa.pdf', visaExtract());
    expect(message.proposal).toBeNull();
    expect(toolResult()).toContain('AGENT_IMPORT_LIMIT_REACHED');
    expect(llm.extracts).toHaveLength(0);
  });

  it('cancelling the proposal deletes the file\'s content', async () => {
    const message = await importFile(textPdf(STATEMENT_TEXT), 'visa.pdf', visaExtract());
    const proposal = message.proposal as AgentProposal;
    await api().post(`/api/v1/agent/proposals/${proposal.id}/cancel`).expect(200);
    const row = await ctx.prisma.agentUpload.findFirstOrThrow({ where: { userId: user.id } });
    expect(row.data).toBeNull();
  });
});
