import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_COLUMN } from '../model/address';
import { coverIndex, type CoverBox } from './arrayCover';

// PR #26 review round 2, should fix 9: the array range index gives the answer of a scan of every box.

function scan(boxes: readonly CoverBox[], column: number, row: number): boolean {
  return boxes.some((b) => column >= b.column1 && column <= b.column2 && row >= b.row1 && row <= b.row2);
}

const arbBox = fc
  .tuple(fc.integer({ min: 1, max: 40 }), fc.integer({ min: 1, max: 40 }), fc.integer({ min: 0, max: 8 }), fc.integer({ min: 0, max: 8 }))
  .map(([column1, row1, width, height]) => ({ column1, row1, column2: column1 + width, row2: row1 + height }));

describe('coverIndex', () => {
  it('finds the cells inside one box and no others', () => {
    const covers = coverIndex([{ column1: 2, row1: 3, column2: 4, row2: 5 }]);
    expect(covers(2, 3)).toBe(true);
    expect(covers(4, 5)).toBe(true);
    expect(covers(1, 3)).toBe(false);
    expect(covers(5, 4)).toBe(false);
    expect(covers(3, 6)).toBe(false);
  });

  it('holds the whole sheet for a box of the sheet size', () => {
    const covers = coverIndex([{ column1: 1, row1: 1, column2: MAX_COLUMN, row2: 1048576 }]);
    expect(covers(MAX_COLUMN, 1048576)).toBe(true);
    expect(covers(1, 1)).toBe(true);
  });

  it('holds nothing for no boxes', () => {
    expect(coverIndex([])(1, 1)).toBe(false);
  });

  it('Feature: workbook-import-formula-runner, array range index: gives the same answer as a scan of every box, for queries in any order', () => {
    fc.assert(
      fc.property(
        fc.array(arbBox, { maxLength: 12 }),
        fc.array(fc.tuple(fc.integer({ min: 1, max: 55 }), fc.integer({ min: 1, max: 55 })), { maxLength: 60 }),
        (boxes, queries) => {
          const covers = coverIndex(boxes);
          for (const [column, row] of queries) expect(covers(column, row)).toBe(scan(boxes, column, row));
        },
      ),
    );
  });

  it('Feature: workbook-import-formula-runner, array range index: gives the same answer as a scan of every box, for queries in row order', () => {
    fc.assert(
      fc.property(
        fc.array(arbBox, { maxLength: 12 }),
        fc.array(fc.tuple(fc.integer({ min: 1, max: 55 }), fc.integer({ min: 1, max: 55 })), { maxLength: 60 }),
        (boxes, queries) => {
          const covers = coverIndex(boxes);
          const sorted = [...queries].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
          for (const [column, row] of sorted) expect(covers(column, row)).toBe(scan(boxes, column, row));
        },
      ),
    );
  });
});
