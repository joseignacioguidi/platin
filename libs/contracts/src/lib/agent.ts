import { CURRENCIES, type Currency } from '@platin/domain';
import { z } from 'zod';
import { currencySchema, localDateSchema, uuidSchema } from './common';

// ---------- Status and activation (AGT-07, AGT-08) ----------

/** Bumped when the consent text changes: the person has to accept it again. */
export const AGENT_CONSENT_VERSION = '2026-12-01';

export const agentUsageSchema = z.object({
  messagesToday: z.number().int(),
  /** `null` = no limit. */
  maxMessagesPerDay: z.number().int().nullable(),
  importsThisMonth: z.number().int(),
  maxImportsPerMonth: z.number().int().nullable(),
});

/** GET /agent/status: whether the button shows, what the consent says and how much is left. */
export const agentStatusSchema = z.object({
  /** The server has a provider configured; without it the agent does not exist. */
  available: z.boolean(),
  /** The user's plan includes the agent. */
  inPlan: z.boolean(),
  /** The user accepted the current consent. */
  enabled: z.boolean(),
  enabledAt: z.string().nullable(),
  consentVersion: z.string(),
  /** Who receives the data, for the consent screen. */
  provider: z.string(),
  usage: agentUsageSchema,
});

export const agentActivationRequestSchema = z.object({
  consentVersion: z.literal(AGENT_CONSENT_VERSION),
});

export type AgentUsage = z.infer<typeof agentUsageSchema>;
export type AgentStatus = z.infer<typeof agentStatusSchema>;
export type AgentActivationRequest = z.infer<typeof agentActivationRequestSchema>;

// ---------- What a message shows besides its text (AGT-02, 03, 06) ----------

/**
 * Amounts in the text go as `{{money:45200.00:ARS}}` so the web shows them with `pl-money` (and
 * "ocultar montos" hides them). The model is told to write them that way.
 */
export const AGENT_MONEY_TOKEN = /\{\{money:(-?\d{1,16}(?:\.\d{1,2})?):([A-Z]{3})\}\}/g;

export type AgentTextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'money'; amount: string; currency: Currency };

/** Splits a message into text and amounts; an unknown currency stays as text. */
export function splitAgentText(text: string): AgentTextSegment[] {
  const segments: AgentTextSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(AGENT_MONEY_TOKEN)) {
    const [whole, amount, currency] = match;
    const at = match.index ?? 0;
    if (!(CURRENCIES as readonly string[]).includes(currency)) continue;
    if (at > last) segments.push({ kind: 'text', text: text.slice(last, at) });
    segments.push({ kind: 'money', amount, currency: currency as Currency });
    last = at + whole.length;
  }
  if (last < text.length) segments.push({ kind: 'text', text: text.slice(last) });
  return segments;
}

export const agentCellSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), value: z.string().max(200) }),
  z.object({
    type: z.literal('money'),
    amount: z.string().regex(/^-?\d{1,16}(\.\d{1,2})?$/),
    currency: currencySchema,
  }),
  z.object({ type: z.literal('date'), value: localDateSchema }),
]);

/** Screens the agent can take the person to (AGT-03): only paths of the app area. */
export const agentPathSchema = z
  .string()
  .regex(/^\/app(\/[a-z0-9-]+)*$/, 'Solo pantallas de la app')
  .max(120);

export const agentBlockSchema = z.discriminatedUnion('kind', [
  /** Long lists as a table, not as text (AGT-02). */
  z.object({
    kind: z.literal('table'),
    title: z.string().max(80).nullable(),
    columns: z
      .array(z.object({ label: z.string().max(40), align: z.enum(['start', 'end']) }))
      .min(1)
      .max(6),
    rows: z.array(z.array(agentCellSchema).min(1).max(6)).max(60),
  }),
  /** A button that takes to a screen (AGT-03). */
  z.object({ kind: z.literal('link'), label: z.string().max(60), path: agentPathSchema }),
  /** Options to tap instead of writing (AGT-06); tapping one sends it as the next message. */
  z.object({
    kind: z.literal('choices'),
    options: z.array(z.string().trim().min(1).max(60)).min(1).max(6),
  }),
]);

export type AgentCell = z.infer<typeof agentCellSchema>;
export type AgentBlock = z.infer<typeof agentBlockSchema>;

// ---------- Proposals (AGT-04 to 06) ----------

/** What the web needs to show an item and to open its form ("Editar"). */
export const proposalItemViewSchema = z.object({
  /** "Gasto", "Consumo con tarjeta", "Transferencia", "Nueva meta"… */
  title: z.string(),
  /** The main amount, if it has one. */
  amount: z
    .object({ amount: z.string(), currency: z.enum(CURRENCIES as [Currency, ...Currency[]]) })
    .nullable(),
  /** The rest, one detail each: "Supermercado", "Visa", "3 cuotas", "hoy". */
  details: z.array(z.string()),
  /** An income or expense without a category cannot be confirmed (AGT-06). */
  missingCategory: z.boolean(),
  /** The kind of category it takes, for the one to choose (only new incomes, expenses and charges). */
  categoryKind: z.enum(['EXPENSE', 'INCOME']).nullable(),
  /** "Editar" opens the quick entry with this draft (only new incomes, expenses and charges). */
  draft: z
    .object({
      type: z.enum(['EXPENSE', 'INCOME']),
      amount: z.string(),
      currency: z.enum(CURRENCIES as [Currency, ...Currency[]]),
      source: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('ACCOUNT'), id: uuidSchema }),
        z.object({ kind: z.literal('CARD'), id: uuidSchema }),
      ]),
      pocketId: uuidSchema.nullable(),
      installments: z.number().int(),
      date: localDateSchema,
      description: z.string(),
      categoryId: uuidSchema.nullable(),
    })
    .nullable(),
  /** The data it touches, so the web reloads it after confirming or undoing. */
  affects: z.array(z.string()),
});

