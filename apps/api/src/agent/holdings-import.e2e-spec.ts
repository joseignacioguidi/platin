import type { Account, AgentMessage, AgentProposal, HoldingsReview } from '@platin/contracts';
import { AGENT_CONSENT_VERSION } from '@platin/contracts';
import request from 'supertest';
import { as, registerUser, TestUser } from '../../test/auth-helpers';
import { ScriptedLlmClient, sseEvents } from '../../test/fake-llm';
import { createAccount } from '../../test/fixtures';
import { createTestApp, resetDatabase, TestContext } from '../../test/test-app';
import { xlsx } from '../../test/xlsx';

const TODAY = '2026-12-01';

function sse(req: request.Test): Promise<request.Response> {
  return req.buffer(true).parse((res, callback) => {
    let data = '';
    res.setEncoding('utf8');
    res.on('data', (chunk: string) => (data += chunk));
    res.on('end', () => callback(null, data));
  });
}

/** A broker's holdings: a title line first, `;` and comma decimals, a total at the end. */
const BROKER_CSV = [
  'Tenencia valorizada al 28/11/2026;;;;',
  'Especie;Descripción;Tipo;Cantidad;Precio;Moneda',
  'AL30;Bono Rep. Argentina 2030;Bono;1.500;49,61;USD',
  'SPY;CEDEAR SPDR S&P 500;CEDEAR;60;21.420,00;$',
  'GGAL;Grupo Galicia;Acción;100;7.100,00;$',
  'XYZ;Instrumento raro;Otro;10;1.000,00;$',
  'Total;;;;;',
].join('\n');

const MAPPING = {
  fileType: 'HOLDINGS',
  sheet: null,
  headerRow: 1,
  columns: {
    ticker: 'Especie',
    description: 'Descripción',
    type: 'Tipo',
    quantity: 'Cantidad',
    price: 'Precio',
    value: null,
    currency: 'Moneda',
    cost: null,
  },
  numberFormat: 'COMMA_DECIMAL',
};

