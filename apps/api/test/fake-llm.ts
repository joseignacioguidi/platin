import type {
  LlmChatEvent,
  LlmChatRequest,
  LlmClient,
  LlmExtractRequest,
  LlmExtractResult,
} from '../src/agent/llm/llm-client';
import { LlmUnavailableError } from '../src/agent/llm/llm-client';

/** One answer of the model: text and, optionally, tool calls. */
export interface ScriptedTurn {
  text?: string;
  tools?: { name: string; args: unknown }[];
  /** Simulates a provider failure. */
  fail?: boolean;
}

/**
 * A model that answers from a script, in order (the real provider is never called in tests).
 * Each `chat` takes the next turn; `extract` takes the next queued answer.
 */
export class ScriptedLlmClient implements LlmClient {
  readonly provider = 'Proveedor de prueba';
  readonly chats: LlmChatRequest[] = [];
  readonly extracts: LlmExtractRequest[] = [];
  private turns: ScriptedTurn[] = [];
  private extractions: unknown[] = [];
  private calls = 0;

  script(...turns: ScriptedTurn[]): this {
    this.turns.push(...turns);
    return this;
  }

  answerExtract(...answers: unknown[]): this {
    this.extractions.push(...answers);
    return this;
  }

  reset(): void {
    this.turns = [];
    this.extractions = [];
    this.chats.length = 0;
    this.extracts.length = 0;
  }

  async *chat(request: LlmChatRequest): AsyncIterable<LlmChatEvent> {
    // A copy: the service keeps adding to the same array.
    this.chats.push({ ...request, messages: [...request.messages] });
    const turn = this.turns.shift() ?? { text: 'Listo.' };
    if (turn.fail) throw new LlmUnavailableError('scripted failure');
    const text = turn.text ?? '';
    // Two chunks, like a real stream.
    const half = Math.ceil(text.length / 2);
    if (text) {
      yield { type: 'text', delta: text.slice(0, half) };
      if (text.length > half) yield { type: 'text', delta: text.slice(half) };
    }
    yield {
      type: 'done',
      content: text,
      toolCalls: (turn.tools ?? []).map((tool) => ({
        id: `call_${++this.calls}`,
        name: tool.name,
        arguments: typeof tool.args === 'string' ? tool.args : JSON.stringify(tool.args),
      })),
      usage: { inputTokens: 100, outputTokens: 20 },
    };
  }

  async extract(request: LlmExtractRequest): Promise<LlmExtractResult> {
    this.extracts.push(request);
    if (!this.extractions.length) throw new LlmUnavailableError('no scripted extraction');
    return { data: this.extractions.shift(), usage: { inputTokens: 500, outputTokens: 200 } };
  }
}

/** The events of a server-sent events body. */
export function sseEvents(body: string): { type: string; [key: string]: unknown }[] {
  return body
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)));
}
