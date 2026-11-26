// Binding validation: part 1 (sheets, cells and values, task 8.3) and part 2 (numbers and cross
// checks, task 8.4).
//
// Placement: `BindingReasonCode` and `BindingIssue` are declared in `../types` (task 1.2) so the
// result types there can use them without an import cycle. They are re-exported here, where the
// design places them.

import { formatCellAddress, parseCellAddress } from '../../model/address';
import type { ConstantValue } from '../../model/workbook';
import { expandRange, MAX_RANGE_CELLS } from '../address/expand';
import { sheetKey } from '../cellIndex';
import type { CellEntry, CellIndex } from '../cellIndex';
import { cellLabel } from '../sentence/cellLabel';
import type {
  BindingIssue,
  BindingReasonCode,
  CellInput,
  InputListEntry,
  InputSpec,
  ProbeRangeInput,
  RangeInput,
  ResolvedBinding,
  ResolvedBlock,
  ResolvedCell,
  ResolvedInput,
  ResolvedProbe,
  RuleSpec,
} from '../types';
import { BINDING_REASON_ORDER } from './reasons';

export type { BindingIssue, BindingReasonCode } from '../types';

export type BindingResult =
  | { ok: true; binding: ResolvedBinding }
  | { ok: false; issues: [BindingIssue, ...BindingIssue[]] };

// ---- Issue collection ----

interface IssueRecord {
  rank: number;
  order: number;
  parameter: string;
  subject: string;
  codes: Set<BindingReasonCode>;
  detail?: string;
}

// Collects issues. An item is one parameter, one position in it (a list entry or an expanded cell)
// and one subject, so a second reason for the same item joins its issue instead of making another
// (Requirement 4, criterion 16), and the same cell named twice in a list stays two items (PR #45
// review round 1, blocking 4).
class Issues {
  private readonly records = new Map<string, IssueRecord>();

  get count(): number {
    return this.records.size;
  }

  add(rank: number, order: number, parameter: string, subject: string, code: BindingReasonCode, detail?: string): void {
    const key = `${rank}\u0000${order}\u0000${subject}`;
    const found = this.records.get(key);
    if (found !== undefined) {
      found.codes.add(code);
      if (detail !== undefined) found.detail = detail;
      return;
    }
    const record: IssueRecord = { rank, order, parameter, subject, codes: new Set([code]) };
    if (detail !== undefined) record.detail = detail;
    this.records.set(key, record);
  }

  list(): BindingIssue[] {
    const sorted = [...this.records.values()].sort((a, b) => a.rank - b.rank || a.order - b.order);
    const issues: BindingIssue[] = [];
    for (const record of sorted) {
      const [first, ...rest] = BINDING_REASON_ORDER.filter((code) => record.codes.has(code));
      if (first === undefined) continue;
      const issue: BindingIssue = { parameter: record.parameter, subject: record.subject, reasons: [first, ...rest] };
      if (record.detail !== undefined) issue.detail = record.detail;
      issues.push(issue);
    }
    return issues;
  }
}

/** Where an issue goes: the parameter's name and its place in the rule's parameter order. */
interface Place {
  rank: number;
  parameter: string;
}

// ---- Reading text ----

interface Rect {
  column1: number;
  row1: number;
  column2: number;
  row2: number;
}

// One cell ("B2") or one range ("B2:C3") with the first corner not below and not right of the
// second. Null for anything else, a sheet prefix included.
function readRect(text: string): Rect | null {
  const parts = text.split(':');
  if (parts.length !== 1 && parts.length !== 2) return null;
  const first = parseCellAddress(parts[0]);
  if (!first.ok) return null;
  const second = parts.length === 2 ? parseCellAddress(parts[1]) : first;
  if (!second.ok) return null;
  if (first.column > second.column || first.row > second.row) return null;
  return { column1: first.column, row1: first.row, column2: second.column, row2: second.row };
}

const rectSize = (r: Rect): number => (r.column2 - r.column1 + 1) * (r.row2 - r.row1 + 1);

// The item as the user wrote it, for a rejected sheet or address.
const written = (sheet: string, text: string): string => cellLabel({ sheet, address: text });

/** A sheet and a range or cell that both read correctly. */
interface Target {
  key: string;
  sheet: string;
  text: string;
  rect: Rect;
  label: string;
}

