import { formatCellAddress, MAX_COLUMN, MAX_ROW, parseCellAddress } from '../../model/address';
import { cannotTestFinding, compareReasons } from '../../model/findings';
import type { CannotTestReason, CellRef, Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { collectOwnReasons } from '../formula/ownReasons';
import { propagateMarks } from '../graph/propagate';
import { registeredFunctionNames } from '../hyperformulaAdapter';
import type { EngineNode } from '../hyperformulaAdapter';
import { isNetworkDisabledError } from '../../worker/lockdown';
import { EngineFaultError } from '../cellResult';
import type { LoadedWorkbook } from '../loadWorkbook';
import { createArgEvaluator } from './evaluateArg';
import type { ArgEvaluator } from './evaluateArg';

// Mark analysis (design, "analyze steps" 1 and 2; requirements 9.1, 9.2, 9.3, 9.8, 9.13). It
// collects the own reasons of every formula cell, finds the cells of live spills through the
// engine, propagates marks to dependents and produces one `cannotTest` Finding per (cell, reason).

// The key of a cell in `MarkAnalysis.marks`: the model's sheet name, `!`, the canonical address.
export function markKey(sheet: string, address: string): string {
  return `${sheet}!${address}`;
}

export interface MarkAnalysis {
  /** Every marked cell, with its reasons in the order of 9.2 (own reasons and `upstream`). */
  marks: Map<string, CannotTestReason[]>;
  /** One Finding per (cell, reason): sheet order, then row-major, then 9.2 order. */
  findings: Finding[];
}

interface Cell {
  sheetIndex: number;
  sheet: string;
  row: number; // 1-based
  column: number; // 1-based
  address: string;
  key: string;
  /** The model's formula text, or '' for a cell the model does not list as a formula. */
  text: string;
  listed: boolean;
}

function fromValueIsParseError(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'errorType' in value && value.errorType === 'ERROR';
}

export function analyzeMarks(
  loaded: LoadedWorkbook,
  model: WorkbookModel,
  evaluate: ArgEvaluator = createArgEvaluator(loaded),
): MarkAnalysis {
  const supported = new Set(registeredFunctionNames().map((n) => n.toUpperCase()));
  const sheetIndexById = new Map<number, number>();
  model.sheets.forEach((sheet, index) => {
    const id = loaded.engine.sheetId(sheet.name);
    if (id !== undefined) sheetIndexById.set(id, index);
  });

  const cells = new Map<string, Cell>();
  const addCell = (sheetIndex: number, column: number, row: number, text: string | null): Cell => {
    const sheet = model.sheets[sheetIndex]?.name ?? '';
    const address = formatCellAddress(column, row);
    const key = markKey(sheet, address);
    const existing = cells.get(key);
    if (existing !== undefined) return existing;
    const cell: Cell = {
      sheetIndex,
      sheet,
      row,
      column,
      address,
      key,
      text: text ?? '',
      listed: text !== null,
    };
    cells.set(key, cell);
    return cell;
  };

  // The cells to analyze: every formula cell of the model, and every cell of an annotated array
  // range (it has no formula text of its own).
  model.sheets.forEach((sheet, sheetIndex) => {
    for (const cell of sheet.cells) {
      if (cell.kind !== 'formula') continue;
      const at = parseCellAddress(cell.address);
      if (at.ok) addCell(sheetIndex, at.column, at.row, cell.formula);
    }
    const kinds = loaded.cellKinds.get(sheet.name);
    for (const box of kinds?.arrays ?? []) {
      for (let row = box.row1; row <= box.row2; row += 1) {
        for (let column = box.column1; column <= box.column2; column += 1) {
          addCell(sheetIndex, column, row, null);
        }
      }
    }
  });

  // Live spills. The adapter has no read that lists the cells of a spill, so each cell that holds
  // an array formula is probed to the right and downward through the loaded workbook's queries,
  // and every neighbour that is a formula cell holding an array formula is visited in turn. A line
  // stops at the first cell that is not one, or at the sheet limit.
  const isArrayFormulaCell = (sheet: string, column: number, row: number): boolean => {
    const address = formatCellAddress(column, row);
    return loaded.cellKind(sheet, address) === 'formula' && loaded.holdsArrayFormula(sheet, address);
  };
  const queue: Cell[] = [...cells.values()].filter((c) =>
    isArrayFormulaCell(c.sheet, c.column, c.row),
  );
  for (let head = 0; head < queue.length; head += 1) {
    const from = queue[head] as Cell;
    const neighbours: [number, number][] = [
      [from.column + 1, from.row],
      [from.column, from.row + 1],
    ];
    for (const [column, row] of neighbours) {
      if (column > MAX_COLUMN || row > MAX_ROW) continue;
      if (cells.has(markKey(from.sheet, formatCellAddress(column, row)))) continue;
      if (!isArrayFormulaCell(from.sheet, column, row)) continue;
      queue.push(addCell(from.sheetIndex, column, row, null));
    }
  }

  const ordered = [...cells.values()].sort(
    (a, b) => a.sheetIndex - b.sheetIndex || a.row - b.row || a.column - b.column,
  );

  const own = new Map<string, CannotTestReason[]>();
  for (const cell of ordered) {
    try {
      const isArray = loaded.holdsArrayFormula(cell.sheet, cell.address);
      // A formula the engine could not read shows as the generic error. Only a cell with its own
      // text can be unreadable.
      const id = loaded.engine.sheetId(cell.sheet);
      const isParsable =
        !cell.listed ||
        id === undefined ||
        !fromValueIsParseError(
          loaded.engine.cellValue({ sheet: id, row: cell.row - 1, col: cell.column - 1 }),
        );
      const reasons = collectOwnReasons(
        { text: cell.text, isArray, isParsable },
        {
          sheet: cell.sheet,
          isSupported: (name) => supported.has(name),
          names: loaded.names,
          links: model.externalLinks,
          evaluateArg: (expression) =>
            evaluate(expression, { sheet: cell.sheet, row: cell.row, column: cell.column }),
        },
      );
      if (reasons.length > 0) own.set(cell.key, reasons);
    } catch (error) {
      // An ordinary throw leaves this cell without its own reasons and the load goes on
      // (task 16.4). A fault or a disabled network call reaches the worker host.
      if (error instanceof EngineFaultError || isNetworkDisabledError(error)) throw error;
    }
  }

  // Dependents as workbook cells. The engine reports a range or a named expression where a cell
  // reads through one, so those nodes are followed until cells are reached. Each node is followed
  // once, so a name that depends on itself ends.
  const refOf = (node: EngineNode & { kind: 'cell' }): Cell | undefined => {
    const sheetIndex = sheetIndexById.get(node.sheet);
    if (sheetIndex === undefined) return undefined;
    return addCell(sheetIndex, node.col + 1, node.row + 1, null);
  };
  const nodeKey = (node: EngineNode): string =>
    node.kind === 'range'
      ? `r${node.start.sheet}:${node.start.row}:${node.start.col}:${node.end.row}:${node.end.col}`
      : `c${node.sheet}:${node.row}:${node.col}`;
  const dependentsOf = (key: string): string[] => {
    const origin = cells.get(key);
    const id = origin === undefined ? undefined : loaded.engine.sheetId(origin.sheet);
    if (origin === undefined || id === undefined) return [];
    const found = new Set<string>();
    const seen = new Set<string>();
    const pending: EngineNode[] = [
      { kind: 'cell', sheet: id, row: origin.row - 1, col: origin.column - 1 },
    ];
    while (pending.length > 0) {
      const node = pending.pop() as EngineNode;
      for (const next of loaded.engine.dependents(node)) {
        if (next.kind === 'cell' && next.sheet >= 0) {
          const cell = refOf(next);
          if (cell !== undefined) found.add(cell.key);
          continue;
        }
        const id2 = nodeKey(next);
        if (seen.has(id2)) continue;
        seen.add(id2);
        pending.push(next);
      }
    }
    return [...found];
  };

  const roots = ordered.filter((c) => own.has(c.key)).map((c) => c.key);
  const upstream = propagateMarks(roots, dependentsOf);

  const marks = new Map<string, CannotTestReason[]>();
  for (const [key, reasons] of own) marks.set(key, [...reasons]);
  for (const [key, originKey] of upstream) {
    const origin = cells.get(originKey);
    if (origin === undefined) continue;
    const ref: CellRef = { sheet: origin.sheet, address: origin.address };
    const reasons = marks.get(key) ?? [];
    reasons.push({ type: 'upstream', upstream: ref });
    marks.set(key, reasons);
  }
  for (const reasons of marks.values()) reasons.sort(compareReasons);

  const findings: Finding[] = [];
  for (const cell of [...cells.values()].sort(
    (a, b) => a.sheetIndex - b.sheetIndex || a.row - b.row || a.column - b.column,
  )) {
    const reasons = marks.get(cell.key);
    if (reasons === undefined) continue;
    for (const reason of reasons) {
      findings.push(
        cannotTestFinding({ sheet: cell.sheet, address: cell.address }, cell.text, reason),
      );
    }
  }
  return { marks, findings };
}
