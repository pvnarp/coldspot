// The Testable_Count (spec 3, Requirement 9; design "Testable_Count"). Pure: no DOM, no React. It
// reads the Workbook_Model and the Findings the page already holds and adds no engine message.

import type { Finding } from '../../model/findings';
import { parseCellAddress } from '../../model/address';
import type { WorkbookModel } from '../../model/workbook';
import { sheetKey } from '../cellIndex';

export interface Pair {
  /** Testable formula cells. */
  t: number;
  /** Formula cells. */
  n: number;
}
export interface SheetCount {
  name: string;
  hidden: boolean;
  pair: Pair;
}
export interface TestableCount {
  total: Pair;
  sheets: SheetCount[];
}

// The same sheet rule as `buildCellIndex` (lower-cased name) and the canonical address.
function cellKey(sheet: string, address: string): string {
  const parsed = parseCellAddress(address);
  return `${sheetKey(sheet)}!${parsed.ok ? parsed.canonical : address}`;
}

export function testableCount(model: WorkbookModel, findings: readonly Finding[]): TestableCount {
  const marked = new Set<string>();
  for (const finding of findings) {
    if (finding.kind === 'cannotTest') marked.add(cellKey(finding.cell.sheet, finding.cell.address));
  }
  const sheets: SheetCount[] = model.sheets.map((sheet) => {
    let n = 0;
    let t = 0;
    for (const cell of sheet.cells) {
      if (cell.kind !== 'formula') continue;
      n += 1;
      if (!marked.has(cellKey(sheet.name, cell.address))) t += 1;
    }
    return { name: sheet.name, hidden: sheet.visibility !== 'visible', pair: { t, n } };
  });
  return {
    total: {
      t: sheets.reduce((sum, s) => sum + s.pair.t, 0),
      n: sheets.reduce((sum, s) => sum + s.pair.n, 0),
    },
    sheets,
  };
}