// Reads the sheet and the text of one item. Every problem found goes into one issue (an unknown
// sheet and an invalid address together). Undefined when either is wrong.
function readTarget(
  issues: Issues,
  index: CellIndex,
  slot: Place,
  order: number,
  sheet: string,
  text: string,
  rangeAllowed: boolean,
): Target | undefined {
  const label = written(sheet, text);
  const key = sheetKey(sheet);
  const name = index.sheetNameOf(key);
  const rect = readRect(text);
  // A single-cell parameter is written as exactly one cell, so `A1:A1` is a range there
  // (Requirement 4, criteria 2 and 4; PR #45 review round 1, blocking 2).
  const rectOk = rect !== null && (rangeAllowed || !text.includes(':'));
  if (name === undefined) issues.add(slot.rank, order, slot.parameter, label, 'unknown_sheet');
  if (!rectOk) issues.add(slot.rank, order, slot.parameter, label, 'invalid_address');
  if (name === undefined || !rectOk || rect === null) return undefined;
  return { key, sheet: name, text, rect, label };
}

// ---- Cell checks ----

function numericLoad(
  issues: Issues,
  slot: Place,
  order: number,
  cell: ResolvedCell,
  entry: CellEntry | undefined,
): number | undefined {
  const subject = cellLabel(cell);
  if (entry === undefined || entry.kind === 'empty') {
    issues.add(slot.rank, order, slot.parameter, subject, 'empty_cell');
    return undefined;
  }
  if (entry.kind === 'formula') {
    issues.add(slot.rank, order, slot.parameter, subject, 'formula_cell');
    return undefined;
  }
  if (entry.value.type !== 'number') {
    issues.add(slot.rank, order, slot.parameter, subject, 'not_a_number', entry.value.type);
    return undefined;
  }
  return entry.value.value;
}

// A Sort_Block cell: number, text and boolean constants only.
function blockLoad(
  issues: Issues,
  slot: Place,
  order: number,
  cell: ResolvedCell,
  entry: CellEntry | undefined,
): ConstantValue | undefined {
  const subject = cellLabel(cell);
  if (entry === undefined || entry.kind === 'empty') {
    issues.add(slot.rank, order, slot.parameter, subject, 'empty_cell');
    return undefined;
  }
  if (entry.kind === 'formula') {
    issues.add(slot.rank, order, slot.parameter, subject, 'formula_cell');
    return undefined;
  }
  if (entry.value.type === 'error') {
    issues.add(slot.rank, order, slot.parameter, subject, 'not_a_usable_constant');
    return undefined;
  }
  return entry.value;
}

const copyProbe = (probe: ProbeRangeInput): ResolvedProbe => ({
  min: probe.min,
  max: probe.max,
  resolution: probe.resolution,
});

// ---- Single cells ----

// A cell that is only watched: the sheet and the address must read, nothing more here.
function resolveWatched(issues: Issues, index: CellIndex, slot: Place, input: CellInput): ResolvedCell | undefined {
  const target = readTarget(issues, index, slot, 0, input.sheet, input.address, false);
  if (target === undefined) return undefined;
  return { sheet: target.sheet, address: formatCellAddress(target.rect.column1, target.rect.row1) };
}

interface NumericCell {
  cell: ResolvedCell;
  load: number;
}

// An Input_Cell without a probe: the cell must hold a number constant.
function resolveNumericCell(issues: Issues, index: CellIndex, slot: Place, input: CellInput): NumericCell | undefined {
  const cell = resolveWatched(issues, index, slot, input);
  if (cell === undefined) return undefined;
  const load = numericLoad(issues, slot, 0, cell, index.entryAt(sheetKey(cell.sheet), cell.address));
  return load === undefined ? undefined : { cell, load };
}

// An Input_Cell with its probe. A missing probe is rejected with the cell named, beside any other
// reason the cell has (PR #45 review round 1, blocking 3).
function resolveInput(issues: Issues, index: CellIndex, slot: Place, input: InputSpec): ResolvedInput | undefined {
  const cell = resolveWatched(issues, index, slot, input.cell);
  const load = cell === undefined ? undefined : numericLoad(issues, slot, 0, cell, index.entryAt(sheetKey(cell.sheet), cell.address));
  if (input.probe === undefined) {
    const subject = cell === undefined ? written(input.cell.sheet, input.cell.address) : cellLabel(cell);
    issues.add(slot.rank, 0, slot.parameter, subject, 'probe_range_missing');
  }
  if (cell === undefined || load === undefined || input.probe === undefined) return undefined;
  return { cell, load, probe: copyProbe(input.probe) };
}

