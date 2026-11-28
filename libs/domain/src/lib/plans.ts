/** Resources a plan can limit (PLN-01). */
export const LIMITED_RESOURCES = ['accounts', 'pockets', 'cards', 'goals', 'fixed'] as const;
export type LimitedResource = (typeof LIMITED_RESOURCES)[number];

/** Features a plan can enable. */
export const PLAN_FEATURES = ['investments', 'agent'] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

/** Limits of a plan: `null` means unlimited. */
export interface PlanLimits {
  maxAccounts: number | null;
  maxPockets: number | null;
  maxCards: number | null;
  maxGoals: number | null;
  maxFixed: number | null;
  /** Movements a day from connected institutions (MPG-07). */
  maxFeedMovementsPerDay: number | null;
  /** Messages a day to the agent (AGT-08). */
  maxAgentMessagesPerDay: number | null;
  /** Files imported with the agent in a calendar month (AGT-08). */
  maxAgentImportsPerMonth: number | null;
  investments: boolean;
  /** The AI agent (iteration 17). */
  agent: boolean;
}

const LIMIT_KEY: Record<LimitedResource, keyof Omit<PlanLimits, PlanFeature>> = {
  accounts: 'maxAccounts',
  pockets: 'maxPockets',
  cards: 'maxCards',
  goals: 'maxGoals',
  fixed: 'maxFixed',
};

export function limitOf(limits: PlanLimits, resource: LimitedResource): number | null {
  return limits[LIMIT_KEY[resource]];
}

export interface LimitCheck {
  allowed: boolean;
  resource: LimitedResource;
  limit: number | null;
  used: number;
}

/**
 * Whether `adding` more records of a resource fit in the plan. Limits are checked when a record
 * is created or starts counting again (restored, resumed, reactivated): at the limit or above it
 * (after a downgrade) nothing else counts, but what exists stays. `used` must not count
 * archived records.
 */
export function checkLimit(
  limits: PlanLimits,
  resource: LimitedResource,
  used: number,
  adding = 1,
): LimitCheck {
  const limit = limitOf(limits, resource);
  return { allowed: limit === null || used + adding <= limit, resource, limit, used };
}

export function hasFeature(limits: PlanLimits, feature: PlanFeature): boolean {
  return limits[feature];
}

export interface UserPlanPeriod {
  planId: string;
  startsAt: Date;
  /** First instant it no longer applies; `null` = no expiry. */
  endsAt: Date | null;
}

/**
 * The plan in force: the last one assigned (latest start) that already started and hasn't
 * expired; without any, the default plan. An expired plan never deletes data (PLN-05/06).
 */
export function resolveCurrentPlan<T extends UserPlanPeriod>(
  userPlans: readonly T[],
  defaultPlanId: string,
  now: Date,
): { planId: string; current: T | null } {
  let current: T | null = null;
  for (const userPlan of userPlans) {
    const started = userPlan.startsAt.getTime() <= now.getTime();
    const expired = userPlan.endsAt !== null && userPlan.endsAt.getTime() <= now.getTime();
    if (started && !expired && (!current || userPlan.startsAt > current.startsAt)) {
      current = userPlan;
    }
  }
  return { planId: current?.planId ?? defaultPlanId, current };
}
