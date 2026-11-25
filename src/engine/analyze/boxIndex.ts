import type { CoverBox } from '../../import/arrayCover';

// An index over rectangles of cells. `visit` of a query is called for each box that overlaps the
// queried rectangle and stops the query when it returns true. The boxes are sorted by first row
// and read as an implicit balanced tree that keeps the largest last row of each subtree, so a
// query costs O(log n + k) for k boxes that overlap its rows, whatever the sizes of the boxes. It
// is the index behind "work proportional to the cells, not to boxes times precedents"
// (PR #29 review round 3, should fix "copied multi-cell legacy arrays"). A box is read four times
// when the index is built and never again.
export type BoxQuery = (
  column1: number,
  row1: number,
  column2: number,
  row2: number,
  visit: (box: CoverBox) => boolean | void,
) => boolean;

export function indexBoxes(boxes: readonly CoverBox[]): BoxQuery {
  const sorted: CoverBox[] = boxes
    .map((b) => ({ column1: b.column1, row1: b.row1, column2: b.column2, row2: b.row2 }))
    .sort((a, b) => a.row1 - b.row1);
  const maxEnd = new Float64Array(sorted.length);
  const build = (lo: number, hi: number): number => {
    if (lo > hi) return -Infinity;
    const mid = (lo + hi) >> 1;
    const own = (sorted[mid] as CoverBox).row2;
    maxEnd[mid] = Math.max(own, build(lo, mid - 1), build(mid + 1, hi));
    return maxEnd[mid] as number;
  };
  build(0, sorted.length - 1);

  return (column1, row1, column2, row2, visit) => {
    const walk = (lo: number, hi: number): boolean => {
      if (lo > hi) return false;
      const mid = (lo + hi) >> 1;
      if ((maxEnd[mid] as number) < row1) return false;
      if (walk(lo, mid - 1)) return true;
      const box = sorted[mid] as CoverBox;
      if (box.row1 > row2) return false;
      if (
        box.row2 >= row1 &&
        box.column1 <= column2 &&
        box.column2 >= column1 &&
        visit(box) === true
      ) {
        return true;
      }
      return walk(mid + 1, hi);
    };
    return walk(0, sorted.length - 1);
  };
}