// ---- Lists of cells ----

interface ListCell {
  cell: ResolvedCell;
  load?: number;
  probe?: ResolvedProbe;
}

const ENTRY_STRIDE = 2000;
const LIST_LEVEL = Number.MAX_SAFE_INTEGER;

// A list of ranges, each with its own sheet (and probe, for an input list). Count pass first, by
// the size of each written rectangle, also on an unknown sheet. Only a list that fits in 1,000
// cells is expanded (Requirement 4, criterion 5). Every bad entry and cell gets its own issue, and
// an entry that is not expanded is named as written, with its missing probe (PR #45 review round
// 1, blocking 3 and 6). Undefined when anything in the list is rejected.
function resolveList(
  issues: Issues,
  index: CellIndex,
  slot: Place,
  entries: ReadonlyArray<{ target: RangeInput; probe?: ProbeRangeInput }>,
  kind: 'input' | 'watched',
): ListCell[] | undefined {
  const before = issues.count;
  const targets: Array<{ entry: number; target: Target; probe?: ProbeRangeInput }> = [];
  let total = 0;
  const missingProbe = (i: number, entry: { target: RangeInput }): void => {
    issues.add(slot.rank, i * ENTRY_STRIDE, slot.parameter, written(entry.target.sheet, entry.target.range), 'probe_range_missing');
  };
  entries.forEach((entry, i) => {
    const rect = readRect(entry.target.range);
    if (rect !== null) total += rectSize(rect);
    const target = readTarget(issues, index, slot, i * ENTRY_STRIDE, entry.target.sheet, entry.target.range, true);
    if (target === undefined) {
      if (kind === 'input' && entry.probe === undefined) missingProbe(i, entry);
      return;
    }
    targets.push(entry.probe === undefined ? { entry: i, target } : { entry: i, target, probe: entry.probe });
  });
  if (total > MAX_RANGE_CELLS) {
    // A list of one entry is that entry, so its reasons join one issue.
    const single = entries.length === 1;
    const subject = single ? written(entries[0]?.target.sheet ?? '', entries[0]?.target.range ?? '') : 'the list';
    issues.add(slot.rank, single ? 0 : LIST_LEVEL, slot.parameter, subject, 'too_many_cells', String(total));
    if (kind === 'input') {
      for (const { entry, probe } of targets) if (probe === undefined) missingProbe(entry, entries[entry] ?? { target: { sheet: '', range: '' } });
    }
    return undefined;
  }
  const cells: ListCell[] = [];
  for (const { entry, target, probe } of targets) {
    const expanded = expandRange(target.key, target.text);
    if (!expanded.ok) continue;
    expanded.cells.forEach((address, position) => {
      const order = entry * ENTRY_STRIDE + position;
      const cell: ResolvedCell = { sheet: target.sheet, address };
      if (kind === 'watched') {
        cells.push({ cell });
        return;
      }
      const load = numericLoad(issues, slot, order, cell, index.entryAt(target.key, address));
      if (probe === undefined) issues.add(slot.rank, order, slot.parameter, cellLabel(cell), 'probe_range_missing');
      if (load === undefined || probe === undefined) return;
      cells.push({ cell, load, probe: copyProbe(probe) });
    });
  }
  return issues.count === before ? cells : undefined;
}

function resolveInputList(
  issues: Issues,
  index: CellIndex,
  slot: Place,
  entries: readonly InputListEntry[],
): ResolvedInput[] | undefined {
  const cells = resolveList(issues, index, slot, entries, 'input');
  if (cells === undefined) return undefined;
  const inputs: ResolvedInput[] = [];
  for (const item of cells) {
    if (item.load === undefined || item.probe === undefined) return undefined;
    inputs.push({ cell: item.cell, load: item.load, probe: item.probe });
  }
  return inputs;
}

