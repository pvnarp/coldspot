/**
 * Feature: rules-check, Property 6: Range expansion order and the cap
 * Validates: Requirements 4.3, 4.4, 4.5
 *
 * The oracle is a nested loop written here. It does not import the code under test or the
 * address helpers of the model.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expandRange } from './expand';

const LIMIT = 1000;

function columnLetters(column: number): string {
  let n = column;
  let text = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    text = String.fromCharCode(65 + rest) + text;
    n = (n - 1 - rest) / 26;
  }
  return text;
}

const address = (column: number, row: number): string => `${columnLetters(column)}${String(row)}`;

interface Corner {
  column: number;
  row: number;
}

// Corners include columns past Z, so two letter columns are covered.
const arbCorner: fc.Arbitrary<Corner> = fc.record({
  column: fc.integer({ min: 1, max: 80 }),
  row: fc.integer({ min: 1, max: 1200 }),
});

// A rectangle whose size is near the 1,000 limit, or small, or a single column or row.
const arbRect: fc.Arbitrary<{ first: Corner; second: Corner }> = fc
  .oneof(
    fc.record({ width: fc.integer({ min: 1, max: 40 }), height: fc.integer({ min: 1, max: 60 }) }),
    fc
      .integer({ min: 1, max: 40 })
      .chain((width) =>
        fc
          .integer({ min: Math.max(1, Math.floor(LIMIT / width) - 2), max: Math.floor(LIMIT / width) + 2 })
          .map((height) => ({ width, height })),
      ),
  )
  .chain(({ width, height }) =>
    fc.record({
      column: fc.integer({ min: 1, max: 30 }),
      row: fc.integer({ min: 1, max: 100 }),
    }).map(({ column, row }) => ({
      first: { column, row },
      second: { column: column + width - 1, row: row + height - 1 },
    })),
  );

describe('Property 6: range expansion order and the cap', () => {
  it('lists a valid range row by row, left to right, or gives too_many_cells with the count', () => {
    fc.assert(
      fc.property(arbRect, fc.boolean(), ({ first, second }, dollars) => {
        const a = address(first.column, first.row);
        const b = address(second.column, second.row);
        const text = dollars
          ? `$${columnLetters(first.column)}$${String(first.row)}:${b.toLowerCase()}`
          : `${a}:${b}`;
        const count = (second.column - first.column + 1) * (second.row - first.row + 1);
        const result = expandRange('s', text);
        if (count > LIMIT) {
          expect(result).toEqual({ ok: false, reason: 'too_many_cells', count });
          return;
        }
        const expected: string[] = [];
        for (let row = first.row; row <= second.row; row++) {
          for (let column = first.column; column <= second.column; column++) {
            expected.push(address(column, row));
          }
        }
        expect(result).toEqual({ ok: true, cells: expected });
      }),
      { numRuns: 300 },
    );
  });

  it('gives invalid_address when a corner is below or right of the other', () => {
    fc.assert(
      fc.property(arbCorner, arbCorner, (first, second) => {
        fc.pre(first.column > second.column || first.row > second.row);
        const result = expandRange('s', `${address(first.column, first.row)}:${address(second.column, second.row)}`);
        expect(result).toEqual({ ok: false, reason: 'invalid_address' });
      }),
      { numRuns: 300 },
    );
  });

  it('gives invalid_address for a sheet prefix or a third corner', () => {
    fc.assert(
      fc.property(arbCorner, arbCorner, (first, second) => {
        const a = address(first.column, first.row);
        const b = address(second.column, second.row);
        expect(expandRange('s', `S!${a}:${b}`)).toEqual({ ok: false, reason: 'invalid_address' });
        expect(expandRange('s', `${a}:S!${b}`)).toEqual({ ok: false, reason: 'invalid_address' });
        expect(expandRange('s', `${a}:${b}:${a}`)).toEqual({ ok: false, reason: 'invalid_address' });
      }),
      { numRuns: 200 },
    );
  });
});
