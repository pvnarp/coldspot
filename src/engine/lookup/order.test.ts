import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbListWithError,
  arbMixedList,
  arbRangeMatrix,
  arbSortedAscendingList,
} from '../../testing/arbRange';
import { compareValues, isSortedAscending, isSortedDescending, type SortValue } from './order';

const n = (v: number): SortValue => ({ t: 'number', v });
const s = (v: string): SortValue => ({ t: 'text', v });
const b = (v: boolean): SortValue => ({ t: 'boolean', v });
const E: SortValue = { t: 'empty' };
const X: SortValue = { t: 'error' };

describe('compareValues', () => {
  it('ranks number before text before boolean (11.14)', () => {
    expect(compareValues(n(1e9), s('a'))).toBe(-1);
    expect(compareValues(s('zzz'), b(false))).toBe(-1);
    expect(compareValues(b(false), n(-5))).toBe(1);
  });
  it('compares numbers numerically', () => {
    expect(compareValues(n(2), n(10))).toBe(-1);
    expect(compareValues(n(3), n(3))).toBe(0);
    expect(compareValues(n(0), n(-0))).toBe(0);
  });
  it('compares text without regard to letter case', () => {
    expect(compareValues(s('B'), s('a'))).toBe(1);
    expect(compareValues(s('abc'), s('ABC'))).toBe(0);
    expect(compareValues(s('A'), s('b'))).toBe(-1);
  });
  it('compares letters outside ASCII without regard to case', () => {
    expect(compareValues(s('é'), s('É'))).toBe(0);
    expect(compareValues(s('Ä'), s('ä'))).toBe(0);
    expect(compareValues(s('äb'), s('ÄB'))).toBe(0);
    expect(compareValues(s('É'), s('ä'))).toBe(1);
    expect(compareValues(s('Ä'), s('é'))).toBe(-1);
    expect(isSortedAscending([s('é'), s('É'), s('ä')])).toBe(false);
    expect(isSortedAscending([s('ä'), s('Ä'), s('É')])).toBe(true);
  });
  it('compares by lower-cased code units', () => {
    expect(compareValues(s('a'), s('ab'))).toBe(-1);
    expect(compareValues(s('Z'), s('a'))).toBe(1);
  });
  it('puts false before true', () => {
    expect(compareValues(b(false), b(true))).toBe(-1);
    expect(compareValues(b(true), b(true))).toBe(0);
  });
  it('ranks the empty text below every other text, as text', () => {
    expect(compareValues(s(''), s('a'))).toBe(-1);
    expect(compareValues(n(5), s(''))).toBe(-1);
  });
  it('ranks empty first and error last, equal to itself', () => {
    expect(compareValues(E, n(0))).toBe(-1);
    expect(compareValues(X, b(true))).toBe(1);
    expect(compareValues(E, E)).toBe(0);
    expect(compareValues(X, X)).toBe(0);
  });
});

describe('isSortedAscending and isSortedDescending', () => {
  it('accepts a sorted mixed list and rejects it reversed', () => {
    const list = [n(1), n(2), s('a'), s('B'), b(false), b(true)];
    expect(isSortedAscending(list)).toBe(true);
    expect(isSortedDescending(list)).toBe(false);
    expect(isSortedDescending([...list].reverse())).toBe(true);
    expect(isSortedAscending([...list].reverse())).toBe(false);
  });
  it('allows equal neighbours both ways', () => {
    expect(isSortedAscending([n(1), n(1)])).toBe(true);
    expect(isSortedDescending([n(1), n(1)])).toBe(true);
    expect(isSortedAscending([s('a'), s('A')])).toBe(true);
  });
  it('rejects an unsorted list', () => {
    expect(isSortedAscending([n(2), n(1)])).toBe(false);
    expect(isSortedAscending([b(true), n(1)])).toBe(false);
    expect(isSortedDescending([n(1), n(2)])).toBe(false);
  });
  it('skips empty values', () => {
    expect(isSortedAscending([n(1), E, E, n(2)])).toBe(true);
    expect(isSortedAscending([n(2), E, n(1)])).toBe(false);
    expect(isSortedDescending([E, n(2), E, n(1)])).toBe(true);
  });
  it('treats the empty text as text, not empty (Decision 4)', () => {
    expect(isSortedAscending([n(1), s(''), s('a')])).toBe(true);
    expect(isSortedAscending([s(''), n(1)])).toBe(false);
    expect(isSortedDescending([s('a'), s(''), n(1)])).toBe(true);
    expect(isSortedDescending([s(''), n(1)])).toBe(true);
    expect(isSortedAscending([E, s('')])).toBe(true);
  });
  it('is false both ways when the list holds an error (11.16)', () => {
    expect(isSortedAscending([n(1), X, n(2)])).toBe(false);
    expect(isSortedDescending([n(2), X, n(1)])).toBe(false);
    expect(isSortedAscending([X])).toBe(false);
    expect(isSortedDescending([X])).toBe(false);
  });
  it('is sorted both ways with at most one non-empty value', () => {
    for (const list of [[], [E], [E, E], [n(1)], [E, s('x'), E], [s('')], [b(true)]]) {
      expect(isSortedAscending(list)).toBe(true);
      expect(isSortedDescending(list)).toBe(true);
    }
  });
});

// Supplementary generator checks: the design assigns them no property number (Property 21 is
// task 7.2), so they carry a tag with no Property number, as the address checks of group 5 do.
// Run through Vitest in the container.
// Feature: workbook-import-formula-runner, supplementary generator checks for arbRange (task 7.1), no Property number
describe('arbRange generators (7.1)', () => {
  it('Feature: workbook-import-formula-runner, supplementary (no Property number): sorted lists are ascending', () => {
    fc.assert(
      fc.property(arbSortedAscendingList, (list) => isSortedAscending(list)),
      { numRuns: 100 },
    );
  });
  it('Feature: workbook-import-formula-runner, supplementary (no Property number): lists with an error are never sorted', () => {
    fc.assert(
      fc.property(arbListWithError, (list) => !isSortedAscending(list) && !isSortedDescending(list)),
      { numRuns: 100 },
    );
  });
  it('Feature: workbook-import-formula-runner, supplementary (no Property number): mixed lists and matrices have no gaps', () => {
    const dense = (cells: ReadonlyArray<SortValue>): boolean => {
      for (let i = 0; i < cells.length; i += 1) {
        if (!(i in cells) || cells[i] === undefined) return false;
      }
      return true;
    };
    fc.assert(
      fc.property(arbMixedList, arbRangeMatrix, (list, matrix) => {
        const widths = new Set(matrix.map((row) => row.length));
        return (
          list.every((v) => v.t !== 'error') &&
          dense(list) &&
          matrix.length > 0 &&
          widths.size === 1 &&
          dense(matrix as unknown as SortValue[]) &&
          matrix.every((row) => dense(row))
        );
      }),
      { numRuns: 100 },
    );
  });
});