function resolveRowCells(
  issues: Issues,
  index: CellIndex,
  slot: Place,
  rows: readonly RangeInput[],
): ResolvedCell[] | undefined {
  const cells = resolveList(issues, index, slot, rows.map((target) => ({ target })), 'watched');
  return cells?.map((item) => item.cell);
}

// ---- Sort_Block ----

function resolveBlock(issues: Issues, index: CellIndex, slot: Place, input: RangeInput): ResolvedBlock | undefined {
  const before = issues.count;
  const target = readTarget(issues, index, slot, 0, input.sheet, input.range, true);
  // The row count and the size come from the written rectangle, also on an unknown sheet (PR #45
  // review round 1, blocking 6).
  const rect = readRect(input.range);
  if (rect === null) return undefined;
  // A block of one cell on a known sheet is that cell, named by its Cell_Label, so the block's
  // reasons and the cell's join one issue however the cell is written (PR #45 review round 2,
  // blocking 1).
  const single = target !== undefined && rectSize(rect) === 1;
  const label = single ? cellLabel({ sheet: target.sheet, address: formatCellAddress(rect.column1, rect.row1) }) : written(input.sheet, input.range);
  const rows = rect.row2 - rect.row1 + 1;
  const cols = rect.column2 - rect.column1 + 1;
  if (rows < 2) issues.add(slot.rank, 0, slot.parameter, label, 'too_few_rows');
  if (rectSize(rect) > MAX_RANGE_CELLS) {
    issues.add(slot.rank, 0, slot.parameter, label, 'too_many_cells', String(rectSize(rect)));
    return undefined;
  }
  if (target === undefined) return undefined;
  const expanded = expandRange(target.key, target.text);
  if (!expanded.ok) return undefined;
  const cells: ResolvedCell[] = [];
  const loads: ConstantValue[] = [];
  expanded.cells.forEach((address, position) => {
    const cell: ResolvedCell = { sheet: target.sheet, address };
    cells.push(cell);
    const load = blockLoad(issues, slot, single ? 0 : position + 1, cell, index.entryAt(target.key, address));
    if (load !== undefined) loads.push(load);
  });
  if (issues.count !== before) return undefined;
  return {
    sheet: target.sheet,
    topLeft: formatCellAddress(rect.column1, rect.row1),
    bottomRight: formatCellAddress(rect.column2, rect.row2),
    rows,
    cols,
    cells,
    loads,
  };
}

// ---- The rule kinds ----

const slotOf = (rank: number, parameter: string): Place => ({ rank, parameter });

function resolveSpec(spec: RuleSpec, index: CellIndex, issues: Issues): ResolvedBinding | undefined {
  switch (spec.kind) {
    case 'unchanged': {
      if (spec.pattern === 'resort') {
        const watched = resolveWatched(issues, index, slotOf(0, 'watched'), spec.watched);
        const block = resolveBlock(issues, index, slotOf(1, 'sortBlock'), spec.sortBlock);
        if (watched === undefined || block === undefined) return undefined;
        return { kind: 'resort', watched, block };
      }
      const watched = resolveWatched(issues, index, slotOf(0, 'watched'), spec.watched);
      const base = resolveInput(issues, index, slotOf(1, 'base'), spec.base);
      const refund = resolveNumericCell(issues, index, slotOf(2, 'refund'), spec.refund);
      const rebooking = resolveNumericCell(issues, index, slotOf(3, 'rebooking'), spec.rebooking);
      let refundAmount: ResolvedProbe | undefined;
      if (spec.refundAmount !== undefined) {
        refundAmount = copyProbe(spec.refundAmount);
      } else {
        const subject = written(spec.refund.sheet, spec.refund.address);
        issues.add(4, 0, 'refundAmount', refund === undefined ? subject : cellLabel(refund.cell), 'probe_range_missing');
      }
      if (watched === undefined || base === undefined || refund === undefined) return undefined;
      if (rebooking === undefined || refundAmount === undefined) return undefined;
      const binding: ResolvedBinding = {
        kind: 'offsetting',
        watched,
        base,
        refund: refund.cell,
        rebooking: rebooking.cell,
        refundLoad: refund.load,
        rebookingLoad: rebooking.load,
        refundAmount,
      };
      // The Load_Derived_Amount: the key is left out when there is none.
      return rebooking.load > 0 && refund.load === -rebooking.load
        ? { ...binding, loadDerived: rebooking.load }
        : binding;
    }
    case 'direction': {
      const input = resolveInput(issues, index, slotOf(0, 'input'), spec.input);
      const watched = resolveWatched(issues, index, slotOf(1, 'watched'), spec.watched);
      if (input === undefined || watched === undefined) return undefined;
      return { kind: 'direction', input, watched };
    }
    case 'bounds': {
      const watched = resolveWatched(issues, index, slotOf(0, 'watched'), spec.watched);
      const inputs = resolveInputList(issues, index, slotOf(3, 'inputs'), spec.inputs);
      if (watched === undefined || inputs === undefined) return undefined;
      return { kind: 'bounds', watched, lower: spec.lower, upper: spec.upper, inputs };
    }
    case 'totals': {
      const total = resolveWatched(issues, index, slotOf(0, 'total'), spec.total);
      const rows = resolveRowCells(issues, index, slotOf(1, 'rows'), spec.rows);
      const inputs = resolveInputList(issues, index, slotOf(2, 'inputs'), spec.inputs);
      if (total === undefined || rows === undefined || inputs === undefined) return undefined;
      return { kind: 'totals', total, rows, inputs };
    }
  }
}

