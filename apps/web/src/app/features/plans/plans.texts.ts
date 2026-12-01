import type { PublicPlan } from '@platin/contracts';
import type { LimitedResource } from '@platin/domain';

const RESOURCE_NAMES: Record<
  LimitedResource,
  [singular: string, plural: string, unlimited: string]
> = {
  accounts: ['cuenta', 'cuentas', 'Cuentas ilimitadas'],
  pockets: ['reserva', 'reservas', 'Reservas ilimitadas'],
  cards: ['tarjeta', 'tarjetas', 'Tarjetas ilimitadas'],
  goals: ['meta', 'metas', 'Metas ilimitadas'],
  fixed: ['fijo', 'fijos', 'Fijos ilimitados'],
};

/** Field of PlanLimits for each resource. */
export const LIMIT_KEYS = {
  accounts: 'maxAccounts',
  pockets: 'maxPockets',
  cards: 'maxCards',
  goals: 'maxGoals',
  fixed: 'maxFixed',
} as const satisfies Record<LimitedResource, string>;

export function resourceName(resource: LimitedResource, count: number): string {
  return RESOURCE_NAMES[resource][count === 1 ? 0 : 1];
}

/** "2 cuentas", "Cuentas ilimitadas". */
export function limitLabel(resource: LimitedResource, limit: number | null): string {
  if (limit === null) return RESOURCE_NAMES[resource][2];
  return `${limit} ${resourceName(resource, limit)}`;
}

export const PLANS_TEXTS = {
  limitTitle: 'Llegaste al límite de tu plan',
  featureTitle: 'Esto no está en tu plan',
  limitBody: (plan: string, limit: number, resource: LimitedResource) =>
    `Tu plan ${plan} incluye ${limit} ${resourceName(resource, limit)}. Lo que ya cargaste se queda; para sumar más, pedí otro plan.`,
  featureBody: (plan: string) =>
    `Tu plan ${plan} no incluye inversiones. Tus datos se conservan y vuelven a verse al cambiar de plan.`,
  requestTitle: 'Pedir otro plan',
  requestBody:
    'Elegí el plan que querés. Por ahora no se cobra: el administrador lo revisa y te lo asigna.',
  choose: 'Plan',
  message: 'Mensaje (opcional)',
  messagePlaceholder: 'Contale para qué lo necesitás.',
  send: (plan: string) => `Pedir plan ${plan}`,
  sent: 'Listo, le avisamos al administrador. Te va a llegar el cambio sin hacer nada más.',
  pending: (plan: string) =>
    `Ya pediste el plan ${plan}. Está esperando la respuesta del administrador.`,
  close: 'Cerrar',
  seePlans: 'Ver los planes',
  yourPlan: 'Tu plan',
  until: (date: string) => `Vigente hasta el ${date}`,
  usage: (used: number, limit: number | null, resource: LimitedResource) =>
    limit === null
      ? `${used} ${resourceName(resource, used)} · sin límite`
      : `${used} de ${limit} ${resourceName(resource, limit)}`,
  gate: {
    locked: (plan: string) => `(no incluido en tu plan; está en ${plan})`,
  },
  investmentsIncluded: 'Inversiones incluidas',
  investmentsNotIncluded: 'Sin inversiones',
  /** Iteration 17: the agent, with its daily messages when limited. */
  agentIncluded: (perDay: number | null) =>
    perDay === null ? 'Agente de IA' : `Agente de IA (${perDay} mensajes por día)`,
  /** LAN-03: loading by message is in every plan. */
  messageLoading: 'Carga por mensaje (Telegram)',
  askAnother: 'Pedir otro plan',
  // AUTH-10: the plan in one line.
  changePlan: 'Cambiar de plan',
  planKind: (unlimited: boolean, investments: boolean) =>
    `${unlimited ? 'Sin límites' : 'Con límites'}, ${investments ? 'con inversiones' : 'sin inversiones'}.`,
  youUse: 'Usás',
  usedOf: (used: number, limit: number) => `${used} de ${limit}`,
  and: 'y',
  /** LAN-04: the plans section of the landing (it replaced the /planes page). */
  page: {
    heading: 'Elegí cómo usar platin.',
    intro:
      'Por ahora no se cobra: empezás en Gratis y, si necesitás más, pedís otro plan desde la app.',
    perMonth: '/mes',
    free: 'Sin costo',
    defaultBadge: 'Con el que empezás',
    loadError: 'No pudimos cargar los planes.',
    seeInApp: 'Ver los planes en la app',
    loading: 'Cargando planes…',
    allUnlimited: 'Cuentas, reservas, tarjetas, metas y fijos ilimitados',
    investments: 'Inversiones con precio automático',
    imports: (perMonth: number | null) =>
      perMonth === null
        ? 'Importar resúmenes y tenencias'
        : `Importar resúmenes y tenencias (${perMonth} por mes)`,
    mercadoPago: (perDay: number | null) =>
      perDay === null
        ? 'Mercado Pago sin límite'
        : `Mercado Pago: ${perDay} ${perDay === 1 ? 'movimiento' : 'movimientos'} por día`,
    noMercadoPago: 'Sin Mercado Pago',
    without: (investments: boolean, agent: boolean) =>
      !investments && !agent
        ? 'Sin inversiones ni agente'
        : !investments
          ? 'Sin inversiones'
          : 'Sin agente',
  },
  resources: [
    'accounts',
    'pockets',
    'cards',
    'goals',
    'fixed',
  ] as const satisfies readonly LimitedResource[],
} as const;

/** A line of what a plan includes; `missing` is something it doesn't. */
export interface PlanHighlight {
  text: string;
  missing?: boolean;
}

/** LAN-04: what a plan includes, from its limits and features, for the landing's plan cards. */
export function planHighlights(plan: PublicPlan): PlanHighlight[] {
  const { limits } = plan;
  const page = PLANS_TEXTS.page;
  const resources = PLANS_TEXTS.resources.every((resource) => limits[LIMIT_KEYS[resource]] === null)
    ? [page.allUnlimited]
    : PLANS_TEXTS.resources.map((resource) => limitLabel(resource, limits[LIMIT_KEYS[resource]]));
  const lines: PlanHighlight[] = resources.map((text) => ({ text }));
  if (limits.investments) lines.push({ text: page.investments });
  if (limits.agent) {
    lines.push({ text: PLANS_TEXTS.agentIncluded(limits.maxAgentMessagesPerDay) });
    if (limits.maxAgentImportsPerMonth !== 0) {
      lines.push({ text: page.imports(limits.maxAgentImportsPerMonth) });
    }
  }
  lines.push({ text: PLANS_TEXTS.messageLoading });
  lines.push(
    limits.maxFeedMovementsPerDay === 0
      ? { text: page.noMercadoPago, missing: true }
      : { text: page.mercadoPago(limits.maxFeedMovementsPerDay) },
  );
  if (!limits.investments || !limits.agent) {
    lines.push({ text: page.without(limits.investments, limits.agent), missing: true });
  }
  return lines;
}
