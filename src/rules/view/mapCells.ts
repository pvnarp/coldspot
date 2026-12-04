// The cells of one sheet map as the mock draws them (spec cold-read-design, Requirement 32, items 3
// and 4; mock builders `mapCell` and `sheetMap`). Pure: no DOM or React. Each cell has the mock's
// class words: `t` typed, `f` formula, `ct` cannot test, `mv` a rule moves it, `w` a rule watches it,
// `ok` held, `gh` the ghost, and `on` for a cell of the rule being pointed at.

import { formatColumn, parseCellAddress } from '../../model/address';
import { sheetKey } from '../cellIndex';
import type { RuleId } from '../types';
import type { CellRef, CoverRule } from './coverRules';
import { cropSheet } from './mapCrop';
import type { MapSheet, MapTileView, TileClass } from './mapTiles';

export interface MapCell {
  /** The class words, in a fixed order. Empty for a cell with nothing in it. */
  classes: string[];
  /** The cell's kind as words, so colour is not the only way to tell cells apart. Absent for an empty cell. */
  title?: string;
  /** Set on the ghost: the cell label and the rule that broke. */
  ghost?: { label: string; ruleId: RuleId };
}

const KIND_WORDS: readonly [string, string][] = [
  ['ct', "formula that can't be tested"],
  ['f', 'formula'],
  ['t', 'typed input'],
  ['mv', 'a rule moves it'],
  ['w', 'a rule watches it'],
  ['ok', 'held'],
];

/**
 * The kind of a cell as text, such as "B19, typed input" or "A1, formula, a rule watches it", from its
 * class words and, in cells mode, its address. Null for a cell with no kind word (an empty cell). The
 * ghost has its own label.
 */
export function cellTitle(classes: readonly string[], address: string | null): string | null {
  const words = KIND_WORDS.filter(([cls]) => classes.includes(cls)).map(([, text]) => text);
  if (words.length === 0) return null;
  return address === null ? words.join(', ') : `${address}, ${words.join(', ')}`;
}

function withTitle(cell: MapCell, address: string | null): MapCell {
  if (cell.ghost !== undefined) return cell;
  const title = cellTitle(cell.classes, address);
  return title === null ? cell : { ...cell, title };
}

export interface MapGrid {
  mode: 'cells' | 'blocks';
  cols: number;
  rows: number;
  /** Column letters of the header row, empty in blocks mode. */
  colHeads: string[];
  /** Row numbers, empty in blocks mode. */
  rowHeads: number[];
  /** Row by row, left to right. */
  cells: MapCell[][];
}

const BASE: Record<TileClass, string[]> = {
  broken: ['gh'],
  input: ['t', 'mv'],
  cannotTest: ['ct'],
  testable: ['f'],
  typed: ['t'],
};

function cellKey(col: number, row: number): string {
  return `${col},${row}`;
}

function absolute(ref: CellRef): { col: number; row: number } | null {
  const parsed = parseCellAddress(ref.address);
  return parsed.ok ? { col: parsed.column, row: parsed.row } : null;
}

interface Roles {
  moves: Set<string>;
  watches: Set<string>;
  held: Set<string>;
  active: Set<string>;
}

function rolesOn(sheet: string, rules: readonly CoverRule[], active: RuleId | null): Roles {
  const roles: Roles = { moves: new Set(), watches: new Set(), held: new Set(), active: new Set() };
  for (const rule of rules) {
    for (const [refs, set] of [[rule.moves, roles.moves], [rule.watches, roles.watches]] as const) {
      for (const ref of refs) {
        if (sheetKey(ref.sheet) !== sheetKey(sheet)) continue;
        const at = absolute(ref);
        if (at === null) continue;
        const key = cellKey(at.col, at.row);
        set.add(key);
        if (set === roles.watches && rule.status === 'holds') roles.held.add(key);
        if (active !== null && rule.id === active) roles.active.add(key);
      }
    }
  }
  return roles;
}

