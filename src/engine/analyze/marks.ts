import { formatCellAddress, parseCellAddress } from '../../model/address';
import { cannotTestFinding, compareReasons } from '../../model/findings';
import type { CannotTestReason, CellRef, Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import type { CoverBox } from '../../import/arrayCover';
import { collectOwnReasons } from '../formula/ownReasons';
import { propagateMarks } from '../graph/propagate';
import { registeredFunctionNames } from '../hyperformulaAdapter';
import type { EngineNode } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import { indexBoxes } from './boxIndex';
import type { BoxQuery } from './boxIndex';
import { createArgEvaluator } from './evaluateArg';
import type { ArgEvaluator } from './evaluateArg';
import { rethrowFault } from './faults';
import { resolvedPrecedents } from './graphReads';
import { spillBounds } from './spillBounds';
import { createVolatileReach, isVolatileRoot, volatileNameCheck } from './volatileReach';
import type { VolatileReach } from './volatileReach';

// Mark analysis (design, "analyze steps" 1 and 2; requirements 9.1, 9.2, 9.3, 9.8, 9.13). It
// collects the own reasons of every formula cell, finds the cells of live spills through the
// engine, propagates marks to dependents and produces one `cannotTest` Finding per (cell, reason).
//
// The work is proportional to the cells the model lists plus the array ranges, and not to the
// number of cells that the ranges cover: a range is kept as a box (PR #29 review round 1, should
// fix "sparse workbook"). A cell inside a box that nothing else names has no record of its own.
// Requirement 9.8 still asks for a Finding on every covered cell, and `analyzeMarks` writes them
// in row-major order straight from the boxes.

// The key of a cell in `MarkAnalysis.marks`: the model's sheet name, `!`, the canonical address.
export function markKey(sheet: string, address: string): string {
  return `${sheet}!${address}`;
}

// What the other analyses read from the marks.
export interface ReadonlyMarks {
  get(key: string): readonly CannotTestReason[] | undefined;
  has(key: string): boolean;
}

interface Placed {
  row: number;
  column: number;
}

function mergeIntervals(active: readonly CoverBox[]): [number, number][] {
  if (active.length === 1) {
    const only = active[0] as CoverBox;
    return [[only.column1, only.column2]];
  }
  const sorted = active
    .map((b): [number, number] => [b.column1, b.column2])
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last !== undefined && interval[0] <= last[1] + 1) last[1] = Math.max(last[1], interval[1]);
    else merged.push([interval[0], interval[1]]);
  }
  return merged;
}

// Visits, in row order, every row that a box covers or a placed cell sits in. `visit` gets the row,
// the column intervals of the boxes on that row (merged, in column order) and the placed cells of
// that row (`placed` must be in row-major order). The work is proportional to the number of rows
// visited and the number of boxes, not to the number of cells.
function sweepRows<M extends Placed>(
  boxes: readonly CoverBox[],
  placed: readonly M[],
  visit: (row: number, intervals: readonly (readonly [number, number])[], inRow: M[]) => void,
): void {
  const byStart = [...boxes].sort((a, b) => a.row1 - b.row1);
  let active: CoverBox[] = [];
  let next = 0;
  let at = 0;
  let row = 0;
  for (;;) {
    while (next < byStart.length && (byStart[next] as CoverBox).row1 <= row) {
      active.push(byStart[next] as CoverBox);
      next += 1;
    }
    if (active.some((b) => b.row2 < row)) active = active.filter((b) => b.row2 >= row);
    const placedRow = placed[at]?.row ?? Infinity;
    if (active.length === 0 && placedRow !== row) {
      const jump = Math.min(placedRow, byStart[next]?.row1 ?? Infinity);
      if (jump === Infinity) return;
      row = jump;
      continue;
    }
    const inRow: M[] = [];
    while (at < placed.length && (placed[at] as M).row === row) {
      inRow.push(placed[at] as M);
      at += 1;
    }
    visit(row, active.length === 0 ? [] : mergeIntervals(active), inRow);
    row += 1;
  }
}

// The reasons per marked cell. A cell that a box covers and nothing else names reads as the
// box's reasons; every other marked cell has an entry of its own. `get`, `has` and `keys` read it
// like a Map keyed `Sheet!Address`.
export class MarkTable implements ReadonlyMarks {
  private readonly entries: ReadonlyMap<string, CannotTestReason[]>;
  private readonly boxes: ReadonlyMap<string, readonly CoverBox[]>;
  private readonly boxReasons: readonly CannotTestReason[];
  private readonly indexes = new Map<string, BoxQuery>();