// ---- Part 2: numbers and cross checks (task 8.4) ----
// These checks read the spec directly and add no cell reads of their own, so they run on the whole
// binding even when part 1 rejected some of its cells (Requirement 4, criterion 16). An item that
// part 1 also rejected gets the same subject, so its reasons join one issue.

/** Where an item sits: its sheet key, the sheet as it is shown, and its rectangle. */
interface Area {
  key: string;
  sheet: string;
  rect: Rect;
}

/**
 * One item of the rule as the cross checks see it: a cell, or an entry named as written when it is
 * not expanded. `area` is left out when the text does not read as a rectangle.
 */
interface Item {
  subject: string;
  area?: Area;
  order: number;
}

/** An item with the parameter it belongs to and that parameter's place in the rule's order. */
interface Placed {
  rank: number;
  parameter: string;
  item: Item;
}

const sizeOf = (r: Rect): number => (r.column2 - r.column1 + 1) * (r.row2 - r.row1 + 1);

// The cells two rectangles share, or null when they share none.
function meet(p: Rect, q: Rect): Rect | null {
  const r = {
    column1: Math.max(p.column1, q.column1),
    row1: Math.max(p.row1, q.row1),
    column2: Math.min(p.column2, q.column2),
    row2: Math.min(p.row2, q.row2),
  };
  return r.column1 <= r.column2 && r.row1 <= r.row2 ? r : null;
}

const sameRect = (p: Rect, q: Rect): boolean =>
  p.column1 === q.column1 && p.row1 === q.row1 && p.column2 === q.column2 && p.row2 === q.row2;

const cellId = (key: string, column: number, row: number): string => `${key}\u0000${column},${row}`;

interface Shared {
  whole: boolean;
  parts: Rect[];
}

// The cells of `hits` as disjoint rectangles: in each band of rows that no hit starts or ends
// inside, the runs of covered columns; a run that goes on unchanged from the band above extends
// that rectangle. A hit is visited only in the bands it covers.
function disjointParts(hits: readonly Rect[]): Rect[] {
  const breaks = [...new Set(hits.flatMap((h) => [h.row1, h.row2 + 1]))].sort((a, b) => a - b);
  const byStart = [...hits].sort((a, b) => a.row1 - b.row1);
  let next = 0;
  let active: Rect[] = [];
  let open = new Map<string, Rect>();
  const done: Rect[] = [];
  for (let b = 0; b + 1 < breaks.length; b += 1) {
    const top = breaks[b] ?? 0;
    const bottom = (breaks[b + 1] ?? 0) - 1;
    active = active.filter((h) => h.row2 >= top);
    while (next < byStart.length && (byStart[next]?.row1 ?? Infinity) <= top) {
      const h = byStart[next];
      if (h !== undefined) active.push(h);
      next += 1;
    }
    const spans = active.map((h) => [h.column1, h.column2] as const).sort((p, q) => p[0] - q[0]);
    const runs: Array<[number, number]> = [];
    for (const [c1, c2] of spans) {
      const last = runs[runs.length - 1];
      if (last !== undefined && c1 <= last[1] + 1) last[1] = Math.max(last[1], c2);
      else runs.push([c1, c2]);
    }
    const still = new Map<string, Rect>();
    for (const [c1, c2] of runs) {
      const id = `${String(c1)},${String(c2)}`;
      const above = open.get(id);
      if (above !== undefined && above.row2 === top - 1) {
        above.row2 = bottom;
        still.set(id, above);
        open.delete(id);
      } else {
        still.set(id, { column1: c1, row1: top, column2: c2, row2: bottom });
      }
    }
    done.push(...open.values());
    open = still;
  }
  done.push(...open.values());
  return done.sort((p, q) => p.row1 - q.row1 || p.column1 - q.column1);
}

