import type { AgentBlock, AgentReview, ProposalItemView } from '@platin/contracts';
import type { AgentResult, LocalDate } from '@platin/domain';
import type { Prisma } from '../../generated/prisma/client';
import { z } from 'zod';
import type { LlmTool } from '../llm/llm-client';

/** What a tool knows about the turn it runs in. `userId` always comes from the session. */
export interface ToolContext {
  userId: string;
  conversationId: string;
  today: LocalDate;
  /** Ids the read tools returned in this conversation (actions only accept these). */
  knownIds: Set<string>;
  /** Tables, links and choices the answer will show. */
  blocks: AgentBlock[];
  /** The items the action tools added in this turn (AGT-04, 05). */
  items: DraftItem[];
  /** IMP-02/07: the review table of a file imported in this turn. */
  review: AgentReview | null;
  /** The file that review comes from. */
  uploadId: string | null;
}

/** An item prepared by an action tool: what to run when confirming and how to show it. */
export interface PreparedAction {
  /** JSON saved with the proposal and given back to `execute`. */
  input: unknown;
  view: ProposalItemView;
}

export interface DraftItem extends PreparedAction {
  id: string;
  tool: string;
  /** Unchecked from the start ("Para revisar"); by default, checked unless it lacks a category. */
  checked?: boolean;
}

/** Read tools run at once and their result goes back to the model. */
export interface ReadTool<S extends z.ZodType = z.ZodType> {
  kind: 'read';
  name: string;
  description: string;
  input: S;
  run(context: ToolContext, input: z.output<S>): Promise<unknown>;
}

/** Presentation tools add a block to the answer (tables, a link, options to tap). */
export interface UiTool<S extends z.ZodType = z.ZodType> {
  kind: 'ui';
  name: string;
  description: string;
  input: S;
  run(context: ToolContext, input: z.output<S>): AgentBlock;
}

/**
 * Action tools never write when the model calls them (AGT-04): `prepare` checks the data and
 * describes the item; `execute` runs it when the person confirms, inside the proposal's
 * transaction, and says what it created.
 */
export interface ActionTool<S extends z.ZodType = z.ZodType> {
  kind: 'action';
  name: string;
  description: string;
  input: S;
  prepare(context: ToolContext, input: z.output<S>): Promise<PreparedAction>;
  execute(tx: Prisma.TransactionClient, userId: string, input: unknown): Promise<AgentResult[]>;
}

export type AgentTool = ReadTool | UiTool | ActionTool;

export function actionTool<S extends z.ZodType>(tool: Omit<ActionTool<S>, 'kind'>): ActionTool {
  return { kind: 'action', ...tool } as unknown as ActionTool;
}

export function readTool<S extends z.ZodType>(tool: Omit<ReadTool<S>, 'kind'>): ReadTool {
  return { kind: 'read', ...tool } as unknown as ReadTool;
}

export function uiTool<S extends z.ZodType>(tool: Omit<UiTool<S>, 'kind'>): UiTool {
  return { kind: 'ui', ...tool } as unknown as UiTool;
}

function jsonSchemaOf(tool: AgentTool): Record<string, unknown> {
  const schema = z.toJSONSchema(tool.input, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  delete schema['$schema'];
  return schema;
}

/**
 * Providers want an object at the root of a tool's parameters. A tool whose input is a union
 * (one shape per action) is wrapped as `{ input: … }`, and `toolArguments` unwraps it.
 */
function isWrapped(schema: Record<string, unknown>): boolean {
  return schema['type'] !== 'object';
}

/** The tool as the model sees it: its JSON Schema comes from the Zod input. */
export function toLlmTool(tool: AgentTool): LlmTool {
  const schema = jsonSchemaOf(tool);
  const parameters = isWrapped(schema)
    ? { type: 'object', properties: { input: schema }, required: ['input'] }
    : schema;
  return { name: tool.name, description: tool.description, parameters };
}

/** The arguments the model sent, as the tool's input (unwrapping `{ input: … }`). */
export function toolArguments(tool: AgentTool, args: unknown): unknown {
  if (!isWrapped(jsonSchemaOf(tool))) return args;
  return args && typeof args === 'object' && 'input' in args
    ? (args as { input: unknown }).input
    : args;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Every id in a tool result, to accept it later in an action (UNKNOWN_REFERENCE). */
export function idsIn(text: string): string[] {
  return [...new Set((text.match(UUID) ?? []).map((id) => id.toLowerCase()))];
}