describe('agent: importing a broker\'s holdings (IMP-06 to 09)', () => {
  let ctx: TestContext;
  let llm: ScriptedLlmClient;
  let user: TestUser;
  let broker: Account;
  const instruments: Record<string, string> = {};

  const api = (who: TestUser = user) => as(ctx.app, who);

  async function importFile(
    file: Buffer,
    name: string,
    args: Record<string, unknown> = {},
    extract?: unknown,
  ): Promise<AgentMessage> {
    const uploaded = (await api().post('/api/v1/agent/uploads').attach('file', file, name).expect(201)).body;
    if (extract) llm.answerExtract(extract);
    llm.script(
      { tools: [{ name: 'importar_tenencias', args: { uploadId: uploaded.id, ...args } }] },
      { text: 'Revisé la tenencia.' },
    );
    const res = await sse(
      api().post('/api/v1/agent/conversations/new/messages').send({ text: 'importá mi tenencia', uploadId: uploaded.id }),
    );
    const last = sseEvents(res.body).at(-1);
    if (last?.type !== 'message') throw new Error(res.body);
    return last.message as AgentMessage;
  }

  const toolResult = () => llm.chats.at(-1)?.messages.filter((m) => m.role === 'tool').at(-1)?.content ?? '';

  async function instrument(symbol: string, type: string, currency: string, price: string) {
    const row = await ctx.prisma.instrument.create({
      data: { source: 'DATA912', externalId: symbol, symbol, name: `${symbol} test`, type: type as never, currency: currency as never },
    });
    await ctx.prisma.instrumentPrice.create({
      data: { instrumentId: row.id, date: new Date(`${TODAY}T00:00:00Z`), price },
    });
    instruments[symbol] = row.id;
    return row.id;
  }

  async function linked(symbol: string, type: string, currency: string, units: string) {
    return (
      await api()
        .post(`/api/v1/accounts/${broker.id}/pockets`)
        .send({ name: symbol, kind: 'INVESTMENT', currency, instrument: type, holding: { instrumentId: instruments[symbol], units } })
        .expect(201)
    ).body;
  }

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
    await ctx.prisma.instrumentPrice.deleteMany();
    await ctx.prisma.instrument.deleteMany();
    llm.reset();
    user = await registerUser(ctx.app);
    await api().post('/api/v1/agent/activation').send({ consentVersion: AGENT_CONSENT_VERSION }).expect(200);
    broker = await createAccount(ctx.app, user, { name: 'IOL', kind: 'BROKER' });
    await instrument('AL30', 'BOND', 'USD', '49.61');
    await instrument('SPY', 'CEDEAR', 'ARS', '21420');
    await instrument('GGAL', 'STOCK', 'ARS', '7100');
    await linked('AL30', 'BOND', 'USD', '1000');
    await linked('GGAL', 'STOCK', 'ARS', '100');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  it('a new broker: the model maps the columns once; the review proposes what changes', async () => {
    const message = await importFile(Buffer.from(BROKER_CSV, 'utf8'), 'iol.csv', {}, MAPPING);
    // Only the first rows go to the model, never the whole file.
    expect(llm.extracts[0].model).toBe('files-test');
    expect(llm.extracts[0].user).toContain('1: Especie | Descripción | Tipo | Cantidad | Precio | Moneda');

    const proposal = message.proposal as AgentProposal;
    const review = proposal.review as HoldingsReview;
    expect(review).toMatchObject({ kind: 'HOLDINGS', accountName: 'IOL', mapping: 'MODEL', skipped: 1 });
    expect(review.rows.map((row) => [row.ticker, row.status, row.current])).toEqual([
      ['AL30', 'ADJUST', '1000'],
      ['SPY', 'NEW', null],
      ['GGAL', 'SAME', '100'],
      ['XYZ', 'UNRECOGNIZED', null],
    ]);
    expect(proposal.items.map((item) => [item.view.title, item.checked])).toEqual([
      ['Corregir cantidad de AL30: +500', true],
      ['Nueva inversión: 60 SPY', true],
      // IMP-08: by hand, unchecked.
      ['Nueva inversión a mano: XYZ', false],
    ]);

    await api()
      .post(`/api/v1/agent/proposals/${proposal.id}/confirm`)
      .send({ itemIds: proposal.items.filter((item) => item.checked).map((item) => item.id) })
      .expect(200);

    // The AL30 now has 1.500 VN (+500, without moving money) and SPY exists linked with 60.
    const overview = (await api().get('/api/v1/investments').expect(200)).body;
    const pockets = overview.accounts[0].pockets as { name: string; pricing: { units: string; marketValue: string } }[];
    const by = (name: string) => pockets.find((pocket) => pocket.name === name);
    expect(Number(by('AL30')?.pricing.units)).toBe(1500);
    expect(Number(by('SPY')?.pricing.units)).toBe(60);
    expect(by('SPY')?.pricing.marketValue).toBe('1285200.00');
    expect(by('XYZ')).toBeUndefined();
    // Starts at its current value: invested = value, so no yield.
    const spy = await ctx.prisma.pocket.findFirstOrThrow({ where: { userId: user.id, name: 'SPY' } });
    expect(spy.initialBalance.toFixed(2)).toBe('1285200.00');

    // The mapping is global and has only column names.
    const saved = await ctx.prisma.importMapping.findFirstOrThrow();
    expect(saved.userId).toBeNull();
    expect(JSON.stringify(saved.mapping)).not.toContain('AL30');
  });

  it('the same format again is imported without calling the model', async () => {
    await importFile(Buffer.from(BROKER_CSV, 'utf8'), 'iol.csv', {}, MAPPING);
    const again = BROKER_CSV.replace('1.500;49,61', '1.000;49,61');
    const message = await importFile(Buffer.from(again, 'utf8'), 'iol-diciembre.csv');
    expect(llm.extracts).toHaveLength(1);
    const review = (message.proposal as AgentProposal).review as HoldingsReview;
    expect(review.mapping).toBe('SAVED');
    expect(review.rows[0]).toMatchObject({ ticker: 'AL30', status: 'SAME' });
  });

  it('"las columnas están mal" asks the model again and keeps that mapping for the person', async () => {
    await importFile(Buffer.from(BROKER_CSV, 'utf8'), 'iol.csv', {}, MAPPING);
    await importFile(Buffer.from(BROKER_CSV, 'utf8'), 'iol.csv', { remap: true }, MAPPING);
    expect(llm.extracts).toHaveLength(2);
    const mappings = await ctx.prisma.importMapping.findMany();
    expect(mappings.map((mapping) => mapping.userId).sort()).toEqual([null, user.id].sort());
  });

  it('an XLSX with numbers as numbers', async () => {
    const file = xlsx('Tenencia', [
      ['Ticker', 'Cantidad', 'Precio'],
      ['SPY', 60, 21420],
      ['GGAL', 120, 7100],
    ]);
    const message = await importFile(file, 'broker.xlsx', {}, {
      ...MAPPING,
      sheet: 'Tenencia',
      headerRow: 0,
      columns: { ...MAPPING.columns, ticker: 'Ticker', description: null, type: null, currency: null },
      numberFormat: 'COMMA_DECIMAL',
    });
    const review = (message.proposal as AgentProposal).review as HoldingsReview;
    expect(review.rows.map((row) => [row.ticker, row.status, row.quantity])).toEqual([
      ['SPY', 'NEW', '60'],
      ['GGAL', 'ADJUST', '120'],
    ]);
  });

  it('a list of operations is not a holding (IMP-09)', async () => {
    const operations = 'Fecha;Operación;Especie;Cantidad;Precio\n01/11/2026;Compra;AL30;100;49,00';
    const message = await importFile(Buffer.from(operations, 'utf8'), 'operaciones.csv', {}, {
      ...MAPPING,
      fileType: 'OPERATIONS',
      headerRow: 0,
    });
    expect(message.proposal).toBeNull();
    expect(toolResult()).toContain('"operations":true');
  });

  it('with two accounts and new investments, it asks where they go', async () => {
    await createAccount(ctx.app, user, { name: 'Santander', kind: 'BANK' });
    const message = await importFile(Buffer.from(BROKER_CSV, 'utf8'), 'iol.csv', {}, MAPPING);
    expect(message.proposal).toBeNull();
    expect(toolResult()).toContain('"needsAccount":true');
    expect(toolResult()).toContain('Santander');
  });

  it('an old XLS is rejected when uploading', async () => {
    const res = await api().post('/api/v1/agent/uploads').attach('file', Buffer.from('x'), 'tenencia.xls').expect(415);
    expect(res.body.code).toBe('XLS_NOT_SUPPORTED');
  });
});