// The areas seen so far, for overlap lookups: single cells in a map, larger rectangles in a list.
// A lookup costs the number of larger rectangles plus the smaller of the asked rectangle's size and
// the number of single cells, not the number of all earlier items (PR #45 review round 2, should
// fix).
class Areas {
  private readonly cells = new Map<string, Rect>();
  private readonly rects: Area[] = [];

  add(area: Area): void {
    const { rect } = area;
    if (sizeOf(rect) === 1) this.cells.set(cellId(area.key, rect.column1, rect.row1), rect);
    else this.rects.push(area);
  }

  // What `area` shares with the areas seen (Requirement 4, criteria 10 and 16; PR #57 review rounds
  // 1 and 2). `whole` when the shared cells together are the whole area. Otherwise `parts` are the
  // shared cells as disjoint rectangles: each row's runs of shared cells, a run joined to the same
  // run in the row above, in row then column order of their top-left cell. Empty when nothing is
  // shared.
  shared(area: Area): Shared {
    const { key, rect } = area;
    const hits: Rect[] = [];
    for (const other of this.rects) {
      if (other.key !== key) continue;
      const common = meet(rect, other.rect);
      if (common === null) continue;
      // One area that holds the whole one settles it (PR #57 review round 2, blocking 2).
      if (sameRect(common, rect)) return { whole: true, parts: [] };
      hits.push(common);
    }
    if (sizeOf(rect) <= this.cells.size) {
      for (let row = rect.row1; row <= rect.row2; row += 1) {
        for (let column = rect.column1; column <= rect.column2; column += 1) {
          const hit = this.cells.get(cellId(key, column, row));
          if (hit !== undefined) hits.push(hit);
        }
      }
    } else {
      for (const [id, cell] of this.cells) {
        if (id.startsWith(`${key}\u0000`) && meet(rect, cell) !== null) hits.push(cell);
      }
    }
    if (hits.length === 0) return { whole: false, parts: [] };
    const parts = disjointParts(hits);
    const covered = parts.reduce((sum, part) => sum + sizeOf(part), 0);
    return covered === sizeOf(rect) ? { whole: true, parts: [] } : { whole: false, parts };
  }
}

const formatRect = (r: Rect): string =>
  sizeOf(r) === 1
    ? formatCellAddress(r.column1, r.row1)
    : `${formatCellAddress(r.column1, r.row1)}:${formatCellAddress(r.column2, r.row2)}`;

// Adds `code` for the cells an item shares with others. When it shares all of itself, the item is
// named and the reason joins its other reasons. When it shares only parts, which happens only for an
// entry that is not expanded, each shared part is named as its own item right after the entry, so
// the message does not call the whole range repeated (PR #45 review round 2, blocking 3) and names
// every repeated cell (PR #57 review round 1, blocking 1).
// Parts of one entry with different reasons come in the order the checks run, which is the reason
// order: duplicate cell before cell used twice (PR #57 review round 2, should fix 1).
function addShared(issues: Issues, placed: Placed, area: Area, shared: Shared, code: BindingReasonCode): void {
  const { rank, parameter, item } = placed;
  if (shared.whole) {
    issues.add(rank, item.order, parameter, item.subject, code);
    return;
  }
  for (const part of shared.parts) issues.add(rank, item.order + 1, parameter, cellLabel({ sheet: area.sheet, address: formatRect(part) }), code);
}

// The sheet an item is shown on: the workbook's name for a known sheet, else the name as written.
const shownSheet = (index: CellIndex, key: string, writtenSheet: string): string => index.sheetNameOf(key) ?? writtenSheet;

