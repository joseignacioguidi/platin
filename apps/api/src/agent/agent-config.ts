import { AppConfig } from '../config/app-config';
import { OpenAiLlmClient } from './llm/openai-llm-client';
import type { LlmClient } from './llm/llm-client';

/** The models the agent uses; both come from the environment (ADR 0045). */
export class AgentConfig {
  constructor(
    readonly chatModel: string,
    readonly filesModel: string,
  ) {}
}

export function agentConfigFrom(config: AppConfig): AgentConfig {
  return new AgentConfig(config.env.AGENT_CHAT_MODEL ?? '', config.env.AGENT_FILES_MODEL ?? '');
}

/** The real client, or `null` without a key: then the agent does not exist (AGENT_UNAVAILABLE). */
export function llmClientFrom(config: AppConfig): LlmClient | null {
  const {
    AGENT_LLM_API_KEY: apiKey,
    AGENT_LLM_BASE_URL: baseURL,
    AGENT_CHAT_REASONING_EFFORT: chatReasoningEffort,
  } = config.env;
  return apiKey ? new OpenAiLlmClient({ apiKey, baseURL, chatReasoningEffort }) : null;
}
