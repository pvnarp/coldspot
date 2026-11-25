import { formatCellAddress, parseCellAddress } from '../../model/address';
import { circularReferenceFinding, errorValueFinding } from '../../model/findings';
import type { ErrorCode, Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { ERROR_TYPE_TO_CODE } from '../cellResult';
import { findCycles } from '../graph/cycles';
import type { EngineValue } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import { rethrowFault } from './faults';
import { resolvedPrecedents } from './graphReads';
import { markKey } from './marks';
import type { ReadonlyMarks } from './marks';

// Error-value and cycle Findings (design, "analyze steps" 3 and 4; requirements 10.1, 10.3, 10.5
// to 10.8). It reads values only. Marks come from `analyzeMarks`.

interface FormulaCell {
  sheetIndex: number;
  sheet: string;
  sheetId: number;
  row: number; // 1-based
  column: number; // 1-based
  address: string;
  key: string;
  formula: string;
  value: EngineValue;
}

export interface ErrorAnalysis {
  /** `errorValue` Findings in sheet then row-major order, then one `circularReference` per group. */
  findings: Finding[];
}

function errorTypeOf(value: EngineValue): string | undefined {
  return typeof value === 'object' && value !== null ? value.errorType : undefined;
}

function codeOf(errorType: string): ErrorCode {
  // An error type outside the table is shown as the generic parse-failure code.
  return Object.hasOwn(ERROR_TYPE_TO_CODE, errorType)
    ? (ERROR_TYPE_TO_CODE[errorType] ?? '#ERROR!')
    : '#ERROR!';
}

export function analyzeErrors(
  loaded: LoadedWorkbook,
  model: WorkbookModel,
  marks: ReadonlyMarks,
): ErrorAnalysis {
  // Every formula cell of the model, in sheet (tab) order, then row-major order.
  const cells: FormulaCell[] = [];
  model.sheets.forEach((sheet, sheetIndex) => {
    const sheetId = loaded.engine.sheetId(sheet.name);
    if (sheetId === undefined) return;
    for (const cell of sheet.cells) {
      if (cell.kind !== 'formula') continue;
      const at = parseCellAddress(cell.address);
      if (!at.ok) continue;
      const address = formatCellAddress(at.column, at.row);
      let value: EngineValue;
      try {
        value = loaded.engine.cellValue({ sheet: sheetId, row: at.row - 1, col: at.column - 1 });
      } catch (error) {
        // An ordinary throw skips this cell and the load goes on (task 16.4). A fault or a
        // disabled network call reaches the worker host.
        rethrowFault(error);
        continue;
      }
      cells.push({
        sheetIndex,
        sheet: sheet.name,
        sheetId,
        row: at.row,
        column: at.column,
        address,
        key: markKey(sheet.name, address),
        formula: cell.formula,
        value,
      });
    }
  });
  cells.sort((a, b) => a.sheetIndex - b.sheetIndex || a.row - b.row || a.column - b.column);

  // Cycles: edges among the cells whose value is the cycle error. A named-expression node is
  // followed through to the workbook cells it reads, each node once. A read of a member of an
  // array (spill) result that is not itself listed is an edge to the formula cell that holds the
  // array: the engine reports the member address, and the member has the same precedents as its
  // anchor (observed, HyperFormula 3.5.0).
  const cycleCells = cells.filter((c) => errorTypeOf(c.value) === 'CYCLE');
  const byEngineAddress = new Map<string, FormulaCell>();
  for (const c of cycleCells) byEngineAddress.set(`${c.sheetId}:${c.row - 1}:${c.column - 1}`, c);
  const arrayAt = (sheet: number, row: number, col: number): boolean => {
    try {
      return loaded.engine.isArrayCell({ sheet, row, col });
    } catch (error) {
      rethrowFault(error);
      return false;
    }
  };
  const anchorOf = (sheet: number, row0: number, col0: number): FormulaCell | undefined => {
    if (!arrayAt(sheet, row0, col0)) return undefined;
    const precedentsText = (row: number, col: number): string =>
      JSON.stringify(loaded.engine.precedents({ kind: 'cell', sheet, row, col }));
    const wanted = precedentsText(row0, col0);
    let row = row0;
    let col = col0;
    for (;;) {
      const hit = byEngineAddress.get(`${sheet}:${row}:${col}`);
      if (hit !== undefined && precedentsText(row, col) === wanted) return hit;
      if (row > 0 && arrayAt(sheet, row - 1, col)) row -= 1;
      else if (col > 0 && arrayAt(sheet, row, col - 1)) col -= 1;
      else return undefined;
    }
  };
  const edges = new Map<string, string[]>();
  for (const origin of cycleCells) {
    const targets = new Set<string>();
    try {
      for (const next of resolvedPrecedents(loaded.engine, {
        kind: 'cell',
        sheet: origin.sheetId,
        row: origin.row - 1,
        col: origin.column - 1,
      })) {
        if (next.kind === 'range') {
          for (const c of cycleCells) {
            if (
              c.sheetId === next.start.sheet &&
              c.row - 1 >= next.start.row &&
              c.row - 1 <= next.end.row &&
              c.column - 1 >= next.start.col &&
              c.column - 1 <= next.end.col
            ) {
              targets.add(c.key);
            }
          }
          continue;
        }
        const hit =
          byEngineAddress.get(`${next.sheet}:${next.row}:${next.col}`) ??
          anchorOf(next.sheet, next.row, next.col);
        if (hit !== undefined) targets.add(hit.key);
      }
    } catch (error) {
      // An ordinary throw while reading the edges of one cell leaves that cell without edges and
      // the analysis goes on (task 16.4). A fault reaches the worker host.
      rethrowFault(error);
      targets.clear();
    }
    edges.set(origin.key, [...targets]);
  }
  const byKey = new Map(cycleCells.map((c) => [c.key, c] as const));
  const groups = findCycles(
    cycleCells.map((c) => c.key),
    edges,
  ).map((group) =>
    group
      .map((key) => byKey.get(key))
      .filter((c): c is FormulaCell => c !== undefined)
      .sort((a, b) => a.sheetIndex - b.sheetIndex || a.row - b.row || a.column - b.column),
  );
  const inCycle = new Set(groups.flat().map((c) => c.key));

  const findings: Finding[] = [];
  for (const cell of cells) {
    if (inCycle.has(cell.key) || marks.has(cell.key)) continue;
    const errorType = errorTypeOf(cell.value);
    if (errorType === undefined) continue;
    findings.push(
      errorValueFinding({ sheet: cell.sheet, address: cell.address }, cell.formula, codeOf(errorType)),
    );
  }
  const orderedGroups = groups
    .filter((g) => g.length > 0)
    .sort((a, b) => {
      const x = a[0] as FormulaCell;
      const y = b[0] as FormulaCell;
      return x.sheetIndex - y.sheetIndex || x.row - y.row || x.column - y.column;
    });
  for (const group of orderedGroups) {
    findings.push(
      circularReferenceFinding(
        group.map((c) => ({ cell: { sheet: c.sheet, address: c.address }, formula: c.formula })),
      ),
    );
  }
  return { findings };
}
