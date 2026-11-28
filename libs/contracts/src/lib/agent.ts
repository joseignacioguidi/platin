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
  /** The file a person's message carries (IMP-01, IMP-06). */
  z.object({ kind: z.literal('file'), fileName: z.string().max(200), uploadId: uuidSchema }),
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
  /** The category it has now (IMP-02: each row lets you change it). */
  categoryId: uuidSchema.nullable(),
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
  /** IMP-02/07: the review table of an imported file. */
  review: z.lazy(() => agentReviewSchema).nullable(),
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

// ---------- Importing files (IMP-01 to 09) ----------

/** What the model reads from a card statement (IMP-01, "Cómo se lee"). */
export const statementExtractSchema = z.object({
  bank: z.string().nullable(),
  /** The last 4 digits of the card, to find it (`CreditCard.last4`). */
  last4: z.string().regex(/^\d{4}$/).nullable(),
  closingDate: localDateSchema.nullable(),
  dueDate: localDateSchema.nullable(),
  /** What the bank says to pay, per currency. */
  totals: z.array(z.object({ currency: z.enum(['ARS', 'USD']), amount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/) })),
  lines: z
    .array(
      z.object({
        date: localDateSchema.nullable(),
        description: z.string().max(120),
        /** Always positive; `credit` marks a bonus or a refund. */
        amount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/),
        currency: z.enum(['ARS', 'USD']),
        credit: z.boolean(),
        installment: z
          .object({ number: z.number().int().min(1), count: z.number().int().min(1).max(60) })
          .nullable(),
        kind: z.enum(['CHARGE', 'ADJUSTMENT', 'PAYMENT']),
        /** The category it suggests among the person's ones (by name). */
        categoryName: z.string().max(40).nullable(),
      }),
    )
    .max(400),
});
export type StatementExtract = z.infer<typeof statementExtractSchema>;

/** POST /agent/uploads: the file is kept encrypted until it is imported (24 hours at most). */
export const agentUploadSchema = z.object({
  id: uuidSchema,
  kind: z.enum(['STATEMENT', 'HOLDINGS']),
  fileName: z.string(),
  size: z.number().int(),
});
export type AgentUpload = z.infer<typeof agentUploadSchema>;

const moneySchema = z.object({
  amount: z.string(),
  currency: z.enum(CURRENCIES as [Currency, ...Currency[]]),
});

/** IMP-02: a line of the statement and what platin found for it. */
export const statementReviewLineSchema = z.object({
  date: localDateSchema.nullable(),
  description: z.string(),
  amount: moneySchema,
  credit: z.boolean(),
  installment: z.object({ number: z.number().int(), count: z.number().int() }).nullable(),
  status: z.enum(['NEW', 'ALREADY_LOADED', 'REVIEW', 'ADJUSTMENT', 'PAYMENT']),
  /** For REVIEW: DATE_OUTSIDE_WINDOW, SEVERAL_CANDIDATES or OTHER_AMOUNT. */
  reason: z.string().nullable(),
  /** The charge of platin it corresponds to (ALREADY_LOADED) or may correspond to (REVIEW). */
  matched: z.object({ description: z.string(), date: localDateSchema }).nullable(),
  /** The proposal item that creates it, when it is new or to review. */
  itemId: uuidSchema.nullable(),
});

export const statementReviewSchema = z.object({
  kind: z.literal('STATEMENT'),
  cardName: z.string(),
  closingDate: localDateSchema,
  /** The checksum per currency: lines (charges + adjustments) against the bank's total. */
  checksum: z.object({
    ok: z.boolean(),
    byCurrency: z.array(
      z.object({ currency: z.enum(['ARS', 'USD']), lines: z.string(), bank: z.string(), ok: z.boolean() }),
    ),
  }),
  lines: z.array(statementReviewLineSchema),
  /** IMP-04: the item that closes the statement with the bank's totals, if offered. */
  closeItemId: uuidSchema.nullable(),
});

/** IMP-06: how the files model says to read a broker's file (only column names). */
export const holdingsMappingSchema = z.object({
  fileType: z.enum(['HOLDINGS', 'OPERATIONS']),
  /** The sheet of an Excel file (null for a CSV). */
  sheet: z.string().max(100).nullable(),
  /** 0-based row of the headers. */
  headerRow: z.number().int().min(0).max(50),
  columns: z.object({
    ticker: z.string().max(100).nullable(),
    description: z.string().max(100).nullable(),
    type: z.string().max(100).nullable(),
    quantity: z.string().max(100),
    price: z.string().max(100).nullable(),
    value: z.string().max(100).nullable(),
    currency: z.string().max(100).nullable(),
    cost: z.string().max(100).nullable(),
  }),
  numberFormat: z.enum(['COMMA_DECIMAL', 'DOT_DECIMAL']),
});
export type HoldingsMappingDto = z.infer<typeof holdingsMappingSchema>;

/** IMP-07: an instrument of the file and what platin proposes for it. */
export const holdingsReviewRowSchema = z.object({
  ticker: z.string().nullable(),
  description: z.string().nullable(),
  quantity: z.string(),
  value: moneySchema.nullable(),
  status: z.enum(['NEW', 'ADJUST', 'SAME', 'UNRECOGNIZED', 'REVIEW']),
  /** The instrument of the catalog it is. */
  instrument: z.string().nullable(),
  /** The units platin has now (ADJUST, SAME). */
  current: z.string().nullable(),
  /** What it does not know (REVIEW: two investments linked to it, two instruments…). */
  reason: z.string().nullable(),
  itemId: uuidSchema.nullable(),
});

export const holdingsReviewSchema = z.object({
  kind: z.literal('HOLDINGS'),
  fileName: z.string(),
  /** Where the new investments go. */
  accountName: z.string().nullable(),
  /** SAVED: a mapping already known for this format, without calling the model. */
  mapping: z.enum(['SAVED', 'MODEL']),
  /** Rows that were not instruments (totals, subtotals). */
  skipped: z.number().int(),
  rows: z.array(holdingsReviewRowSchema),
});

export const agentReviewSchema = z.discriminatedUnion('kind', [
  statementReviewSchema,
  holdingsReviewSchema,
]);
export type HoldingsReviewRow = z.infer<typeof holdingsReviewRowSchema>;
export type HoldingsReview = z.infer<typeof holdingsReviewSchema>;
export type StatementReviewLine = z.infer<typeof statementReviewLineSchema>;
export type StatementReview = z.infer<typeof statementReviewSchema>;
export type AgentReview = z.infer<typeof agentReviewSchema>;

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
  /** A file uploaded with POST /agent/uploads (IMP-01, IMP-06). */
  uploadId: uuidSchema.optional(),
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
