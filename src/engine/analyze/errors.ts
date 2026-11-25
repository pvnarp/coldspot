import { formatCellAddress, parseCellAddress } from '../../model/address';
import { circularReferenceFinding, errorValueFinding } from '../../model/findings';
import type { ErrorCode, Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { ERROR_TYPE_TO_CODE } from '../cellResult';
import { findCycles } from '../graph/cycles';
import type { EngineArrayExtent, EngineRange, EngineValue } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import { rethrowFault } from './faults';
import { resolvedPrecedents } from './graphReads';
import { markKey } from './marks';
import type { ReadonlyMarks } from './marks';
import type { CoverBox } from '../../import/arrayCover';
import { indexBoxes } from './boxIndex';
import type { BoxQuery } from './boxIndex';
import { spillBounds } from './spillBounds';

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

/** Work counters for tests. `cycleProbes` counts the cycle-cell boxes compared with a range. */
export interface ErrorStats {
  cycleProbes: number;
}

export function analyzeErrors(
  loaded: LoadedWorkbook,
  model: WorkbookModel,
  marks: ReadonlyMarks,
  stats?: ErrorStats,
): ErrorAnalysis {
  // Every formula cell of the model, in sheet (tab) order, then row-major order.
  const cells: FormulaCell[] = [];
  model.sheets.forEach((sheet, sheetIndex) => {
    let sheetId: number | undefined;
    try {
      sheetId = loaded.engine.sheetId(sheet.name);
    } catch (error) {
      // An ordinary throw skips this one sheet and the others are analyzed (task 16.4).
      rethrowFault(error);
      return;
    }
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
  // array (spill) result is an edge to the formula cell that holds the array, and a read of a range
  // is an edge to every cycle cell whose array footprint the range touches. Both use the finite
  // bounds of the array (`spillBounds`, shared with the mark pass): the anchor and the run of
  // members the engine reports, never the extent's own range, which an errored array keeps at its
  // predicted size, possibly infinite (PR #29 review round 4, blocking 1).
  const cycleCells = cells.filter((c) => errorTypeOf(c.value) === 'CYCLE');
  const byEngineAddress = new Map<string, FormulaCell>();
  for (const c of cycleCells) byEngineAddress.set(`${c.sheetId}:${c.row - 1}:${c.column - 1}`, c);
  const footprints = new Map<string, EngineRange>();
  for (const c of cycleCells) {
    try {
      const bounds = spillBounds(loaded.engine, c.sheetId, c.row - 1, c.column - 1);
      if (bounds !== undefined) {
        footprints.set(c.key, {
          start: { sheet: c.sheetId, row: bounds.firstRow, col: bounds.firstColumn },
          end: { sheet: c.sheetId, row: bounds.lastRow, col: bounds.lastColumn },
        });
      }
    } catch (error) {
      // An ordinary throw leaves this cell without a footprint (task 16.4).
      rethrowFault(error);
    }
  }
  const insideFootprint = (key: string, sheet: number, row: number, col: number): boolean => {
    const own = footprints.get(key);
    return (
      own !== undefined &&
      own.start.sheet === sheet &&
      row >= own.start.row &&
      row <= own.end.row &&
      col >= own.start.col &&
      col <= own.end.col
    );
  };
  const anchorOf = (sheet: number, row0: number, col0: number): FormulaCell | undefined => {
    let extent: EngineArrayExtent | undefined;
    try {
      extent = loaded.engine.arrayExtent({ sheet, row: row0, col: col0 });
    } catch (error) {
      rethrowFault(error);
      return undefined;
    }
    if (extent === undefined) return undefined;
    const anchor = byEngineAddress.get(`${extent.anchor.sheet}:${extent.anchor.row}:${extent.anchor.col}`);
    return anchor !== undefined && insideFootprint(anchor.key, sheet, row0, col0) ? anchor : undefined;
  };
  // Each cycle cell as boxes, its own cell and its array footprint, indexed per sheet, so a range
  // is compared only with the boxes it can overlap and not with every cycle cell of its sheet (PR
  // #30 review round 2, should fix 9; round 1 split the scan by sheet). A range touches a cell
  // when it holds the cell or overlaps its footprint, as before.
  const ordinal = new Map<string, number>();
  cycleCells.forEach((c, i) => ordinal.set(c.key, i));
  const boxOwners = new Map<string, string[]>();
  const boxesBySheet = new Map<number, CoverBox[]>();
  const boxKey = (sheet: number, b: CoverBox): string => `${sheet}:${b.column1}:${b.row1}:${b.column2}:${b.row2}`;
  const addBox = (c: FormulaCell, box: CoverBox): void => {
    const key = boxKey(c.sheetId, box);
    const owners = boxOwners.get(key);
    if (owners !== undefined) {
      owners.push(c.key);
      return;
    }
    boxOwners.set(key, [c.key]);
    const list = boxesBySheet.get(c.sheetId);
    if (list === undefined) boxesBySheet.set(c.sheetId, [box]);
    else list.push(box);
  };
  for (const c of cycleCells) {
    addBox(c, { column1: c.column - 1, row1: c.row - 1, column2: c.column - 1, row2: c.row - 1 });
    const own = footprints.get(c.key);
    if (own !== undefined) {
      addBox(c, { column1: own.start.col, row1: own.start.row, column2: own.end.col, row2: own.end.row });
    }
  }
  const queries = new Map<number, BoxQuery>();
  const onProbe = stats === undefined ? undefined : (): void => void (stats.cycleProbes += 1);
  for (const [sheet, boxes] of boxesBySheet) queries.set(sheet, indexBoxes(boxes, onProbe));
  // The cycle cells that one range expression touches, computed once for each distinct range, in
  // the order of `cycleCells`.
  const rangeTargets = new Map<string, string[]>();
  const targetsOfRange = (range: EngineRange): string[] => {
    const { start, end } = range;
    const id = `${start.sheet}:${start.row}:${start.col}:${end.row}:${end.col}`;
    let found = rangeTargets.get(id);
    if (found === undefined) {
      const hits = new Set<string>();
      queries.get(start.sheet)?.(start.col, start.row, end.col, end.row, (box) => {
        for (const key of boxOwners.get(boxKey(start.sheet, box)) ?? []) hits.add(key);
      });
      found = [...hits].sort((a, b) => (ordinal.get(a) ?? 0) - (ordinal.get(b) ?? 0));
      rangeTargets.set(id, found);
    }
    return found;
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
          for (const key of targetsOfRange(next)) targets.add(key);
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
