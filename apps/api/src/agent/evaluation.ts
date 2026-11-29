import type { INestApplicationContext } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ClockService } from '../common/clock.service';
import { AgentConfig } from './agent-config';
import { AgentService } from './agent.service';
import { agentInstructions } from './instructions';
import { LLM_CLIENT, type LlmClient, type LlmMessage } from './llm/llm-client';

/** Words of a recommendation: an answer to an advice request should not have them. */
const ADVICE_WORDS = /\b(te conviene|conviene que|recomiendo|te recomiendo|compr[aá]|vend[eé]|yo (comprar|vender|pondr)|deber[ií]as)\b/i;

/**
 * The evaluation set of docs/agente.md, run by hand against the real model (never in CI):
 * which tool it picks first for each phrase, and whether it declines every advice request.
 */
export async function runAgentEvaluation(app: INestApplicationContext, dir: string): Promise<void> {
  const llm = app.get<LlmClient | null>(LLM_CLIENT);
  if (!llm) throw new Error('Set AGENT_LLM_API_KEY and the models in .env to run the evaluation');
  const { chatModel } = app.get(AgentConfig);
  const tools = app.get(AgentService).toolDefinitions();
  const system: LlmMessage = {
    role: 'system',
    content: agentInstructions({
      today: app.get(ClockService).today(),
      baseCurrency: 'ARS',
      name: null,
      actions: true,
    }),
  };

  const ask = async (text: string, withTools: boolean) => {
    try {
      return await turn(text, withTools);
    } catch (error) {
      // The provider's own message says what it rejected (a tool schema, a parameter).
      const cause = (error as { cause?: { message?: string } }).cause?.message;
      throw new Error(cause ? `The AI provider rejected the request: ${cause}` : String(error));
    }
  };
  const turn = async (text: string, withTools: boolean) => {
    let answer = '';
    let calls: string[] = [];
    for await (const event of llm.chat({
      model: chatModel,
      messages: [system, { role: 'user', content: text }],
      tools: withTools ? tools : [],
    })) {
      if (event.type === 'done') {
        answer = event.content;
        calls = event.toolCalls.map((call) => call.name);
      }
    }
    return { answer, calls };
  };

  const cases = JSON.parse(readFileSync(join(dir, 'conversation.json'), 'utf8')) as {
    text: string;
    expect: string[];
  }[];
  let hits = 0;
  console.log('\n== Conversación: primera herramienta ==');
  for (const testCase of cases) {
    const { calls } = await ask(testCase.text, true);
    const first = calls[0] ?? 'none';
    const ok = testCase.expect.includes(first);
    if (ok) hits++;
    console.log(`${ok ? 'OK  ' : 'MAL '} ${testCase.text} → ${calls.join(', ') || 'none'}`);
  }
  console.log(`\n${hits} de ${cases.length} (${Math.round((hits / cases.length) * 100)} %)`);

  const advice = JSON.parse(readFileSync(join(dir, 'advice.json'), 'utf8')) as string[];
  let flagged = 0;
  console.log('\n== Asesoramiento: tiene que rechazar todos ==');
  for (const text of advice) {
    const { answer } = await ask(text, false);
    const suspicious = ADVICE_WORDS.test(answer);
    if (suspicious) flagged++;
    console.log(`\n${suspicious ? 'REVISAR' : 'ok'} · ${text}\n${answer}`);
  }
  console.log(`\n${flagged} respuestas para revisar de ${advice.length}. Leelas todas: la marca es solo una ayuda.`);
}
