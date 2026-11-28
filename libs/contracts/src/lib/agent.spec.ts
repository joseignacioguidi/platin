import { describe, expect, it } from 'vitest';
import { agentBlockSchema, parseAgentStream, splitAgentText } from './agent';

describe('splitAgentText', () => {
  it('turns money tokens into amounts and keeps the rest as text', () => {
    expect(splitAgentText('Te quedan {{money:106062.50:ARS}} libres y {{money:120:USD}}.')).toEqual([
      { kind: 'text', text: 'Te quedan ' },
      { kind: 'money', amount: '106062.50', currency: 'ARS' },
      { kind: 'text', text: ' libres y ' },
      { kind: 'money', amount: '120', currency: 'USD' },
      { kind: 'text', text: '.' },
    ]);
  });

  it('leaves an unknown currency as text', () => {
    expect(splitAgentText('{{money:10:XYZ}}')).toEqual([{ kind: 'text', text: '{{money:10:XYZ}}' }]);
  });

  it('a text without amounts is one segment', () => {
    expect(splitAgentText('Hola')).toEqual([{ kind: 'text', text: 'Hola' }]);
  });
});

describe('parseAgentStream', () => {
  it('parses complete events and keeps the incomplete rest', () => {
    const text =
      'data: {"type":"status","tool":"proximos_compromisos"}\n\n' +
      'data: {"type":"text","delta":"Hola"}\n\n' +
      'data: {"type":"te';
    const { events, rest } = parseAgentStream(text);
    expect(events).toEqual([
      { type: 'status', tool: 'proximos_compromisos' },
      { type: 'text', delta: 'Hola' },
    ]);
    expect(rest).toBe('data: {"type":"te');
  });

  it('skips broken or unknown events', () => {
    const { events } = parseAgentStream('data: {nope\n\ndata: {"type":"other"}\n\n');
    expect(events).toEqual([]);
  });
});

describe('agentBlockSchema', () => {
  it('a link only goes to app screens', () => {
    expect(agentBlockSchema.safeParse({ kind: 'link', label: 'Ir', path: '/app/fijos' }).success).toBe(
      true,
    );
    expect(
      agentBlockSchema.safeParse({ kind: 'link', label: 'Ir', path: 'https://evil.example' }).success,
    ).toBe(false);
    expect(agentBlockSchema.safeParse({ kind: 'link', label: 'Ir', path: '/admin' }).success).toBe(
      false,
    );
  });
});
