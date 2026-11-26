import { describe, expect, it } from 'vitest';
import { noNumberFormats } from '../number/source';
import type { ResolvedBinding } from '../types';
import { ruleSentence } from './ruleSentence';

// PR #44 review round 1, should fix 2: the task 7.2 Resort fixtures put the watched cell and the
// block on one sheet, so a sentence that took the block's sheet from the watched cell would pass.
describe('PR #44 review round 1, should fix 2: the Sort_Block is named on its own sheet', () => {
  it('quotes the block sheet, not the watched sheet, for a valid 2 by 2 block', () => {
    const b: ResolvedBinding = {
      kind: 'resort',
      watched: { sheet: 'Sheet1', address: 'E12' },
      block: {
        sheet: "O'Brien Data",
        topLeft: 'A2',
        bottomRight: 'B3',
        rows: 2,
        cols: 2,
        cells: ['A2', 'B2', 'A3', 'B3'].map((address) => ({ sheet: "O'Brien Data", address })),
        loads: [
          { type: 'number', value: 1 },
          { type: 'text', value: 'x' },
          { type: 'boolean', value: true },
          { type: 'number', value: 2 },
        ],
      },
    };
    expect(ruleSentence(b, noNumberFormats)).toBe(
      "Sheet1!E12 should stay the same when the rows of 'O''Brien Data'!A2:B3 are re-sorted.",
    );
  });
});
