import { splitAgentText } from '@platin/contracts';
import type { Currency } from '@platin/domain';

export type AgentPart =
  | { kind: 'text'; text: string; bold: boolean }
  | { kind: 'money'; amount: string; currency: Currency };

export interface AgentLine {
  kind: 'paragraph' | 'item';
  parts: AgentPart[];
}

/**
 * The few formats the agent writes: paragraphs, "- " items and **bold**, with its amounts as
 * `pl-money` (they respect "ocultar montos"). Nothing becomes HTML.
 */
export function agentLines(text: string): AgentLine[] {
  const lines: AgentLine[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const item = /^([-*•]|\d+[.)])\s+/.exec(line);
    lines.push({
      kind: item ? 'item' : 'paragraph',
      parts: parts(item ? line.slice(item[0].length) : line),
    });
  }
  return lines;
}

function parts(line: string): AgentPart[] {
  const result: AgentPart[] = [];
  for (const segment of splitAgentText(line)) {
    if (segment.kind === 'money') {
      result.push(segment);
      continue;
    }
    segment.text.split('**').forEach((text, index) => {
      if (text) result.push({ kind: 'text', text, bold: index % 2 === 1 });
    });
  }
  return result;
}
