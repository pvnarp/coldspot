/**
 * Feature: rules-check, Property 6: Range expansion order and the cap
 * Validates: Requirements 4.3, 4.4, 4.5
 *
 * The oracle is a nested loop written here. It does not import the code under test or the
 * address helpers of the model.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { WorkbookModel } from '../../model/workbook';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import type { InputListEntry, RuleSpec } from '../types';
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

// PR #57 review round 1, blocking 4. Property 6 also says a range where none is allowed gives
// invalid_address, and the cap counts a whole list (Requirement 4, criteria 4 and 5). These go
// through validateBinding, since expandRange has no parameter context. The expected issues are
// worked from the requirement text.
describe('Property 6: no range where one cell is asked, and the cap on a whole list', () => {
  const model: WorkbookModel = {
    fileName: 'x.xlsx',
    date1904: false,
    names: [],
    externalLinks: [],
    sheets: [{ name: 'S', visibility: 'visible', cells: [{ address: 'Z1', kind: 'constant', value: { type: 'number', value: 1 } }] }],
  };
  const index = buildCellIndex(model);
  const probe = { min: 0, max: 10, resolution: 1 };

  it('gives invalid_address, naming the text, for any range written as a single cell', () => {
    fc.assert(
      // One-cell ranges such as A1:A1 are drawn as often as the others.
      fc.property(fc.oneof(arbRect, arbCorner.map((c) => ({ first: c, second: c }))), fc.boolean(), ({ first, second }, asInput) => {
        const text = `${address(first.column, first.row)}:${address(second.column, second.row)}`;
        const spec: RuleSpec = asInput
          ? { kind: 'direction', input: { cell: { sheet: 'S', address: text }, probe }, watched: { sheet: 'S', address: 'Z1' } }
          : { kind: 'direction', input: { cell: { sheet: 'S', address: 'Z1' }, probe }, watched: { sheet: 'S', address: text } };
        const result = validateBinding(spec, index);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        const issue = result.issues.find((i) => i.parameter === (asInput ? 'input' : 'watched'));
        expect(issue?.subject).toBe(`S!${text}`);
        expect(issue?.reasons[0]).toBe('invalid_address');
      }),
      { numRuns: 200 },
    );
  });

  it('counts every entry of a list against the cap of 1,000, with the count', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 600 }), { minLength: 2, maxLength: 4 }), (heights) => {
        let row = 1;
        const entries = heights.map((h): InputListEntry => {
          const range = `A${String(row)}:A${String(row + h - 1)}`;
          row += h;
          return { target: { sheet: 'S', range }, probe };
        });
        const [head, ...rest] = entries;
        if (head === undefined) return;
        const spec: RuleSpec = { kind: 'bounds', watched: { sheet: 'S', address: 'Z1' }, lower: 0, upper: 1, inputs: [head, ...rest] };
        const total = heights.reduce((a, b) => a + b, 0);
        const result = validateBinding(spec, index);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        const capped = result.issues.filter((i) => i.reasons.includes('too_many_cells'));
        if (total > LIMIT) {
          expect(capped).toEqual([{ parameter: 'inputs', subject: 'the list', reasons: ['too_many_cells'], detail: String(total) }]);
        } else {
          expect(capped).toEqual([]);
        }
      }),
      { numRuns: 300 },
    );
  });
});