export const proposalItemStatusSchema = z.enum(['PENDING', 'DONE', 'FAILED', 'EDITED']);

export const proposalItemSchema = z.object({
  id: uuidSchema,
  tool: z.string(),
  checked: z.boolean(),
  status: proposalItemStatusSchema,
  view: proposalItemViewSchema,
  /** Why it failed when confirming (AGT-04: nothing was created). */
  error: z.string().nullable(),
});

export const proposalStatusSchema = z.enum(['OPEN', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'UNDONE']);

export const agentProposalSchema = z.object({
  id: uuidSchema,
  status: proposalStatusSchema,
  items: z.array(proposalItemSchema),
  expiresAt: z.string(),
  confirmedAt: z.string().nullable(),
  /** Until when "Deshacer" works; null when it cannot be undone. */
  undoUntil: z.string().nullable(),
});

/** POST /agent/proposals/:id/confirm: the checked items (AGT-05). */
export const confirmProposalRequestSchema = z.object({
  itemIds: z.array(uuidSchema).min(1, 'Marcá al menos uno'),
});

/** PATCH /agent/proposals/:id/items/:itemId: mark it, change its category or say it was edited. */
export const updateProposalItemRequestSchema = z
  .object({
    checked: z.boolean(),
    categoryId: uuidSchema,
    /** Saved from its form ("Editar"): it no longer goes with the proposal. */
    edited: z.literal(true),
  })
  .partial();

export const proposalItemParamSchema = z.object({ id: uuidSchema, itemId: uuidSchema });

export type ProposalItemView = z.infer<typeof proposalItemViewSchema>;
export type ProposalItem = z.infer<typeof proposalItemSchema>;
export type AgentProposal = z.infer<typeof agentProposalSchema>;
export type ConfirmProposalRequest = z.infer<typeof confirmProposalRequestSchema>;
export type UpdateProposalItemRequest = z.infer<typeof updateProposalItemRequestSchema>;

// ---------- Conversations and messages (AGT-01, AGT-09) ----------

export const agentMessageSchema = z.object({
  id: uuidSchema,
  role: z.enum(['USER', 'ASSISTANT']),
  content: z.string(),
  blocks: z.array(agentBlockSchema),
  /** AGT-04: the proposal this answer made, if any. */
  proposal: agentProposalSchema.nullable(),
  createdAt: z.string(),
});

export const agentConversationSummarySchema = z.object({
  id: uuidSchema,
  title: z.string(),
  lastMessageAt: z.string(),
  createdAt: z.string(),
});

export const agentConversationSchema = agentConversationSummarySchema.extend({
  messages: z.array(agentMessageSchema),
});

/** `:id` of POST /agent/conversations/:id/messages: an existing conversation or `new`. */
export const agentConversationParamSchema = z.object({
  id: z.union([uuidSchema, z.literal('new')]),
});

export const agentSendRequestSchema = z.object({
  text: z.string().trim().min(1, 'Escribí algo').max(2000, 'Usá hasta 2000 letras'),
});

/** The server-sent events of a message, in order: conversation, status/text..., message or error. */
export const agentStreamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('conversation'), id: uuidSchema, title: z.string() }),
  /** A tool started (the web shows "Buscando movimientos…"). */
  z.object({ type: z.literal('status'), tool: z.string() }),
  /** Part of the answer's text. */
  z.object({ type: z.literal('text'), delta: z.string() }),
  /** The answer, complete and saved. */
  z.object({ type: z.literal('message'), message: agentMessageSchema }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    detail: z.string(),
  }),
]);

export type AgentMessage = z.infer<typeof agentMessageSchema>;
export type AgentConversationSummary = z.infer<typeof agentConversationSummarySchema>;
export type AgentConversation = z.infer<typeof agentConversationSchema>;
export type AgentSendRequest = z.infer<typeof agentSendRequestSchema>;
export type AgentStreamEvent = z.infer<typeof agentStreamEventSchema>;

/** Parses the `data:` lines of a server-sent events text (the web reads it as it arrives). */
export function parseAgentStream(text: string): { events: AgentStreamEvent[]; rest: string } {
  const events: AgentStreamEvent[] = [];
  const chunks = text.split('\n\n');
  const rest = chunks.pop() ?? '';
  for (const chunk of chunks) {
    const data = chunk
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => line.slice(6))
      .join('\n');
    if (!data) continue;
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      continue;
    }
    const parsed = agentStreamEventSchema.safeParse(json);
    if (parsed.success) events.push(parsed.data);
  }
  return { events, rest };
}
