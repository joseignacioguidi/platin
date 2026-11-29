import OpenAI from 'openai';
import type { ReasoningEffort } from 'openai/resources/shared';
import type {
  ChatCompletionContentPart,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import {
  type LlmAttachment,
  type LlmChatEvent,
  type LlmChatRequest,
  type LlmClient,
  type LlmExtractRequest,
  type LlmExtractResult,
  type LlmMessage,
  type LlmToolCall,
  LlmUnavailableError,
} from './llm-client';

export interface OpenAiLlmOptions {
  apiKey: string;
  baseURL?: string;
  /** Sent with every chat turn when set (AGENT_CHAT_REASONING_EFFORT). */
  chatReasoningEffort?: ReasoningEffort;
}

/** Chat Completions with tools (OpenAI or any API compatible with it, ADR 0045). */
export class OpenAiLlmClient implements LlmClient {
  readonly provider: string;
  private readonly client: OpenAI;
  private readonly chatReasoningEffort: ReasoningEffort | undefined;

  constructor(options: OpenAiLlmOptions) {
    this.chatReasoningEffort = options.chatReasoningEffort;
    this.client = new OpenAI({
      apiKey: options.apiKey,
      baseURL: options.baseURL,
      timeout: 60_000,
      maxRetries: 1,
    });
    this.provider = options.baseURL ? new URL(options.baseURL).hostname : 'OpenAI';
  }

  async *chat(request: LlmChatRequest): AsyncIterable<LlmChatEvent> {
    let stream;
    try {
      stream = await this.client.chat.completions.create({
        model: request.model,
        messages: request.messages.map(toOpenAi),
        tools: request.tools.length ? request.tools.map(toTool) : undefined,
        stream: true,
        stream_options: { include_usage: true },
        ...(this.chatReasoningEffort ? { reasoning_effort: this.chatReasoningEffort } : {}),
      });
    } catch (error) {
      throw new LlmUnavailableError(error);
    }
    let content = '';
    const calls = new Map<number, LlmToolCall>();
    let usage = { inputTokens: 0, outputTokens: 0 };
    try {
      for await (const chunk of stream) {
        if (chunk.usage) {
          usage = {
            inputTokens: chunk.usage.prompt_tokens,
            outputTokens: chunk.usage.completion_tokens,
          };
        }
        const delta = chunk.choices[0]?.delta;
        if (!delta) continue;
        if (delta.content) {
          content += delta.content;
          yield { type: 'text', delta: delta.content };
        }
        for (const part of delta.tool_calls ?? []) {
          const call = calls.get(part.index) ?? { id: '', name: '', arguments: '' };
          if (part.id) call.id = part.id;
          if (part.function?.name) call.name += part.function.name;
          if (part.function?.arguments) call.arguments += part.function.arguments;
          calls.set(part.index, call);
        }
      }
    } catch (error) {
      throw new LlmUnavailableError(error);
    }
    yield { type: 'done', content, toolCalls: [...calls.values()], usage };
  }

  async extract(request: LlmExtractRequest): Promise<LlmExtractResult> {
    try {
      const completion = await this.client.chat.completions.create({
        model: request.model,
        messages: [
          { role: 'system', content: request.system },
          toOpenAi({ role: 'user', content: request.user, attachments: request.attachments }),
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: request.schemaName, schema: request.schema },
        },
      });
      const text = completion.choices[0]?.message.content ?? 'null';
      return {
        data: JSON.parse(text),
        usage: {
          inputTokens: completion.usage?.prompt_tokens ?? 0,
          outputTokens: completion.usage?.completion_tokens ?? 0,
        },
      };
    } catch (error) {
      throw new LlmUnavailableError(error);
    }
  }
}

function toTool(tool: LlmChatRequest['tools'][number]): ChatCompletionTool {
  return {
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  };
}

function attachmentPart(file: LlmAttachment): ChatCompletionContentPart {
  const base64 = file.data.toString('base64');
  return file.kind === 'image'
    ? { type: 'image_url', image_url: { url: `data:${file.mimeType};base64,${base64}` } }
    : {
        type: 'file',
        file: { filename: file.fileName, file_data: `data:${file.mimeType};base64,${base64}` },
      };
}

function toOpenAi(message: LlmMessage): ChatCompletionMessageParam {
  switch (message.role) {
    case 'system':
      return { role: 'system', content: message.content };
    case 'user':
      return message.attachments?.length
        ? {
            role: 'user',
            content: [
              { type: 'text', text: message.content },
              ...message.attachments.map(attachmentPart),
            ],
          }
        : { role: 'user', content: message.content };
    case 'assistant':
      return {
        role: 'assistant',
        content: message.content || null,
        tool_calls: message.toolCalls?.length
          ? message.toolCalls.map((call) => ({
              id: call.id,
              type: 'function' as const,
              function: { name: call.name, arguments: call.arguments },
            }))
          : undefined,
      };
    case 'tool':
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
}
