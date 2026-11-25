import { formatCellAddress, parseCellAddress } from '../../model/address';
import { circularReferenceFinding, errorValueFinding } from '../../model/findings';
import type { CannotTestReason, ErrorCode, Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { isNetworkDisabledError } from '../../worker/lockdown';
import { EngineFaultError, ERROR_TYPE_TO_CODE } from '../cellResult';
import { findCycles } from '../graph/cycles';
import type { EngineNode, EngineValue } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import { markKey } from './marks';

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
  marks: ReadonlyMap<string, readonly CannotTestReason[]>,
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
        if (error instanceof EngineFaultError || isNetworkDisabledError(error)) throw error;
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
  // followed through to the workbook cells it reads, each node once.
  const cycleCells = cells.filter((c) => errorTypeOf(c.value) === 'CYCLE');
  const byEngineAddress = new Map<string, FormulaCell>();
  for (const c of cycleCells) byEngineAddress.set(`${c.sheetId}:${c.row - 1}:${c.column - 1}`, c);
  const edges = new Map<string, string[]>();
  for (const origin of cycleCells) {
    const targets = new Set<string>();
    const seen = new Set<string>();
    const pending: EngineNode[] = [
      { kind: 'cell', sheet: origin.sheetId, row: origin.row - 1, col: origin.column - 1 },
    ];
    while (pending.length > 0) {
      const node = pending.pop() as EngineNode;
      for (const next of loaded.engine.precedents(node)) {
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
        if (next.sheet >= 0) {
          const hit = byEngineAddress.get(`${next.sheet}:${next.row}:${next.col}`);
          if (hit !== undefined) targets.add(hit.key);
          continue;
        }
        const id = `n${next.sheet}:${next.row}:${next.col}`;
        if (seen.has(id)) continue;
        seen.add(id);
        pending.push(next);
      }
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
