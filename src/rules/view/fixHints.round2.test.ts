/**
 * Fix round 2, finding K2: `hintsFor` must not read an inherited member of `names` as a slot id.
 * Same class as round 1 finding 5 (inherited names in a table). Pure values, no engine.
 */
import { describe, expect, it } from 'vitest';
import type { BindingIssue } from '../types';
import { hintsFor } from './fixHints';

describe('hintsFor: a parameter named like an Object.prototype member', () => {
  it.each(['toString', '__proto__', 'constructor', 'hasOwnProperty', 'valueOf'])(
    'uses the parameter text as the slot id for %s, when names does not hold it',
    (parameter) => {
      const issue: BindingIssue = { parameter, subject: 'S!A1', reasons: ['empty_cell'] };
      const [hint] = hintsFor([issue], {});
      expect(typeof hint?.slotId).toBe('string');
      expect(hint?.slotId).toBe(parameter);
    },
  );

  it.each(['toString', '__proto__', 'constructor'])('keeps the .range suffix on a string slot id for %s', (parameter) => {
    const issue: BindingIssue = { parameter, subject: 'S!A1', reasons: ['min_above_max'] };
    const [hint] = hintsFor([issue], {});
    expect(hint?.slotId).toBe(`${parameter}.range`);
  });

  it('still maps an own name', () => {
    const issue: BindingIssue = { parameter: 'watched', subject: 'S!A1', reasons: ['empty_cell'] };
    expect(hintsFor([issue], { watched: 'watchedCell' })[0]?.slotId).toBe('watchedCell');
  });
});
