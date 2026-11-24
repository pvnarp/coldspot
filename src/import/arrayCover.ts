import { MAX_COLUMN } from '../model/address';

// Answers "does any of these boxes hold this cell" without scanning every box for every cell. The
// boxes are swept by row: a box is added to a column counter when the query row reaches its first
// row and removed after its last row, and the counter is a Fenwick tree over columns, so a query is
// O(log columns) and the sweep is O(boxes log boxes). Queries in increasing row order cost the
// least. A query for an earlier row than the last one restarts the sweep, so any order is correct.

export interface CoverBox {
  readonly column1: number;
  readonly row1: number;
  readonly column2: number;
  readonly row2: number;
}

const SIZE = MAX_COLUMN + 2;

export function coverIndex(boxes: readonly CoverBox[]): (column: number, row: number) => boolean {
  const byFirstRow = [...boxes].sort((a, b) => a.row1 - b.row1);
  const byLastRow = [...boxes].sort((a, b) => a.row2 - b.row2);
  let tree = new Int32Array(SIZE);
  let added = 0;
  let removed = 0;
  let lastRow = 0;

  const update = (column: number, delta: number): void => {
    for (let i = column; i < SIZE; i += i & -i) tree[i] = (tree[i] ?? 0) + delta;
  };
  const apply = (box: CoverBox, delta: number): void => {
    update(box.column1, delta);
    update(box.column2 + 1, -delta);
  };
  const count = (column: number): number => {
    let sum = 0;
    for (let i = column; i > 0; i -= i & -i) sum += tree[i] ?? 0;
    return sum;
  };

  return (column: number, row: number): boolean => {
    if (row < lastRow) {
      tree = new Int32Array(SIZE);
      added = 0;
      removed = 0;
    }
    lastRow = row;
    for (let box = byFirstRow[added]; box !== undefined && box.row1 <= row; box = byFirstRow[added]) {
      apply(box, 1);
      added += 1;
    }
    for (let box = byLastRow[removed]; box !== undefined && box.row2 < row; box = byLastRow[removed]) {
      apply(box, -1);
      removed += 1;
    }
    return count(column) > 0;
  };
}