// One cell, read silently. A cell that does not resolve is named as written.
function silentCell(index: CellIndex, input: CellInput): Item {
  const key = sheetKey(input.sheet);
  const name = index.sheetNameOf(key);
  const rect = input.address.includes(':') ? null : readRect(input.address);
  if (rect === null) return { subject: written(input.sheet, input.address), order: 0 };
  const area = { key, sheet: shownSheet(index, key, input.sheet), rect };
  if (name === undefined) return { subject: written(input.sheet, input.address), area, order: 0 };
  return { subject: cellLabel({ sheet: name, address: formatCellAddress(rect.column1, rect.row1) }), area, order: 0 };
}

// A rectangle read silently, with its area when the text reads.
function silentRange(index: CellIndex, range: RangeInput, order: number): Item {
  const rect = readRect(range.range);
  const subject = written(range.sheet, range.range);
  if (rect === null) return { subject, order };
  const key = sheetKey(range.sheet);
  return { subject, area: { key, sheet: shownSheet(index, key, range.sheet), rect }, order };
}

// The cells of a list, read silently, one array per entry. Expanded only when the entry reads and
// the whole list fits in 1,000 cells, counted as in part 1; otherwise an entry stands for itself
// as written, with its written rectangle.
function silentList(index: CellIndex, ranges: readonly RangeInput[]): Item[][] {
  let total = 0;
  for (const range of ranges) {
    const rect = readRect(range.range);
    if (rect !== null) total += rectSize(rect);
  }
  return ranges.map((range, i): Item[] => {
    const key = sheetKey(range.sheet);
    const name = index.sheetNameOf(key);
    const asWritten = [silentRange(index, range, i * ENTRY_STRIDE)];
    if (name === undefined || total > MAX_RANGE_CELLS) return asWritten;
    const expanded = expandRange(key, range.range);
    if (!expanded.ok) return asWritten;
    return expanded.cells.map((address, position): Item => {
      const parsed = parseCellAddress(address);
      const item: Item = { subject: cellLabel({ sheet: name, address }), order: i * ENTRY_STRIDE + position };
      if (parsed.ok) {
        item.area = { key, sheet: name, rect: { column1: parsed.column, row1: parsed.row, column2: parsed.column, row2: parsed.row } };
      }
      return item;
    });
  });
}

const place = (rank: number, parameter: string, items: readonly Item[]): Placed[] =>
  items.map((item) => ({ rank, parameter, item }));

// A probe range: non-finite numbers, min above max, resolution not above 0, and (for the refund
// amount) a min below 0. The item is the cell the probe belongs to.
function checkProbe(
  issues: Issues,
  target: Placed,
  probe: ProbeRangeInput | undefined,
  isRefundAmount: boolean,
): void {
  if (probe === undefined) return;
  const { rank, parameter, item } = target;
  const add = (code: BindingReasonCode): void => issues.add(rank, item.order, parameter, item.subject, code);
  if (![probe.min, probe.max, probe.resolution].every(Number.isFinite)) add('non_finite_number');
  if (probe.min > probe.max) add('min_above_max');
  // NaN is not above zero either (PR #45 review round 1, blocking 7).
  if (!(probe.resolution > 0)) add('resolution_not_positive');
  if (isRefundAmount && probe.min < 0) add('negative_refund_amount');
}

// An item that shares a cell with an earlier item of the same list is a duplicate, at its own place.
// Every later appearance is its own item and gets the reason, beside its other reasons (Requirement
// 4, criteria 10 and 16; PR #45 review round 2, blocking 2).
function checkDuplicates(issues: Issues, cells: readonly Placed[]): void {
  const seen = new Areas();
  for (const placed of cells) {
    const { area } = placed.item;
    if (area === undefined) continue;
    const shared = seen.shared(area);
    if (shared.whole || shared.parts.length > 0) addShared(issues, placed, area, shared, 'duplicate_cell');
    seen.add(area);
  }
}

// An item of `cells` that shares a cell with one of `against` is listed on its own parameter, each
// item for itself (PR #45 review round 1, blocking 5).
function checkUsedTwice(issues: Issues, cells: readonly Placed[], against: readonly Placed[]): void {
  const others = new Areas();
  for (const { item } of against) if (item.area !== undefined) others.add(item.area);
  for (const placed of cells) {
    const { area } = placed.item;
    if (area === undefined) continue;
    const shared = others.shared(area);
    if (shared.whole || shared.parts.length > 0) addShared(issues, placed, area, shared, 'cell_used_twice');
  }
}

