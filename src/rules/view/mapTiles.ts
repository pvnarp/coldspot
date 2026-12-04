// The Workbook_Map model (spec 3, Requirement 10; design "Workbook map model"). Pure: no DOM or
// React, no engine message. Built from the Workbook_Model, the Findings and the Rules the page holds.

import type { Finding } from '../../model/findings';
import { formatCellAddress, parseCellAddress } from '../../model/address';
import type { WorkbookModel } from '../../model/workbook';
import { validateBinding } from '../binding/validate';
import { buildCellIndex, sheetKey } from '../cellIndex';
import { cellLabel } from '../sentence/cellLabel';
import type { RuleEntry } from '../state/rulesState';
import type { ResolvedBinding, ResolvedCell, RuleId } from '../types';
import type { TestableCount } from './testableCount';

/** In the order of Requirement 10, criteria 8 and 9: the first class that applies wins. */
export type TileClass = 'broken' | 'input' | 'cannotTest' | 'testable' | 'typed';
const CLASS_ORDER: readonly TileClass[] = ['broken', 'input', 'cannotTest', 'testable', 'typed'];

export const TILE_LIMIT = 2500;
/** A sheet in cells mode wider or taller than this is drawn as a window around the rule cells. */
export const MAP_WINDOW_COLS = 50;
export const MAP_WINDOW_ROWS = 50;
/** Cells of margin around the cells that rules use, in a window. */
const WINDOW_MARGIN = 2;
/** The most blocks along one side in blocks mode (50 by 50 is the 2,500 limit). */
const BLOCK_GRID_LIMIT = 50;

export interface MapTileView {
  cls: TileClass;
  row: number;
  col: number;
  label?: string;
  ruleId?: RuleId;
  range?: string;
  /** The sheet the tile belongs to. Set by `mapView`. */
  sheet?: string;
  /** The real A1 address of the cell; in blocks mode, of the first cell of the block. Set by `mapView`. */
  address?: string;
}
export interface MapSheet {
  name: string;
  hidden: boolean;
  summary: string;
  mode: 'cells' | 'blocks';
  /** Sheet column and row (1-based) of drawn column 0 and row 0. Set by `mapView`. */
  originCol?: number;
  originRow?: number;
  /** The A1 range the sheet uses, and the range drawn (the same unless `windowed`). Empty sheet: absent. */
  usedRange?: string;
  shownRange?: string;
  windowed?: boolean;
  /** Columns and rows of the drawn grid: cells in cells mode, blocks in blocks mode. */
  cols: number;
  rows: number;
  /** Cells in one block: 1 and 1 in cells mode. */
  blockRows: number;
  blockCols: number;
  tiles: MapTileView[];
}
export interface MapView {
  sheets: MapSheet[];
  broken: { label: string; ruleId: RuleId }[];
}

function inputCells(binding: ResolvedBinding): ResolvedCell[] {
  switch (binding.kind) {
    case 'direction':
      return [binding.input.cell];
    case 'offsetting':
      return [binding.base.cell, binding.refund, binding.rebooking];
    case 'bounds':
    case 'totals':
      return binding.inputs.map((input) => input.cell);
    case 'resort':
      return binding.block.cells;
  }
}

function brokenCell(binding: ResolvedBinding): ResolvedCell {
  return binding.kind === 'totals' ? binding.total : binding.watched;
}

function keyOf(cell: ResolvedCell): string {
  const parsed = parseCellAddress(cell.address);
  return `${sheetKey(cell.sheet)}!${parsed.ok ? parsed.canonical : cell.address}`;
}

interface PlacedCell {
  row: number;
  col: number;
  address: string;
  cls: TileClass;
  label?: string;
  ruleId?: RuleId;
}

function better(a: TileClass, b: TileClass): TileClass {
  return CLASS_ORDER.indexOf(a) <= CLASS_ORDER.indexOf(b) ? a : b;
}