  constructor(
    entries: ReadonlyMap<string, CannotTestReason[]>,
    boxes: ReadonlyMap<string, readonly CoverBox[]>,
    boxReasons: readonly CannotTestReason[],
  ) {
    this.entries = entries;
    this.boxes = boxReasons.length === 0 ? new Map() : boxes;
    this.boxReasons = boxReasons;
  }

  // The key as `analyzeMarks` writes it: the sheet name, `!`, the canonical address. Any other
  // spelling that `parseCellAddress` accepts (`$b$2`, `b2`) is read as that cell, so a caller
  // that misses the canonical form still gets the full answer, never part of it.
  private canonical(key: string): string | undefined {
    const bang = key.lastIndexOf('!');
    if (bang < 0) return undefined;
    const at = parseCellAddress(key.slice(bang + 1));
    if (!at.ok) return undefined;
    return markKey(key.slice(0, bang), formatCellAddress(at.column, at.row));
  }

  private inBox(key: string): boolean {
    const bang = key.lastIndexOf('!');
    if (bang < 0) return false;
    const at = parseCellAddress(key.slice(bang + 1));
    if (!at.ok) return false;
    const sheet = key.slice(0, bang);
    let index = this.indexes.get(sheet);
    if (index === undefined) {
      index = indexBoxes(this.boxes.get(sheet) ?? []);
      this.indexes.set(sheet, index);
    }
    return index(at.column, at.row, at.column, at.row, () => true);
  }

  get(key: string): readonly CannotTestReason[] | undefined {
    const own = this.entries.get(key);
    if (own !== undefined) return own;
    const canonical = this.canonical(key);
    const named = canonical === undefined ? undefined : this.entries.get(canonical);
    if (named !== undefined) return named;
    return this.inBox(key) ? this.boxReasons : undefined;
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  // The number of marked cells. Walks the boxes row by row, so it costs a row of work per row.
  get size(): number {
    let covered = 0;
    for (const boxes of this.boxes.values()) {
      sweepRows(boxes, [] as Placed[], (_row, intervals) => {
        for (const [a, b] of intervals) covered += b - a + 1;
      });
    }
    let named = 0;
    for (const key of this.entries.keys()) if (this.inBox(key)) named += 1;
    return this.entries.size + covered - named;
  }

  // Every marked key: the cells with an entry first, then the other cells of the boxes. It builds
  // the whole list, so it is for tests and small workbooks.
  keys(): string[] {
    const keys = [...this.entries.keys()];
    for (const [sheet, boxes] of this.boxes) {
      sweepRows(boxes, [] as Placed[], (row, intervals) => {
        for (const [a, b] of intervals) {
          for (let column = a; column <= b; column += 1) {
            const key = markKey(sheet, formatCellAddress(column, row));
            if (!this.entries.has(key)) keys.push(key);
          }
        }
      });
    }
    return keys;
  }
}

export interface MarkAnalysis {
  /** Every marked cell, with its reasons in the order of 9.2 (own reasons and `upstream`). */
  marks: MarkTable;
  /** One Finding per (cell, reason): sheet order, then row-major, then 9.2 order. */
  findings: Finding[];
  /** Which lookup arguments are volatile (design, Components, "Volatile reach"), for the lookup
   * analysis, which must skip the same arguments as the `matchEmptyText` check here. */
  volatileReach: VolatileReach;
}

interface Cell extends Placed {
  sheetIndex: number;
  sheet: string;
  address: string;
  key: string;
  /** The model's formula text, or '' for a cell the model does not list as a formula. */
  text: string;
  listed: boolean;
}

function fromValueIsParseError(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'errorType' in value && value.errorType === 'ERROR';
}

function byPosition(a: Cell, b: Cell): number {
  return a.sheetIndex - b.sheetIndex || a.row - b.row || a.column - b.column;
}

export function analyzeMarks(
  loaded: LoadedWorkbook,
  model: WorkbookModel,
  evaluate: ArgEvaluator = createArgEvaluator(loaded),
): MarkAnalysis {
  const supported = new Set(registeredFunctionNames().map((n) => n.toUpperCase()));
  const sheetIndexById = new Map<number, number>();
  model.sheets.forEach((sheet, index) => {
    try {
      const id = loaded.engine.sheetId(sheet.name);
      if (id !== undefined) sheetIndexById.set(id, index);
    } catch (error) {
      // An ordinary throw leaves this one sheet out of the dependents map and the other sheets
      // are analyzed (task 16.4).
      rethrowFault(error);
    }
  });

  // The boxes of each sheet: the annotated array ranges, and the rectangles of live spills.
  const boxesBySheet: CoverBox[][] = model.sheets.map((sheet) => [
    ...(loaded.cellKinds.get(sheet.name)?.arrays ?? []),
  ]);
  // One index per sheet, built on first use and dropped when a box is added to the sheet.
  const boxIndexes: (BoxQuery | undefined)[] = [];
  const boxIndexOf = (sheetIndex: number): BoxQuery => {
    let index = boxIndexes[sheetIndex];
    if (index === undefined) {
      index = indexBoxes(boxesBySheet[sheetIndex] ?? []);
      boxIndexes[sheetIndex] = index;
    }
    return index;
  };
  const inBoxes = (sheetIndex: number, column: number, row: number): boolean =>
    boxIndexOf(sheetIndex)(column, row, column, row, () => true);

  // The reasons of a cell that has no formula text and lies in a box: the array reason (9.8).
  const boxReasons = collectOwnReasons(
    { text: '', isArray: true, isParsable: true },
    {
      sheet: '',
      isSupported: (name) => supported.has(name),
      names: loaded.names,
      links: model.externalLinks,
      evaluateArg: () => ({ type: 'empty' }),
    },
  );

  const own = new Map<string, CannotTestReason[]>();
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
    if (text === null && inBoxes(sheetIndex, column, row)) own.set(key, [...boxReasons]);
    return cell;
  };

