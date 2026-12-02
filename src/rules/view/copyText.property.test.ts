/**
 * Feature: guided-check-ui, Property 14: Copy_Text round trip
 * Validates: Requirements 13.7, 13.8
 *
 * Generator: `arbBreakingInput` over `arbCell` (sheet names that need quoting) and `arbCopyValue`.
 * Oracle: `parseCopyText(copyText(x))` equals `x`, printing again gives the same text, and a
 * separate line-by-line check against the format of criterion 7 written in this file. Shrinks to
 * the shortest text.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbBreakingInput } from '../../testing/arbBreakingInput';
import { copyText, parseCopyText } from './copyText';
import type { CopyLine } from './copyText';

// The format of criterion 7, written again here.
function referenceValue(value: number | string | boolean): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return `"${value.split('"').join('""')}"`;
}
function referenceText(blocks: readonly (readonly CopyLine[])[]): string {
  return blocks.map((b) => b.map((l) => `${l.label} = ${referenceValue(l.value)}`).join('\n')).join('\n\n');
}

describe('Feature: guided-check-ui, Property 14: Copy_Text round trip', () => {
  it('parses back to the same cells, values and order, and prints the same text again', () => {
    fc.assert(
      fc.property(arbBreakingInput, (blocks) => {
        const text = copyText(blocks);
        const parsed = parseCopyText(text);
        expect(parsed).toEqual(blocks);
        expect(copyText(parsed ?? [])).toBe(text);
      }),
      { numRuns: 300 },
    );
  });

  it('matches the format of criterion 7, line by line', () => {
    fc.assert(
      fc.property(arbBreakingInput, (blocks) => {
        expect(copyText(blocks)).toBe(referenceText(blocks));
      }),
      { numRuns: 300 },
    );
  });

  it('writes a number with no grouping and no "$"', () => {
    fc.assert(
      fc.property(arbBreakingInput, (blocks) => {
        for (const line of blocks.flat()) {
          if (typeof line.value !== 'number') continue;
          const written = referenceValue(line.value);
          expect(written).not.toMatch(/[,$]/);
          expect(Number(written)).toBe(line.value);
        }
      }),
      { numRuns: 100 },
    );
  });
});
