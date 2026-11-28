import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AgentMessage, AgentProposal } from '@platin/contracts';
import { RefreshBus } from '../../core/data/refresh-bus';
import { AgentStore } from './agent.store';

const event = (data: object) => `data: ${JSON.stringify(data)}\n\n`;
const CONVERSATION = '11111111-1111-4111-8111-111111111111';

const proposal = (overrides: Partial<AgentProposal> = {}): AgentProposal => ({
  id: '22222222-2222-4222-8222-222222222222',
  status: 'OPEN',
  items: [
    {
      id: '33333333-3333-4333-8333-333333333333',
      tool: 'crear_movimiento',
      checked: true,
      status: 'PENDING',
      error: null,
      view: {
        title: 'Gasto',
        amount: { amount: '15000', currency: 'ARS' },
        details: ['Supermercado', 'Efectivo', 'hoy'],
        missingCategory: false,
        categoryKind: 'EXPENSE',
        categoryId: null,
        draft: null,
        affects: ['movements', 'dashboard'],
      },
    },
  ],
  expiresAt: '2026-12-01T17:00:00.000Z',
  confirmedAt: null,
  undoUntil: null,
  review: null,
  ...overrides,
});

const answer = (withProposal: AgentProposal | null): AgentMessage => ({
  id: '44444444-4444-4444-8444-444444444444',
  role: 'ASSISTANT',
  content: 'Listo.',
  blocks: [],
  proposal: withProposal,
  createdAt: '2026-12-01T15:00:00.000Z',
});

describe('AgentStore (AGT-01, 02, 04)', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    return {
      store: TestBed.inject(AgentStore),
      http: TestBed.inject(HttpTestingController),
      bus: TestBed.inject(RefreshBus),
    };
  }

  it('reads the answer as it arrives: conversation, a tool, text, then the message', async () => {
    const { store, http } = setup();
    const sending = store.send('¿qué gastos tengo?');
    expect(store.messages().map((m) => m.role)).toEqual(['USER']);
    const request = http.expectOne(`/api/v1/agent/conversations/new/messages`);
    expect(request.request.body).toEqual({ text: '¿qué gastos tengo?' });

    const first = event({ type: 'conversation', id: CONVERSATION, title: 'x' }) + event({ type: 'status', tool: 'proximos_compromisos' });
    request.event({ type: HttpEventType.DownloadProgress, loaded: 1, partialText: first });
    expect(store.conversationId()).toBe(CONVERSATION);
    expect(store.pending()).toEqual({ text: '', tool: 'proximos_compromisos' });

    const second = first + event({ type: 'text', delta: 'Tenés ' }) + 'data: {"type":"te';
    request.event({ type: HttpEventType.DownloadProgress, loaded: 2, partialText: second });
    expect(store.pending()).toEqual({ text: 'Tenés ', tool: null });

    const all = first + event({ type: 'text', delta: 'Tenés ' }) + event({ type: 'message', message: answer(null) });
    request.flush(all);
    http.expectOne('/api/v1/agent/status').flush({});
    await sending;
    expect(store.pending()).toBeNull();
    expect(store.messages().map((m) => m.content)).toEqual(['¿qué gastos tengo?', 'Listo.']);
    // The next message goes to the same conversation.
    void store.send('¿y la otra?');
    http.expectOne(`/api/v1/agent/conversations/${CONVERSATION}/messages`);
  });

  it('the daily limit says how many messages the plan allows', async () => {
    const { store, http } = setup();
    const sending = store.send('hola');
    http
      .expectOne('/api/v1/agent/conversations/new/messages')
      .flush(JSON.stringify({ type: 'about:blank', title: 'Forbidden', status: 403, code: 'AGENT_LIMIT_REACHED', limit: 50, used: 50 }), {
        status: 403,
        statusText: 'Forbidden',
      });
    http.expectOne('/api/v1/agent/status').flush({});
    await sending;
    expect(store.error()).toContain('50 mensajes de hoy');
  });

  it('confirming replaces the proposal and reloads what it touched', async () => {
    const { store, http, bus } = setup();
    const open = proposal();
    store.messages.set([answer(open)]);
    const movements = bus.version('movements')();
    const dashboard = bus.version('dashboard')();

    const confirming = store.confirm(open, [open.items[0].id]);
    const request = http.expectOne(`/api/v1/agent/proposals/${open.id}/confirm`);
    expect(request.request.body).toEqual({ itemIds: [open.items[0].id] });
    request.flush(
      proposal({
        status: 'CONFIRMED',
        items: [{ ...open.items[0], status: 'DONE' }],
        confirmedAt: '2026-12-01T15:01:00.000Z',
        undoUntil: '2026-12-01T15:06:00.000Z',
      }),
    );
    await confirming;
    expect(store.messages()[0].proposal?.status).toBe('CONFIRMED');
    expect(bus.version('movements')()).toBe(movements + 1);
    expect(bus.version('dashboard')()).toBe(dashboard + 1);
  });

  it('a failed item keeps the proposal open and reloads nothing', async () => {
    const { store, http, bus } = setup();
    const open = proposal();
    store.messages.set([answer(open)]);
    const movements = bus.version('movements')();
    const confirming = store.confirm(open, [open.items[0].id]);
    http
      .expectOne(`/api/v1/agent/proposals/${open.id}/confirm`)
      .flush(proposal({ items: [{ ...open.items[0], error: 'CARD_ARCHIVED' }] }));
    await confirming;
    expect(store.messages()[0].proposal?.items[0].error).toBe('CARD_ARCHIVED');
    expect(bus.version('movements')()).toBe(movements);
  });
});