  // The cells to analyze: every formula cell of the model. The cells of an annotated array range
  // that the model does not list have no formula text of their own and are not given records.
  model.sheets.forEach((sheet, sheetIndex) => {
    for (const cell of sheet.cells) {
      if (cell.kind !== 'formula') continue;
      const at = parseCellAddress(cell.address);
      if (at.ok) addCell(sheetIndex, at.column, at.row, cell.formula);
    }
  });

  // Live spills (requirement 9.8; owner decision 2026-11-24, "Spill cells come from the engine").
  // Membership is the engine's public `isArrayCell`. `arrayExtent` gives the anchor: a member
  // belongs to the array of a listed cell when the extent it reports names that cell as its anchor.
  // The rectangle of an array is the run of members below the anchor and the run to its right,
  // clipped to the sheet limits. The extent's own rectangle is not used as the box: HyperFormula
  // 3.5.0 maps the array vertex over its predicted size, then reports the shrunken result size
  // (one match gives one row) or an infinite end row (a whole column with no match), while
  // `isArrayCell` still holds for every mapped cell (PR #29 review round 3, blocking 1 and 2). The
  // cost is one `isArrayCell` read for each listed cell and one more for each member found in the
  // two runs, so it follows the cells the Findings cover. A read that throws leaves the cell
  // without a box (task 16.4).
  const listed = [...cells.values()].sort(byPosition);
  const knownBoxes = new Set<string>();
  const boxId = (sheetIndex: number, box: CoverBox): string =>
    `${sheetIndex}:${box.column1}:${box.row1}:${box.column2}:${box.row2}`;
  boxesBySheet.forEach((boxes, sheetIndex) => {
    for (const box of boxes) knownBoxes.add(boxId(sheetIndex, box));
  });
  for (const cell of listed) {
    try {
      const id = loaded.engine.sheetId(cell.sheet);
      if (id === undefined) continue;
      const bounds = spillBounds(loaded.engine, id, cell.row - 1, cell.column - 1);
      if (bounds === undefined) continue;
      const box: CoverBox = {
        column1: cell.column,
        row1: cell.row,
        column2: bounds.lastColumn + 1,
        row2: bounds.lastRow + 1,
      };
      if (box.column1 === box.column2 && box.row1 === box.row2) continue;
      if (knownBoxes.has(boxId(cell.sheetIndex, box))) continue;
      knownBoxes.add(boxId(cell.sheetIndex, box));
      boxesBySheet[cell.sheetIndex]?.push(box);
      boxIndexes[cell.sheetIndex] = undefined;
    } catch (error) {
      rethrowFault(error);
    }
  }

