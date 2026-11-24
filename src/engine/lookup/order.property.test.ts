import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbListWithError,
  arbMixedList,
  arbRangeMatrix,
  arbSortedAscendingList,
  arbSortValueOrError,
} from '../../testing/arbRange';
import { isSortedAscending, isSortedDescending, type SortValue } from './order';

// Reference written separately from order.ts. It does not call compareValues. It answers
// "does value b come before value a" on the 11.14 order (number, text, boolean) for non-empty,
// non-error values.
type Plain = Exclude<SortValue, { t: 'empty' } | { t: 'error' }>;

function kindRank(x: Plain): number {
  if (x.t === 'number') return 0;
  if (x.t === 'text') return 1;
  return 2;
}

function strictlyBefore(x: Plain, y: Plain): boolean {
  if (kindRank(x) !== kindRank(y)) return kindRank(x) < kindRank(y);
  if (x.t === 'number' && y.t === 'number') return x.v < y.v;
  if (x.t === 'text' && y.t === 'text') return x.v.toLowerCase() < y.v.toLowerCase();
  if (x.t === 'boolean' && y.t === 'boolean') return !x.v && y.v;
  return false;
}

function referenceSorted(values: readonly SortValue[], ascending: boolean): boolean {
  if (values.some((v) => v.t === 'error')) return false;
  const plain: Plain[] = [];
  for (const v of values) {
    if (v.t !== 'empty' && v.t !== 'error') plain.push(v);
  }
  for (let i = 1; i < plain.length; i += 1) {
    const prev = plain[i - 1];
    const next = plain[i];
    if (prev === undefined || next === undefined) continue;
    // Ascending breaks when a value is less than the one before it. Descending breaks when a
    // value is greater than the one before it.
    if (ascending ? strictlyBefore(next, prev) : strictlyBefore(prev, next)) return false;
  }
  return true;
}

const arbAnyList: fc.Arbitrary<SortValue[]> = fc.oneof(
  arbMixedList,
  arbListWithError,
  arbSortedAscendingList,
  fc.array(arbSortValueOrError, { maxLength: 12 }),
  arbRangeMatrix.map((matrix) => matrix.flat()),
);

describe('Property 21: Sort checks follow the definition', () => {
  // Feature: workbook-import-formula-runner, Property 21: Sort checks follow the definition
  // One test for the one property. Five checks, each its own fc.assert.
  it('Feature: workbook-import-formula-runner, Property 21: Sort checks follow the definition', () => {
    // Ascending and descending match a separate reference over adjacent pairs.
    fc.assert(
      fc.property(arbAnyList, (values) => {
        expect(isSortedAscending(values)).toBe(referenceSorted(values, true));
        expect(isSortedDescending(values)).toBe(referenceSorted(values, false));
      }),
      { numRuns: 300 },
    );

    // Reversing an ascending list gives a descending one. When the first and last non-empty
    // values differ, the reversed list is not ascending and the original is not descending.
    fc.assert(
      fc.property(arbSortedAscendingList, (values) => {
        expect(isSortedAscending(values)).toBe(true);
        const reversed = [...values].reverse();
        expect(isSortedDescending(reversed)).toBe(true);
        const plain = values.filter((v): v is Plain => v.t !== 'empty' && v.t !== 'error');
        const first = plain[0];
        const last = plain[plain.length - 1];
        if (first !== undefined && last !== undefined && strictlyBefore(first, last)) {
          expect(isSortedAscending(reversed)).toBe(false);
          expect(isSortedDescending(values)).toBe(false);
        }
      }),
      { numRuns: 200 },
    );

    // An error value makes both checks false.
    fc.assert(
      fc.property(arbListWithError, (values) => {
        expect(isSortedAscending(values)).toBe(false);
        expect(isSortedDescending(values)).toBe(false);
      }),
      { numRuns: 100 },
    );

    // A list with at most one non-empty value is sorted both ways.
    fc.assert(
      fc.property(arbMixedList, (values) => {
        const nonEmpty = values.filter((v) => v.t !== 'empty');
        fc.pre(nonEmpty.length <= 1);
        expect(isSortedAscending(values)).toBe(true);
        expect(isSortedDescending(values)).toBe(true);
      }),
      { numRuns: 100 },
    );

    // Text that differs only in letter case is equal for the sort checks (the key is
    // toLowerCase()), so swapping the case of a text keeps the list sorted when the swapped text
    // has the same lowercase key. A swap that changes the key, as 'ß' to 'SS' does, is skipped.
    fc.assert(
      fc.property(arbSortedAscendingList, fc.array(fc.boolean(), { maxLength: 12 }), (values, flips) => {
        const swapped = values.map((v, i): SortValue => {
          if (v.t !== 'text' || flips[i] !== true) return v;
          const replacement = v.v === v.v.toUpperCase() ? v.v.toLowerCase() : v.v.toUpperCase();
          return replacement.toLowerCase() === v.v.toLowerCase() ? { t: 'text', v: replacement } : v;
        });
        expect(isSortedAscending(swapped)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
