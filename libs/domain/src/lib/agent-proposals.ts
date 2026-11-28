/** What a confirmed proposal item created or changed (iteration 17, AGT-04). */
export const AGENT_RESULT_TYPES = [
  'TRANSACTION',
  'CHARGE',
  'TRANSFER',
  'GOAL',
  'FIXED',
  'MERCHANT_RULE',
  'VALUATION',
  'HOLDING_ADJUSTMENT',
  'CATEGORY',
  'ACCOUNT',
  'POCKET',
  'CARD',
  /** A statement closed or paid, or anything edited: there is nothing to delete. */
  'CHANGE',
] as const;
export type AgentResultType = (typeof AGENT_RESULT_TYPES)[number];

export interface AgentResult {
  type: AgentResultType;
  id: string;
}

/** Records that "Deshacer" deletes with the same rules as their own delete. */
const DELETABLE: ReadonlySet<AgentResultType> = new Set([
  'TRANSACTION',
  'CHARGE',
  'TRANSFER',
  'GOAL',
  'FIXED',
  'MERCHANT_RULE',
  'VALUATION',
  'HOLDING_ADJUSTMENT',
]);

/** AGT-04: "Deshacer" lasts 5 minutes after confirming. */
export const AGENT_UNDO_WINDOW_MS = 5 * 60 * 1000;

/** A proposal expires 2 hours after it is made, like the bot's drafts (BOT-02). */
export const AGENT_PROPOSAL_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * Whether a confirmed proposal can be undone: within 5 minutes, and only when everything it did
 * was creating records that can be deleted. Editing, paying or closing cannot be taken back, and
 * neither can creating accounts, pockets, cards or categories (they have no delete).
 */
export function proposalUndoable(
  results: readonly AgentResult[],
  confirmedAt: Date,
  now: Date,
): boolean {
  if (results.length === 0) return false;
  if (now.getTime() - confirmedAt.getTime() > AGENT_UNDO_WINDOW_MS) return false;
  return results.every((result) => DELETABLE.has(result.type));
}