export function mapView(
  model: WorkbookModel,
  findings: readonly Finding[],
  entries: readonly RuleEntry[],
  count: TestableCount,
): MapView {
  const index = buildCellIndex(model);
  const marked = new Set<string>();
  for (const f of findings) if (f.kind === 'cannotTest') marked.add(keyOf(f.cell));

  const inputs = new Set<string>();
  const brokenAt = new Map<string, { label: string; ruleId: RuleId }>();
  const broken: { label: string; ruleId: RuleId }[] = [];
  for (const { rule, result } of entries) {
    const resolved = validateBinding(rule.spec, index);
    if (!resolved.ok) continue;
    for (const cell of inputCells(resolved.binding)) inputs.add(keyOf(cell));
    const current = result !== null && result.ruleId === rule.id && result.revision === rule.revision;
    if (current && result.status === 'broken') {
      const cell = brokenCell(resolved.binding);
      const target = { label: cellLabel(cell), ruleId: rule.id };
      broken.push(target);
      if (!brokenAt.has(keyOf(cell))) brokenAt.set(keyOf(cell), target);
    }
  }

  const sheets = model.sheets.map((sheet, position): MapSheet => {
    const placed: PlacedCell[] = [];
    let minRow = Infinity;
    let minCol = Infinity;
    let maxRow = 0;
    let maxCol = 0;
    const raw: { row: number; col: number; cls: TileClass; label?: string; ruleId?: RuleId }[] = [];
    for (const cell of sheet.cells) {
      const parsed = parseCellAddress(cell.address);
      if (!parsed.ok) continue;
      const key = `${sheetKey(sheet.name)}!${parsed.canonical}`;
      const target = brokenAt.get(key);
      let cls: TileClass;
      if (target !== undefined) cls = 'broken';
      else if (inputs.has(key)) cls = 'input';
      else if (cell.kind === 'formula') cls = marked.has(key) ? 'cannotTest' : 'testable';
      else cls = 'typed';
      raw.push({ row: parsed.row, col: parsed.column, cls, ...(target === undefined ? {} : target) });
      minRow = Math.min(minRow, parsed.row);
      minCol = Math.min(minCol, parsed.column);
      maxRow = Math.max(maxRow, parsed.row);
      maxCol = Math.max(maxCol, parsed.column);
    }
    for (const r of raw) {
      placed.push({ ...r, address: formatCellAddress(r.col, r.row), row: r.row - minRow, col: r.col - minCol });
    }

    const rows = raw.length === 0 ? 0 : maxRow - minRow + 1;
    const cols = raw.length === 0 ? 0 : maxCol - minCol + 1;
    const usedRange =
      raw.length === 0 ? {} : { usedRange: `${formatCellAddress(minCol, minRow)}:${formatCellAddress(maxCol, maxRow)}` };
    const pair = count.sheets[position]?.pair ?? { t: 0, n: 0 };
    const used = placed.filter((p) => p.cls === 'input' || p.cls === 'broken').length;
    const summary = `${sheet.name}: ${pair.n} formula cells, ${pair.t} can be tested, ${used} ${used === 1 ? 'cell' : 'cells'} used by rules`;
    const head = { name: sheet.name, hidden: sheet.visibility !== 'visible', summary };

    if (rows * cols <= TILE_LIMIT) {
      // A big sheet is drawn as a window around the cells that rules use.
      const windowed = cols > MAP_WINDOW_COLS || rows > MAP_WINDOW_ROWS;
      let c0 = 0;
      let r0 = 0;
      let winCols = cols;
      let winRows = rows;
      if (windowed) {
        const ruleCells = placed.filter((p) => p.cls === 'input' || p.cls === 'broken');
        const brokenCells = placed.filter((p) => p.cls === 'broken');
        const spans = (cells: PlacedCell[]): boolean =>
          cells.length === 0 ||
          (Math.max(...cells.map((p) => p.col)) - Math.min(...cells.map((p) => p.col)) + 1 + 2 * WINDOW_MARGIN <= MAP_WINDOW_COLS &&
            Math.max(...cells.map((p) => p.row)) - Math.min(...cells.map((p) => p.row)) + 1 + 2 * WINDOW_MARGIN <= MAP_WINDOW_ROWS);
        // All rule cells when they fit the window, else the broken cells, so a ghost is never cut.
        const used = spans(ruleCells) || brokenCells.length === 0 ? ruleCells : brokenCells;
        const lo = (pick: (p: PlacedCell) => number): number => (used.length === 0 ? 0 : Math.min(...used.map(pick)));
        const hi = (pick: (p: PlacedCell) => number): number => (used.length === 0 ? 0 : Math.max(...used.map(pick)));
        c0 = Math.max(0, lo((p) => p.col) - WINDOW_MARGIN);
        r0 = Math.max(0, lo((p) => p.row) - WINDOW_MARGIN);
        const c1 = Math.min(cols - 1, hi((p) => p.col) + WINDOW_MARGIN);
        const r1 = Math.min(rows - 1, hi((p) => p.row) + WINDOW_MARGIN);
        winCols = Math.min(c1 - c0 + 1, MAP_WINDOW_COLS);
        winRows = Math.min(r1 - r0 + 1, MAP_WINDOW_ROWS);
      }
      const tiles = placed
        .filter((p) => p.col >= c0 && p.col < c0 + winCols && p.row >= r0 && p.row < r0 + winRows)
        .map((p): MapTileView => ({
          cls: p.cls,
          row: p.row - r0,
          col: p.col - c0,
          sheet: sheet.name,
          address: p.address,
          ...(p.label === undefined ? {} : { label: p.label }),
          ...(p.ruleId === undefined ? {} : { ruleId: p.ruleId }),
        }));
      const shownRange =
        raw.length === 0
          ? {}
          : {
              shownRange: `${formatCellAddress(minCol + c0, minRow + r0)}:${formatCellAddress(minCol + c0 + winCols - 1, minRow + r0 + winRows - 1)}`,
            };
      return {
        ...head,
        ...usedRange,
        ...shownRange,
        windowed,
        originCol: minCol + c0,
        originRow: minRow + r0,
        mode: 'cells',
        cols: winCols,
        rows: winRows,
        blockRows: 1,
        blockCols: 1,
        tiles,
      };
    }

    const blockRows = Math.ceil(rows / Math.min(rows, BLOCK_GRID_LIMIT));
    const blockCols = Math.ceil(cols / Math.min(cols, BLOCK_GRID_LIMIT));
    const blocks = new Map<string, MapTileView>();
    for (const p of placed) {
      const row = Math.floor(p.row / blockRows);
      const col = Math.floor(p.col / blockCols);
      const id = `${row},${col}`;
      const have = blocks.get(id);
      if (have === undefined) {
        const first = formatCellAddress(minCol + col * blockCols, minRow + row * blockRows);
        const last = formatCellAddress(
          Math.min(minCol + (col + 1) * blockCols - 1, maxCol),
          Math.min(minRow + (row + 1) * blockRows - 1, maxRow),
        );
        blocks.set(id, {
          cls: p.cls,
          row,
          col,
          range: `${first}:${last}`,
          sheet: sheet.name,
          address: first,
          ...(p.label === undefined ? {} : { label: p.label }),
          ...(p.ruleId === undefined ? {} : { ruleId: p.ruleId }),
        });
      } else if (CLASS_ORDER.indexOf(p.cls) < CLASS_ORDER.indexOf(have.cls)) {
        have.cls = better(p.cls, have.cls);
        if (p.label !== undefined) have.label = p.label;
        if (p.ruleId !== undefined) have.ruleId = p.ruleId;
      }
    }
    return {
      ...head,
      ...usedRange,
      originCol: minCol,
      originRow: minRow,
      mode: 'blocks',
      cols: Math.ceil(cols / blockCols),
      rows: Math.ceil(rows / blockRows),
      blockRows,
      blockCols,
      tiles: [...blocks.values()],
    };
  });
  return { sheets, broken };
}
