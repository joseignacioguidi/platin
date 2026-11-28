import { agentLines } from './agent-text';

describe('agentLines', () => {
  it('splits paragraphs and items, with bold and amounts', () => {
    expect(
      agentLines('Tenés **dos** fijos:\n- Alquiler {{money:350000.00:ARS}}\n\n2. Netflix'),
    ).toEqual([
      {
        kind: 'paragraph',
        parts: [
          { kind: 'text', text: 'Tenés ', bold: false },
          { kind: 'text', text: 'dos', bold: true },
          { kind: 'text', text: ' fijos:', bold: false },
        ],
      },
      {
        kind: 'item',
        parts: [
          { kind: 'text', text: 'Alquiler ', bold: false },
          { kind: 'money', amount: '350000.00', currency: 'ARS' },
        ],
      },
      { kind: 'item', parts: [{ kind: 'text', text: 'Netflix', bold: false }] },
    ]);
  });

  it('keeps markup as text: nothing becomes HTML', () => {
    expect(agentLines('<img src=x onerror=alert(1)>')).toEqual([
      { kind: 'paragraph', parts: [{ kind: 'text', text: '<img src=x onerror=alert(1)>', bold: false }] },
    ]);
  });
});