  // Dependents as workbook cells. The engine reports a range or a named expression where a cell
  // reads through one, so those nodes are followed until cells are reached. Each node is followed
  // once, so a name that depends on itself ends. A throw while reading one cell's dependents gives
  // that cell none (task 16.4).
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
    if (origin === undefined) return [];
    const found = new Set<string>();
    try {
      const id = loaded.engine.sheetId(origin.sheet);
      if (id === undefined) return [];
      const seen = new Set<string>();
      const pending: EngineNode[] = [
        { kind: 'cell', sheet: id, row: origin.row - 1, col: origin.column - 1 },
      ];
      while (pending.length > 0) {
        const node = pending.pop() as EngineNode;
        let nexts: EngineNode[];
        try {
          nexts = loaded.engine.dependents(node);
        } catch (error) {
          // A failed read of one range or name loses only what that node leads to; the direct
          // dependents already found stay (task 16.4).
          rethrowFault(error);
          continue;
        }
        for (const next of nexts) {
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
    } catch (error) {
      rethrowFault(error);
    }
    return [...found];
  };

  // The volatile pass (design, `analyze` step 1): the cells with volatile reach are found before
  // any own reason that evaluates an argument. The roots are the formulas whose own text gives the
  // `volatile` or `volatileViaName` reason, and every cell that reads one, through any chain, is
  // added. Each reach cell stands for itself and for the array it anchors, so a range over the
  // members of a volatile spill reads it too.
  const volatileName = volatileNameCheck(loaded.names);
  const inReach = new Set<string>();
  const pendingReach: string[] = [];
  for (const cell of listed) {
    if (isVolatileRoot(cell.text, cell.sheet, volatileName)) {
      inReach.add(cell.key);
      pendingReach.push(cell.key);
    }
  }
  while (pendingReach.length > 0) {
    for (const key of dependentsOf(pendingReach.pop() as string)) {
      if (inReach.has(key)) continue;
      inReach.add(key);
      pendingReach.push(key);
    }
  }
  const reachBoxes = new Map<string, CoverBox[]>();
  for (const key of inReach) {
    const cell = cells.get(key);
    if (cell === undefined) continue;
    const boxes = reachBoxes.get(cell.sheet) ?? [];
    reachBoxes.set(cell.sheet, boxes);
    boxes.push({ column1: cell.column, row1: cell.row, column2: cell.column, row2: cell.row });
    boxIndexOf(cell.sheetIndex)(cell.column, cell.row, cell.column, cell.row, (box) => {
      if (box.column1 === cell.column && box.row1 === cell.row) boxes.push(box);
    });
  }
  const volatileReach = createVolatileReach(reachBoxes, loaded.names, volatileName);

  // Own reasons of every listed cell.
  for (const cell of listed) {
    try {
      const isArray = loaded.holdsArrayFormula(cell.sheet, cell.address);
      // A formula the engine could not parse is unparsable (9.7). A readable formula that returns
      // `#ERROR!` (the error literal, or a reader of an unparsable cell) is not. The engine's own
      // parse failure tells them apart, not the number of precedents. Only a cell with its own
      // text can be unreadable.
      const id = loaded.engine.sheetId(cell.sheet);
      let isParsable = true;
      if (id !== undefined) {
        const node = { sheet: id, row: cell.row - 1, col: cell.column - 1 };
        isParsable = !(fromValueIsParseError(loaded.engine.cellValue(node)) && loaded.engine.isParseFailure(node));
      }
      const reasons = collectOwnReasons(
        { text: cell.text, isArray, isParsable },
        {
          sheet: cell.sheet,
          isSupported: (name) => supported.has(name),
          names: loaded.names,
          links: model.externalLinks,
          // A volatile argument is not evaluated, so no draw decides the mark (blocking 1 above).
          evaluateArg: (expression) =>
            volatileReach.argumentIsVolatile(expression, cell.sheet)
              ? { type: 'error' }
              : evaluate(expression, { sheet: cell.sheet, row: cell.row, column: cell.column }),
        },
      );
      if (reasons.length > 0) own.set(cell.key, reasons);
    } catch (error) {
      // An ordinary throw leaves this cell without its own reasons and the load goes on
      // (task 16.4). A fault or a disabled network call reaches the worker host.
      rethrowFault(error);
    }
  }

  // The cells of a box that a listed formula reads are the roots that can have dependents. The
  // engine has no vertex for a cell nothing reads, so no other cell of a box has a dependent. Of
  // the cells of a box that one formula reads, the first in row-major order is the root that
  // reaches the formula first, so that cell stands for the others (design, "Cycles and
  // propagation": at equal distance the root listed first wins).
  const manyCells = boxesBySheet.map((boxes) =>
    boxes.filter((b) => b.column2 > b.column1 || b.row2 > b.row1),
  );
  const manyIndexes = manyCells.map((boxes) => (boxes.length > 0 ? indexBoxes(boxes) : undefined));
  if (manyCells.some((boxes) => boxes.length > 0)) {
    for (const cell of listed) {
      try {
        const id = loaded.engine.sheetId(cell.sheet);
        if (id === undefined) continue;
        const reads = resolvedPrecedents(loaded.engine, {
          kind: 'cell',
          sheet: id,
          row: cell.row - 1,
          col: cell.column - 1,
        });
        for (const node of reads) {
          const sheetIndex = sheetIndexById.get(node.kind === 'range' ? node.start.sheet : node.sheet);
          if (sheetIndex === undefined) continue;
          const first = node.kind === 'range' ? node.start : node;
          const last = node.kind === 'range' ? node.end : node;
          // The boxes that overlap the read, from the index: the work follows the boxes the read
          // touches, not every box of the sheet (PR #29 review round 3, should fix).
          const touched: CoverBox[] = [];
          manyIndexes[sheetIndex]?.(first.col + 1, first.row + 1, last.col + 1, last.row + 1, (box) => {
            touched.push(box);
          });
          for (const box of touched) {
            const column = Math.max(box.column1, first.col + 1);
            const row = Math.max(box.row1, first.row + 1);
            addCell(sheetIndex, column, row, null);
          }
        }
      } catch (error) {
        rethrowFault(error);
      }
    }
  }

  const roots = [...cells.values()]
    .filter((c) => own.has(c.key))
    .sort(byPosition)
    .map((c) => c.key);
  const upstream = propagateMarks(roots, dependentsOf);

  const entries = new Map<string, CannotTestReason[]>();
  for (const [key, reasons] of own) entries.set(key, [...reasons]);
  for (const [key, originKey] of upstream) {
    const origin = cells.get(originKey);
    if (origin === undefined) continue;
    const ref: CellRef = { sheet: origin.sheet, address: origin.address };
    const reasons = entries.get(key) ?? [];
    reasons.push({ type: 'upstream', upstream: ref });
    entries.set(key, reasons);
  }
  for (const reasons of entries.values()) reasons.sort(compareReasons);

  const boxesByName = new Map<string, readonly CoverBox[]>();
  model.sheets.forEach((sheet, index) => boxesByName.set(sheet.name, boxesBySheet[index] ?? []));
  const marks = new MarkTable(entries, boxesByName, boxReasons);

  // One Finding per (cell, reason), in sheet then row-major order. The cells with an entry and
  // the other cells of the boxes are interleaved row by row.
  const findings: Finding[] = [];
  const named = [...cells.values()].filter((c) => entries.has(c.key)).sort(byPosition);
  model.sheets.forEach((sheet, sheetIndex) => {
    const placed = named.filter((c) => c.sheetIndex === sheetIndex);
    const boxes = boxReasons.length === 0 ? [] : (boxesBySheet[sheetIndex] ?? []);
    const emitNamed = (cell: Cell): void => {
      for (const reason of entries.get(cell.key) ?? []) {
        findings.push(
          cannotTestFinding({ sheet: cell.sheet, address: cell.address }, cell.text, reason),
        );
      }
    };
    const emitBox = (column: number, row: number): void => {
      const ref: CellRef = { sheet: sheet.name, address: formatCellAddress(column, row) };
      for (const reason of boxReasons) findings.push(cannotTestFinding(ref, '', reason));
    };
    sweepRows(boxes, placed, (row, intervals, inRow) => {
      let next = 0;
      for (const [a, b] of intervals) {
        while (next < inRow.length && (inRow[next] as Cell).column < a) emitNamed(inRow[next++] as Cell);
        for (let column = a; column <= b; column += 1) {
          if (next < inRow.length && (inRow[next] as Cell).column === column) {
            emitNamed(inRow[next++] as Cell);
          } else {
            emitBox(column, row);
          }
        }
      }
      while (next < inRow.length) emitNamed(inRow[next++] as Cell);
    });
  });
  return { marks, findings, volatileReach };
}
