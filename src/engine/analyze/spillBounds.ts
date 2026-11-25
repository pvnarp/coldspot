import { MAX_COLUMN, MAX_ROW } from '../../model/address';
import type { EngineInstance } from '../hyperformulaAdapter';

// The finite rectangle of the array (spill) that a cell holds, 0-based and inclusive: the anchor
// plus the run of members below it and the run of members to its right, stopped at the sheet
// limits. A member is a cell that the engine reports as part of an array and whose `arrayExtent`
// names the anchor. The extent's own range is not used: HyperFormula 3.5.0 maps an array over its
// predicted size, then reports the shrunken result size, or an infinite end row for a whole column
// with no match, and an errored array keeps the predicted size (PR #29 review rounds 3 and 4).
// Both the mark pass and the cycle pass read this one bound. It returns undefined when the cell
// is not the anchor of an array. A read that throws is the caller's to handle.
export interface SpillBounds {
  firstRow: number;
  firstColumn: number;
  lastRow: number;
  lastColumn: number;
}

export function spillBounds(
  engine: EngineInstance,
  sheet: number,
  row: number,
  col: number,
): SpillBounds | undefined {
  const ownedBy = (r: number, c: number): boolean => {
    const at = { sheet, row: r, col: c };
    const extent = engine.arrayExtent(at);
    if (
      extent === undefined ||
      extent.anchor.sheet !== sheet ||
      extent.anchor.row !== row ||
      extent.anchor.col !== col
    ) {
      return false;
    }
    return engine.isArrayCell(at);
  };
  if (!ownedBy(row, col)) return undefined;
  let lastRow = row;
  while (lastRow + 1 < MAX_ROW && ownedBy(lastRow + 1, col)) lastRow += 1;
  let lastColumn = col;
  while (lastColumn + 1 < MAX_COLUMN && ownedBy(row, lastColumn + 1)) lastColumn += 1;
  return { firstRow: row, firstColumn: col, lastRow, lastColumn };
}
