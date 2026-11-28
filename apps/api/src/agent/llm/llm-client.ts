/**
 * What the agent needs from a language model, without naming a provider (ADR 0045). The OpenAI
 * adapter lives next to this file; the tests use a scripted one.
 */

/** A JSON Schema object, as `z.toJSONSchema` produces it. */
export type JsonSchema = Record<string, unknown>;

export interface LlmTool {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface LlmToolCall {
  id: string;
  name: string;
  /** The arguments as the model wrote them (JSON text, maybe invalid). */
  arguments: string;
}

/** A file sent with a message: an image, or a PDF without text (IMP-01). */
export interface LlmAttachment {
  kind: 'image' | 'pdf';
  mimeType: string;
  fileName: string;
  data: Buffer;
}

export type LlmMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string; attachments?: LlmAttachment[] }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; content: string };

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmChatRequest {
  model: string;
  messages: LlmMessage[];
  tools: LlmTool[];
}

/** While the answer is written: text as it comes, then the whole turn. */
export type LlmChatEvent =
  | { type: 'text'; delta: string }
  | { type: 'done'; content: string; toolCalls: LlmToolCall[]; usage: LlmUsage };

export interface LlmExtractRequest {
  model: string;
  system: string;
  user: string;
  attachments?: LlmAttachment[];
  /** Name and schema of the structured answer. */
  schemaName: string;
  schema: JsonSchema;
}

export interface LlmExtractResult {
  /** The parsed JSON; the caller validates it with Zod. */
  data: unknown;
  usage: LlmUsage;
}

export interface LlmClient {
  /** Who receives the data, for the consent screen (AGT-07). */
  readonly provider: string;
  chat(request: LlmChatRequest): AsyncIterable<LlmChatEvent>;
  /** One answer that follows a JSON Schema (statements and column mappings). */
  extract(request: LlmExtractRequest): Promise<LlmExtractResult>;
}

/** Nest token of the client; `null` when the agent is not configured. */
export const LLM_CLIENT = Symbol('LLM_CLIENT');

/** The provider failed or did not answer: the message does not count toward the limit. */
export class LlmUnavailableError extends Error {
  constructor(cause: unknown) {
    super('The AI provider did not answer', { cause });
  }
}
