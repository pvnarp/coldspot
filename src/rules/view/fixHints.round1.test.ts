import { describe, expect, it, vi } from 'vitest';
import type { BindingIssue } from '../types';
import { hintsFor } from './fixHints';

// PR #87 fix round 1, Codex finding 5 (spec 3 task 10.1; Requirement 7, criterion 12 and the design
// guard). A code from outside the union that is also a name on Object.prototype must take the
// fallback path, not read an inherited member of the table.

const FALLBACK = { hint: 'This rule needs a fix.', fix: 'Check each cell and number of the rule.' };

describe('hintsFor with a reason that is an inherited property name', () => {
  it.each(['toString', '__proto__', 'constructor', 'hasOwnProperty', 'valueOf'])('gives the fallback for %s', (name) => {
    const onMissing = vi.fn();
    const bad = { parameter: 'watched', subject: 'S!A1', reasons: [name] } as unknown as BindingIssue;
    expect(hintsFor([bad], {}, onMissing)).toEqual([{ slotId: 'watched', ...FALLBACK }]);
    expect(onMissing).toHaveBeenCalledTimes(1);
  });
});
