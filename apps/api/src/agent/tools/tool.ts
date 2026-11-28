import type { AgentBlock } from '@platin/contracts';
import type { LocalDate } from '@platin/domain';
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

export type AgentTool = ReadTool | UiTool;

export function readTool<S extends z.ZodType>(tool: Omit<ReadTool<S>, 'kind'>): ReadTool {
  return { kind: 'read', ...tool } as unknown as ReadTool;
}

export function uiTool<S extends z.ZodType>(tool: Omit<UiTool<S>, 'kind'>): UiTool {
  return { kind: 'ui', ...tool } as unknown as UiTool;
}

/** The tool as the model sees it: its JSON Schema comes from the Zod input. */
export function toLlmTool(tool: AgentTool): LlmTool {
  const schema = z.toJSONSchema(tool.input, { io: 'input', unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  delete schema['$schema'];
  return { name: tool.name, description: tool.description, parameters: schema };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Every id in a tool result, to accept it later in an action (UNKNOWN_REFERENCE). */
export function idsIn(text: string): string[] {
  return [...new Set((text.match(UUID) ?? []).map((id) => id.toLowerCase()))];
}