/** The cells of a sheet that rules use, as sheet column and row, for the crop. */
export function ruleAnchors(sheet: string, rules: readonly CoverRule[]): { col: number; row: number }[] {
  const out: { col: number; row: number }[] = [];
  for (const rule of rules) {
    for (const ref of [...rule.watches, ...rule.moves]) {
      if (sheetKey(ref.sheet) !== sheetKey(sheet)) continue;
      const at = absolute(ref);
      if (at !== null) out.push(at);
    }
  }
  return out;
}

function classesOf(tile: MapTileView | undefined, key: string, roles: Roles, allClear: boolean): string[] {
  const words = new Set<string>(tile === undefined ? [] : BASE[tile.cls]);
  if (words.has('gh')) return ['gh'];
  if (roles.moves.has(key)) words.add('mv');
  if (roles.watches.has(key)) {
    words.add('w');
    if (allClear && roles.held.has(key)) words.add('ok');
  }
  if (roles.active.has(key)) words.add('on');
  return ['t', 'f', 'ct', 'mv', 'w', 'ok', 'on'].filter((w) => words.has(w));
}

export function mapGrid(
  sheet: MapSheet,
  rules: readonly CoverRule[],
  active: RuleId | null,
  allClear: boolean,
): MapGrid {
  if (sheet.mode === 'blocks') {
    const byPlace = new Map<string, MapTileView>();
    for (const tile of sheet.tiles) byPlace.set(`${tile.col},${tile.row}`, tile);
    const cells: MapCell[][] = [];
    for (let r = 0; r < sheet.rows; r++) {
      const row: MapCell[] = [];
      for (let c = 0; c < sheet.cols; c++) {
        const tile = byPlace.get(`${c},${r}`);
        const cell: MapCell = { classes: tile === undefined ? [] : BASE[tile.cls] };
        if (tile !== undefined && tile.cls === 'broken' && tile.ruleId !== undefined) {
          cell.ghost = { label: tile.label ?? '', ruleId: tile.ruleId };
        }
        row.push(withTitle(cell, null));
      }
      cells.push(row);
    }
    return { mode: 'blocks', cols: sheet.cols, rows: sheet.rows, colHeads: [], rowHeads: [], cells };
  }
  const crop = cropSheet(sheet, ruleAnchors(sheet.name, rules));
  if (crop === null || sheet.originCol === undefined || sheet.originRow === undefined) {
    return { mode: 'cells', cols: 0, rows: 0, colHeads: [], rowHeads: [], cells: [] };
  }
  const roles = rolesOn(sheet.name, rules, active);
  const byPlace = new Map<string, MapTileView>();
  for (const tile of sheet.tiles) {
    byPlace.set(cellKey(sheet.originCol + tile.col, sheet.originRow + tile.row), tile);
  }
  const cells: MapCell[][] = [];
  for (let r = 0; r < crop.rows; r++) {
    const row: MapCell[] = [];
    for (let c = 0; c < crop.cols; c++) {
      const key = cellKey(crop.col + c, crop.row + r);
      const tile = byPlace.get(key);
      const cell: MapCell = { classes: classesOf(tile, key, roles, allClear) };
      if (tile !== undefined && tile.cls === 'broken' && tile.ruleId !== undefined) {
        const on = roles.active.has(key) ? ['gh', 'on'] : ['gh'];
        cell.classes = on;
        cell.ghost = { label: tile.label ?? tile.address ?? '', ruleId: tile.ruleId };
      }
      row.push(withTitle(cell, `${formatColumn(crop.col + c)}${crop.row + r}`));
    }
    cells.push(row);
  }
  return {
    mode: 'cells',
    cols: crop.cols,
    rows: crop.rows,
    colHeads: Array.from({ length: crop.cols }, (_, i) => formatColumn(crop.col + i)),
    rowHeads: Array.from({ length: crop.rows }, (_, i) => crop.row + i),
    cells,
  };
}
