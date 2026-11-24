import fc from 'fast-check';
import type { SortValue } from '../engine/lookup/order';

const arbNumber: fc.Arbitrary<SortValue> = fc
  .oneof(fc.integer({ min: -1000, max: 1000 }), fc.double({ noNaN: true, noDefaultInfinity: true }))
  .map((v): SortValue => ({ t: 'number', v }));

// Letters outside ASCII, in case pairs, so that case folding is exercised beyond A to Z.
export const NON_ASCII_TEXTS: readonly string[] = ['é', 'É', 'ä', 'Ä', 'äb', 'ÄB', 'ß', 'Ö', 'ö'];

const arbText: fc.Arbitrary<SortValue> = fc
  .oneof(
    fc.string({ maxLength: 4 }),
    fc.constantFrom('', 'a', 'A', 'b', 'B', 'ab', 'Ab', 'Z', 'z'),
    fc.constantFrom(...NON_ASCII_TEXTS),
    fc.string({ unit: fc.constantFrom('a', 'A', 'é', 'É', 'ä', 'Ä'), maxLength: 4 }),
  )
  .map((v): SortValue => ({ t: 'text', v }));

const arbBoolean: fc.Arbitrary<SortValue> = fc.boolean().map((v): SortValue => ({ t: 'boolean', v }));
const EMPTY: SortValue = { t: 'empty' };
const ERROR: SortValue = { t: 'error' };

// Any non-error value, empty cells included.
export const arbSortValue: fc.Arbitrary<SortValue> = fc.oneof(
  arbNumber,
  arbText,
  arbBoolean,
  fc.constant(EMPTY),
);

// Any value including an error cell.
export const arbSortValueOrError: fc.Arbitrary<SortValue> = fc.oneof(
  { arbitrary: arbSortValue, weight: 8 },
  { arbitrary: fc.constant(ERROR), weight: 1 },
);

// A list in any order, mixed types and empty cells, no error.
export const arbMixedList: fc.Arbitrary<SortValue[]> = fc.array(arbSortValue, { maxLength: 12 });

// A list with at least one error cell.
export const arbListWithError: fc.Arbitrary<SortValue[]> = fc
  .tuple(fc.array(arbSortValue, { maxLength: 8 }), fc.array(arbSortValue, { maxLength: 8 }))
  .map(([before, after]) => [...before, ERROR, ...after]);

// Built to be sorted ascending by construction (numbers, then text, then booleans, each part
// ordered), with empty cells inserted anywhere. It does not call compareValues.
export const arbSortedAscendingList: fc.Arbitrary<SortValue[]> = fc
  .tuple(
    fc.array(fc.integer({ min: -1000, max: 1000 }), { maxLength: 5 }),
    fc.array(fc.constantFrom('', 'a', 'A', 'b', 'B', 'ab', 'Z', 'é', 'É', 'ä', 'Ä', 'ß'), { maxLength: 5 }),
    fc.array(fc.boolean(), { maxLength: 4 }),
    fc.array(fc.nat({ max: 20 }), { maxLength: 6 }),
  )
  .map(([numbers, texts, booleans, gaps]) => {
    const sorted: SortValue[] = [
      ...[...numbers].sort((a, b) => a - b).map((v): SortValue => ({ t: 'number', v })),
      ...[...texts]
        .sort((a, b) => {
          const x = a.toLowerCase();
          const y = b.toLowerCase();
          return x < y ? -1 : x > y ? 1 : 0;
        })
        .map((v): SortValue => ({ t: 'text', v })),
      ...[...booleans].sort((a, b) => Number(a) - Number(b)).map((v): SortValue => ({ t: 'boolean', v })),
    ];
    const out: SortValue[] = [];
    sorted.forEach((value, i) => {
      if ((gaps[i] ?? 1) % 3 === 0) out.push(EMPTY);
      out.push(value);
    });
    return out;
  });

// Matrices (rows of cells) of sorted, unsorted, mixed-type, empty and error cells.
export const arbRangeMatrix: fc.Arbitrary<SortValue[][]> = fc
  .tuple(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 4 }))
  .chain(([rows, columns]) =>
    fc.array(fc.array(arbSortValueOrError, { minLength: columns, maxLength: columns }), {
      minLength: rows,
      maxLength: rows,
    }),
  );
