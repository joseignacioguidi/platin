import { describe, expect, it } from 'vitest';
import { proposalUndoable } from './agent-proposals';

const at = (iso: string) => new Date(iso);
const confirmed = at('2026-12-01T15:00:00Z');

describe('proposalUndoable (AGT-04)', () => {
  it('created movements can be undone within 5 minutes', () => {
    const results = [
      { type: 'TRANSACTION' as const, id: 'a' },
      { type: 'CHARGE' as const, id: 'b' },
    ];
    expect(proposalUndoable(results, confirmed, at('2026-12-01T15:04:59Z'))).toBe(true);
    expect(proposalUndoable(results, confirmed, at('2026-12-01T15:05:00Z'))).toBe(true);
    expect(proposalUndoable(results, confirmed, at('2026-12-01T15:05:01Z'))).toBe(false);
  });

  it('an edit, a payment or a new account cannot be undone', () => {
    const now = at('2026-12-01T15:01:00Z');
    expect(proposalUndoable([{ type: 'CHANGE', id: 'a' }], confirmed, now)).toBe(false);
    expect(
      proposalUndoable(
        [
          { type: 'TRANSACTION', id: 'a' },
          { type: 'ACCOUNT', id: 'b' },
        ],
        confirmed,
        now,
      ),
    ).toBe(false);
  });

  it('nothing created, nothing to undo', () => {
    expect(proposalUndoable([], confirmed, confirmed)).toBe(false);
  });
});