// One number of a Bounds_Rule: the reasons attach to the number as written.
function checkBound(issues: Issues, rank: number, parameter: string, value: number): void {
  if (!Number.isFinite(value)) issues.add(rank, 0, parameter, String(value), 'non_finite_number');
}

function crossChecks(spec: RuleSpec, index: CellIndex, issues: Issues): void {
  switch (spec.kind) {
    case 'unchanged': {
      if (spec.pattern === 'resort') {
        // The cells of the Sort_Block are the pattern's Input_Cells (glossary, Rule_Cell_Order).
        const watched = place(0, 'watched', [silentCell(index, spec.watched)]);
        checkUsedTwice(issues, watched, place(1, 'sortBlock', [silentRange(index, spec.sortBlock, 0)]));
        return;
      }
      const watched = place(0, 'watched', [silentCell(index, spec.watched)]);
      const base = place(1, 'base', [silentCell(index, spec.base.cell)]);
      const refund = place(2, 'refund', [silentCell(index, spec.refund)]);
      const rebooking = place(3, 'rebooking', [silentCell(index, spec.rebooking)]);
      const inputs = [...base, ...refund, ...rebooking];
      if (base[0] !== undefined) checkProbe(issues, base[0], spec.base.probe, false);
      if (refund[0] !== undefined) {
        checkProbe(issues, { ...refund[0], rank: 4, parameter: 'refundAmount' }, spec.refundAmount, true);
      }
      checkDuplicates(issues, inputs);
      checkUsedTwice(issues, watched, inputs);
      return;
    }
    case 'direction': {
      const input = place(0, 'input', [silentCell(index, spec.input.cell)]);
      const watched = place(1, 'watched', [silentCell(index, spec.watched)]);
      if (input[0] !== undefined) checkProbe(issues, input[0], spec.input.probe, false);
      checkUsedTwice(issues, watched, input);
      return;
    }
    case 'bounds': {
      const watched = place(0, 'watched', [silentCell(index, spec.watched)]);
      checkBound(issues, 1, 'lower', spec.lower);
      checkBound(issues, 2, 'upper', spec.upper);
      if (spec.lower > spec.upper) issues.add(1, 0, 'lower', String(spec.lower), 'lower_above_upper');
      const lists = silentList(index, spec.inputs.map((e) => e.target));
      const inputs: Placed[] = [];
      spec.inputs.forEach((entry, i) => {
        for (const cell of place(3, 'inputs', lists[i] ?? [])) {
          checkProbe(issues, cell, entry.probe, false);
          inputs.push(cell);
        }
      });
      checkDuplicates(issues, inputs);
      checkUsedTwice(issues, watched, inputs);
      return;
    }
    case 'totals': {
      const total = place(0, 'total', [silentCell(index, spec.total)]);
      const rows = place(1, 'rows', silentList(index, spec.rows).flat());
      const inputs: Placed[] = [];
      const lists = silentList(index, spec.inputs.map((e) => e.target));
      spec.inputs.forEach((entry, i) => {
        for (const cell of place(2, 'inputs', lists[i] ?? [])) {
          checkProbe(issues, cell, entry.probe, false);
          inputs.push(cell);
        }
      });
      checkDuplicates(issues, rows);
      checkDuplicates(issues, inputs);
      checkUsedTwice(issues, total, rows);
      checkUsedTwice(issues, [...total, ...rows], inputs);
      return;
    }
  }
}

// Checks a rule against the cell index and resolves it. Every invalid item is listed once with
// every reason that applies, in the order of the rule's parameters (Requirement 4, criterion 16).
export function validateBinding(spec: RuleSpec, index: CellIndex): BindingResult {
  const issues = new Issues();
  const binding = resolveSpec(spec, index, issues);
  crossChecks(spec, index, issues);
  const list = issues.list();
  const [first, ...rest] = list;
  if (first !== undefined) return { ok: false, issues: [first, ...rest] };
  if (binding === undefined) throw new Error('validateBinding: no binding and no issue');
  return { ok: true, binding };
}
