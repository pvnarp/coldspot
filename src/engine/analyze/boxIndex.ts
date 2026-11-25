import type { CoverBox } from '../../import/arrayCover';

// An index over rectangles of cells. `visit` of a query is called for each box that overlaps the
// queried rectangle and stops the query when it returns true. The boxes are sorted by first row
// (then first column) and read as an implicit balanced tree. Each subtree keeps its largest last
// row and its smallest first column and largest last column, so a query skips a subtree that
// cannot overlap the rows or the columns asked for. A query costs O(log n + k) for k boxes that
// overlap its rows when the boxes are tall or few in columns, and it also skips boxes that share
// the rows but lie in other columns, as copies of one array across columns do (PR #29 review round
// 4, should fix). It is the index behind "work proportional to the cells, not to boxes times
// precedents" (PR #29 review round 3, should fix "copied multi-cell legacy arrays"). A box is read
// four times when the index is built and never again. `onProbe` is called for each box a query
// compares with the rectangle, so a test can count the work.
export type BoxQuery = (
  column1: number,
  row1: number,
  column2: number,
  row2: number,
  visit: (box: CoverBox) => boolean | void,
) => boolean;

export function indexBoxes(boxes: readonly CoverBox[], onProbe?: () => void): BoxQuery {
  const sorted: CoverBox[] = boxes
    .map((b) => ({ column1: b.column1, row1: b.row1, column2: b.column2, row2: b.row2 }))
    .sort((a, b) => a.row1 - b.row1 || a.column1 - b.column1);
  const maxEnd = new Float64Array(sorted.length);
  const minColumn = new Float64Array(sorted.length);
  const maxColumn = new Float64Array(sorted.length);
  const build = (lo: number, hi: number): void => {
    if (lo > hi) return;
    const mid = (lo + hi) >> 1;
    const box = sorted[mid] as CoverBox;
    build(lo, mid - 1);
    build(mid + 1, hi);
    let end = box.row2;
    let first = box.column1;
    let last = box.column2;
    for (const [a, b] of [
      [lo, mid - 1],
      [mid + 1, hi],
    ] as const) {
      if (a > b) continue;
      const child = (a + b) >> 1;
      end = Math.max(end, maxEnd[child] as number);
      first = Math.min(first, minColumn[child] as number);
      last = Math.max(last, maxColumn[child] as number);
    }
    maxEnd[mid] = end;
    minColumn[mid] = first;
    maxColumn[mid] = last;
  };
  build(0, sorted.length - 1);

  return (column1, row1, column2, row2, visit) => {
    const walk = (lo: number, hi: number): boolean => {
      if (lo > hi) return false;
      const mid = (lo + hi) >> 1;
      if (
        (maxEnd[mid] as number) < row1 ||
        (maxColumn[mid] as number) < column1 ||
        (minColumn[mid] as number) > column2
      ) {
        return false;
      }
      if (walk(lo, mid - 1)) return true;
      const box = sorted[mid] as CoverBox;
      if (box.row1 > row2) return false;
      onProbe?.();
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
