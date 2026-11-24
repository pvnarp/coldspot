import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LookupArg } from './classify';
import type { SortValue } from './order';
import { selectLookupVector } from './vector';

const TAG = 'Feature: workbook-import-formula-runner, Property 22: The searched vector follows the function';

const expr: LookupArg = { type: 'number', value: 1 };

const arbCell: fc.Arbitrary<SortValue> = fc.oneof(
  fc.constant<SortValue>({ t: 'empty' }),
  fc.constant<SortValue>({ t: 'error' }),
  fc.integer({ min: -50, max: 50 }).map((v): SortValue => ({ t: 'number', v })),
  fc.string({ maxLength: 4 }).map((v): SortValue => ({ t: 'text', v })),
  fc.boolean().map((v): SortValue => ({ t: 'boolean', v })),
);

// A rectangular matrix of any shape, at least one row and one column.
const arbMatrix: fc.Arbitrary<SortValue[][]> = fc
  .record({ rows: fc.integer({ min: 1, max: 6 }), cols: fc.integer({ min: 1, max: 6 }) })
  .chain(({ rows, cols }) =>
    fc.array(fc.array(arbCell, { minLength: cols, maxLength: cols }), {
      minLength: rows,
      maxLength: rows,
    }),
  );

// A lookup_vector is one row or one column.
const arbVector: fc.Arbitrary<SortValue[][]> = fc.oneof(
  fc.array(arbCell, { minLength: 1, maxLength: 8 }).map((cells) => [cells]),
  fc.array(arbCell, { minLength: 1, maxLength: 8 }).map((cells) => cells.map((c) => [c])),
);

// Reference written separately from vector.ts: it reads cells by index.
function column(matrix: SortValue[][], c: number): SortValue[] {
  const out: SortValue[] = [];
  for (let r = 0; r < matrix.length; r += 1) out.push(matrix[r]![c]!);
  return out;
}

function row(matrix: SortValue[][], r: number): SortValue[] {
  const out: SortValue[] = [];
  for (let c = 0; c < matrix[r]!.length; c += 1) out.push(matrix[r]![c]!);
  return out;
}

describe('Property 22: The searched vector follows the function', () => {
  // Feature: workbook-import-formula-runner, Property 22: The searched vector follows the function
  it(`${TAG} (VLOOKUP reads the first column)`, () => {
    fc.assert(
      fc.property(arbMatrix, (m) => {
        expect(selectLookupVector('VLOOKUP', [expr, expr, expr], m)).toEqual(column(m, 0));
      }),
      { numRuns: 200 },
    );
  });

  it(`${TAG} (HLOOKUP reads the first row)`, () => {
    fc.assert(
      fc.property(arbMatrix, (m) => {
        expect(selectLookupVector('HLOOKUP', [expr, expr, expr], m)).toEqual(row(m, 0));
      }),
      { numRuns: 200 },
    );
  });

  it(`${TAG} (the 3-argument LOOKUP reads the lookup vector whole)`, () => {
    fc.assert(
      fc.property(arbVector, (v) => {
        const expected = v.length === 1 ? row(v, 0) : column(v, 0);
        expect(selectLookupVector('LOOKUP', [expr, expr, expr], v)).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });

  it(`${TAG} (the 2-argument LOOKUP reads the first row of a wide array, else the first column)`, () => {
    fc.assert(
      fc.property(arbMatrix, (m) => {
        const wide = m[0]!.length > m.length;
        const expected = wide ? row(m, 0) : column(m, 0);
        expect(selectLookupVector('LOOKUP', [expr, expr], m)).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });

  it(`${TAG} (MATCH and XLOOKUP read the lookup array, the first column when it has rows and columns)`, () => {
    fc.assert(
      fc.property(arbMatrix, fc.constantFrom('MATCH', 'XLOOKUP'), (m, name) => {
        // A one-row array is searched along its row. Any other shape uses the first column.
        const expected = m.length === 1 ? row(m, 0) : column(m, 0);
        expect(selectLookupVector(name, [expr, expr], m)).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });
});
