import { describe, expect, it } from 'vitest';
import { hintsFor } from './fixHints';

// Task 19.1 (review round 3, finding 1): an empty field is written as the sheet and a bang with no
// address ("Tracker!"). The hint says the field is empty, in the words of its role, instead of
// "Tracker! is not an address". A typed text that is not an address keeps its old hint.
// Limit: pure function over literal issues.

const NAMES: Readonly<Record<string, string>> = {};

describe('Fix_Hints for an empty field (finding 1)', () => {
  it('says an empty address is empty, and does not name the bare sheet', () => {
    const [hint] = hintsFor([{ parameter: 'watched', subject: 'Tracker!', reasons: ['invalid_address'] }], NAMES);
    expect(hint?.hint).toBe('The watched cell is empty.');
    expect(hint?.fix).toBe('Fill in the cell address.');
    expect(hint?.hint).not.toContain('Tracker!');
    expect(hint?.hint).not.toContain('is not an address');
  });

  it('reads a camel case role as words, and a quoted sheet name the same way', () => {
    const [hint] = hintsFor([{ parameter: 'refundAmount', subject: "'My ''Sheet'!", reasons: ['invalid_address'] }], NAMES);
    expect(hint?.hint).toBe('The refund amount cell is empty.');
  });

  it('asks for the values to try with the role, not with "Tracker!"', () => {
    const [hint] = hintsFor([{ parameter: 'input', subject: 'Tracker!', reasons: ['probe_range_missing'] }], NAMES);
    expect(hint?.hint).toBe('Say which values to try for the input cell.');
    expect(hint?.fix).toBe('Fill in from, to and step.');
  });

  it('keeps the old hint for a typed address that is wrong', () => {
    const [hint] = hintsFor([{ parameter: 'watched', subject: 'Tracker!ZZZ999999', reasons: ['invalid_address'] }], NAMES);
    expect(hint?.hint).toBe('Tracker!ZZZ999999 is not an address Coldspot can read.');
  });

  it('keeps one hint for each issue, in order, with the slot of each', () => {
    const hints = hintsFor(
      [
        { parameter: 'watched', subject: 'Tracker!', reasons: ['invalid_address'] },
        { parameter: 'base', subject: 'Tracker!B2', reasons: ['empty_cell'] },
      ],
      NAMES,
    );
    expect(hints.map((h) => h.slotId)).toEqual(['watched', 'base']);
    expect(hints[1]?.hint).toBe('Tracker!B2 is empty.');
  });
});
