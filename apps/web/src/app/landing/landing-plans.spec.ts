import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { PublicPlan } from '@platin/contracts';
import { planHighlights } from '../features/plans/plans.texts';
import { LandingPlans } from './landing-plans';

const limits = (overrides: Partial<PublicPlan['limits']> = {}): PublicPlan['limits'] => ({
  maxAccounts: 2,
  maxPockets: 5,
  maxCards: 1,
  maxGoals: 1,
  maxFixed: 5,
  maxFeedMovementsPerDay: 1,
  maxAgentMessagesPerDay: 0,
  maxAgentImportsPerMonth: 0,
  investments: false,
  agent: false,
  ...overrides,
});

const FREE: PublicPlan = {
  id: '00000000-0000-4000-8000-000000000001',
  key: 'gratis',
  name: 'Gratis',
  description: 'Lo justo para ordenar tu plata del día a día.',
  priceArs: null,
  limits: limits(),
  isDefault: true,
};

const PRO: PublicPlan = {
  id: '00000000-0000-4000-8000-000000000002',
  key: 'pro',
  name: 'Pro',
  description: 'Sin límites, con inversiones y el agente.',
  priceArs: '15000.00',
  limits: limits({
    maxAccounts: null,
    maxPockets: null,
    maxCards: null,
    maxGoals: null,
    maxFixed: null,
    maxFeedMovementsPerDay: null,
    maxAgentMessagesPerDay: 50,
    maxAgentImportsPerMonth: 10,
    investments: true,
    agent: true,
  }),
  isDefault: false,
};

describe('planHighlights (LAN-04)', () => {
  it('lists what the free plan includes and what it lacks', () => {
    expect(planHighlights(FREE)).toEqual([
      { text: '2 cuentas' },
      { text: '5 reservas' },
      { text: '1 tarjeta' },
      { text: '1 meta' },
      { text: '5 fijos' },
      { text: 'Carga por mensaje (Telegram)' },
      { text: 'Mercado Pago: 1 movimiento por día' },
      { text: 'Sin inversiones ni agente', missing: true },
    ]);
  });

  it('sums up unlimited resources in one line and names the agent limits', () => {
    expect(planHighlights(PRO).map((line) => line.text)).toEqual([
      'Cuentas, reservas, tarjetas, metas y fijos ilimitados',
      'Inversiones con precio automático',
      'Agente de IA (50 mensajes por día)',
      'Importar resúmenes y tenencias (10 por mes)',
      'Carga por mensaje (Telegram)',
      'Mercado Pago sin límite',
    ]);
  });

  it('says when Mercado Pago or imports are not included', () => {
    const plan = {
      ...PRO,
      limits: { ...PRO.limits, maxFeedMovementsPerDay: 0, maxAgentImportsPerMonth: 0 },
    };
    const lines = planHighlights(plan);
    expect(lines.some((line) => line.text.startsWith('Importar'))).toBe(false);
    expect(lines).toContainEqual({ text: 'Sin Mercado Pago', missing: true });
    expect(planHighlights({ ...PRO, limits: { ...PRO.limits, agent: false } })).toContainEqual({
      text: 'Sin agente',
      missing: true,
    });
  });
});

/** Lets the awaited request resolve, then renders. */
async function settle(fixture: { whenStable(): Promise<unknown> }): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

describe('LandingPlans (LAN-04)', () => {
  async function render() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(LandingPlans);
    await fixture.whenStable();
    const http = TestBed.inject(HttpTestingController);
    const host = fixture.nativeElement as HTMLElement;
    return { fixture, http, host };
  }

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('shows skeleton cards while GET /plans comes, then one card per plan', async () => {
    const { fixture, http, host } = await render();
    expect(host.querySelectorAll('[data-plan-skeleton]')).toHaveLength(2);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Cargando planes');

    http.expectOne('/api/v1/plans').flush([FREE, PRO]);
    await settle(fixture);

    const cards = [...host.querySelectorAll<HTMLElement>('[data-plan]')];
    expect(cards.map((card) => card.querySelector('h3')?.textContent?.trim())).toEqual([
      'Gratis',
      'Pro',
    ]);
    expect(cards[0].textContent).toContain('Con el que empezás');
    expect(cards[0].textContent).toContain('Sin costo');
    expect(cards[1].textContent).toContain('/mes');
    expect(cards[1].textContent).toContain('Mercado Pago sin límite');
    expect(host.querySelector('[data-plan-skeleton]')).toBeNull();
  });

  it('links to the plans in the app when the API does not answer', async () => {
    const { fixture, http, host } = await render();
    http
      .expectOne('/api/v1/plans')
      .flush(null, { status: 503, statusText: 'Service Unavailable' });
    await settle(fixture);

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('No pudimos cargar los planes.');
    expect(alert?.querySelector('a')?.getAttribute('href')).toBe('/app/perfil');
    expect(host.querySelector('[data-plan]')).toBeNull();
  });
});
