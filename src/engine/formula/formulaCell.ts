import { MAX_ROW, parseCellAddress } from '../../model/address';

// A cell as formula text writes it. Unlike a request address (8.2), the row may have leading
// zeros: HyperFormula 3.5.0 reads `H01` as `H1` (PR #30 review round 3, blocking 2). `$` may stand
// once before the column and once before the row, so `A$$1` and `A1$` are not cells. The reference
// reader, the qualifier reader and table shape all read a cell with this one rule (PR #32 review
// rounds 1 and 2, blocking).
const FORMULA_CELL = /^\$?([A-Za-z]{1,3})\$?(\d+)$/;

export function formulaCell(text: string): { column: number; row: number } | null {
  const match = FORMULA_CELL.exec(text);
  if (match === null) return null;
  const row = Number(match[2]);
  const column = parseCellAddress(`${match[1] as string}1`);
  if (!column.ok || row < 1 || row > MAX_ROW) return null;
  return { column: column.column, row };
}

// The canonical address (`H1`) of a cell as formula text writes it, or null.
export function formulaCellCanonical(text: string): string | null {
  const match = FORMULA_CELL.exec(text);
  if (match === null) return null;
  const parsed = parseCellAddress(`${match[1] as string}${Number(match[2])}`);
  return parsed.ok ? parsed.canonical : null;
}
