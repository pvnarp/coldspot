import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LookupArg } from './classify';
import type { SortValue } from './order';
import { selectLookupVector } from './vector';

const expr: LookupArg = { type: 'number', value: 1 };
const writtenEmpty: LookupArg = { type: 'empty' };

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

// A lookup_vector that is one row or one column.
const arbVector: fc.Arbitrary<SortValue[][]> = fc.oneof(
  fc.array(arbCell, { minLength: 1, maxLength: 8 }).map((cells) => [cells]),
  fc.array(arbCell, { minLength: 1, maxLength: 8 }).map((cells) => cells.map((c) => [c])),
);

// Complete XLOOKUP calls: lookup_value, lookup_array, return_array, if_not_found, match_mode,
// search_mode, with the trailing arguments written or left out, and each search_mode.
const arbSearchMode: fc.Arbitrary<LookupArg> = fc.constantFrom<LookupArg>(
  'omitted',
  { type: 'empty' },
  { type: 'number', value: 1 },
  { type: 'number', value: -1 },
  { type: 'number', value: 2 },
  { type: 'number', value: -2 },
);
const arbIfNotFound: fc.Arbitrary<LookupArg> = fc.constantFrom<LookupArg>(
  'omitted',
  writtenEmpty,
  { type: 'text', value: 'nf' },
  { type: 'number', value: 0 },
);
const arbMatchMode: fc.Arbitrary<LookupArg> = fc.constantFrom<LookupArg>(
  'omitted',
  writtenEmpty,
  { type: 'number', value: -1 },
  { type: 'number', value: 0 },
  { type: 'number', value: 1 },
  { type: 'number', value: 2 },
);
// XLOOKUP argument lists of every length from 2 to 6. The first three slots are expressions,
// the later slots may be omitted or written empty, for example XLOOKUP(E1,A1:C1,A2:C2,"nf",-1)
// and XLOOKUP(E1,A1:C1,A2:C2,,,2).
const arbXlookupArgs: fc.Arbitrary<LookupArg[]> = fc
  .tuple(fc.integer({ min: 2, max: 6 }), arbIfNotFound, arbMatchMode, arbSearchMode)
  .map(([length, ifNotFound, matchMode, searchMode]): LookupArg[] =>
    [expr, expr, expr, ifNotFound, matchMode, searchMode].slice(0, length),
  );

// MATCH argument lists: lookup_value, lookup_array, and an optional match_type.
const arbMatchArgs: fc.Arbitrary<LookupArg[]> = fc
  .tuple(fc.integer({ min: 2, max: 3 }), arbMatchMode)
  .map(([length, matchType]): LookupArg[] => [expr, expr, matchType].slice(0, length));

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
  // One test for the one property. Each check is its own fc.assert.
  it('Feature: workbook-import-formula-runner, Property 22: The searched vector follows the function', () => {
    // VLOOKUP reads the first column.
    fc.assert(
      fc.property(arbMatrix, (m) => {
        expect(selectLookupVector('VLOOKUP', [expr, expr, expr], m)).toEqual(column(m, 0));
      }),
      { numRuns: 200 },
    );

    // HLOOKUP reads the first row.
    fc.assert(
      fc.property(arbMatrix, (m) => {
        expect(selectLookupVector('HLOOKUP', [expr, expr, expr], m)).toEqual(row(m, 0));
      }),
      { numRuns: 200 },
    );

    // The 3-argument LOOKUP reads a one-row or one-column lookup vector whole.
    fc.assert(
      fc.property(arbVector, (v) => {
        const expected = v.length === 1 ? row(v, 0) : column(v, 0);
        expect(selectLookupVector('LOOKUP', [expr, expr, expr], v)).toEqual(expected);
      }),
      { numRuns: 200 },
    );

    // The 3-argument LOOKUP over a two-dimensional vector reads the first row when it has one
    // row, otherwise the first column. A written empty third argument is a present argument.
    fc.assert(
      fc.property(arbMatrix, fc.constantFrom<LookupArg>(expr, writtenEmpty), (m, third) => {
        const expected = m.length === 1 ? row(m, 0) : column(m, 0);
        expect(selectLookupVector('LOOKUP', [expr, expr, third], m)).toEqual(expected);
      }),
      { numRuns: 200 },
    );

    // The 2-argument LOOKUP reads the first row of a wide array, else the first column. An
    // omitted third argument, absent or written as 'omitted', is the same form.
    fc.assert(
      fc.property(arbMatrix, fc.boolean(), (m, writtenOmitted) => {
        const wide = m[0]!.length > m.length;
        const expected = wide ? row(m, 0) : column(m, 0);
        const args: LookupArg[] = writtenOmitted ? [expr, expr, 'omitted'] : [expr, expr];
        expect(selectLookupVector('LOOKUP', args, m)).toEqual(expected);
      }),
      { numRuns: 200 },
    );

    // MATCH reads the lookup array: the row of a one-row array, otherwise the first column.
    fc.assert(
      fc.property(arbMatrix, arbMatchArgs, (m, args) => {
        const expected = m.length === 1 ? row(m, 0) : column(m, 0);
        expect(selectLookupVector('MATCH', args, m)).toEqual(expected);
      }),
      { numRuns: 300 },
    );

    // XLOOKUP reads the same vector for every argument count from 2 to 6, with omitted and
    // written-empty slots anywhere after the return array.
    fc.assert(
      fc.property(arbMatrix, arbXlookupArgs, (m, args) => {
        const expected = m.length === 1 ? row(m, 0) : column(m, 0);
        expect(selectLookupVector('XLOOKUP', args, m)).toEqual(expected);
      }),
      { numRuns: 300 },
    );
  });
});
