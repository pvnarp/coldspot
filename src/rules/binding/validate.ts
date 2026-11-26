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

// Collects issues. An item is one parameter and one subject, so a second reason for the same item
// joins its issue instead of making another (Requirement 4, criterion 16).
class Issues {
  private readonly records = new Map<string, IssueRecord>();

  get count(): number {
    return this.records.size;
  }

  add(rank: number, order: number, parameter: string, subject: string, code: BindingReasonCode, detail?: string): void {
    const key = `${rank}\u0000${subject}`;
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
  const rectOk = rect !== null && (rangeAllowed || rectSize(rect) === 1);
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

// An Input_Cell with its probe. A missing probe is rejected with the cell named.
function resolveInput(issues: Issues, index: CellIndex, slot: Place, input: InputSpec): ResolvedInput | undefined {
  const numeric = resolveNumericCell(issues, index, slot, input.cell);
  if (numeric === undefined) return undefined;
  if (input.probe === undefined) {
    issues.add(slot.rank, 0, slot.parameter, cellLabel(numeric.cell), 'probe_range_missing');
    return undefined;
  }
  return { cell: numeric.cell, load: numeric.load, probe: copyProbe(input.probe) };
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
// rectangle size. Only a list that fits in 1,000 cells is expanded (Requirement 4, criterion 5).
// Every bad entry and cell gets its own issue. Undefined when anything in the list is rejected.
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
  entries.forEach((entry, i) => {
    const target = readTarget(issues, index, slot, i * ENTRY_STRIDE, entry.target.sheet, entry.target.range, true);
    if (target === undefined) return;
    total += rectSize(target.rect);
    targets.push(entry.probe === undefined ? { entry: i, target } : { entry: i, target, probe: entry.probe });
  });
  if (total > MAX_RANGE_CELLS) {
    const subject = entries.length === 1 ? written(entries[0]?.target.sheet ?? '', entries[0]?.target.range ?? '') : 'the list';
    issues.add(slot.rank, LIST_LEVEL, slot.parameter, subject, 'too_many_cells', String(total));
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
  if (target === undefined) return undefined;
  const { rect } = target;
  const rows = rect.row2 - rect.row1 + 1;
  const cols = rect.column2 - rect.column1 + 1;
  if (rows < 2) issues.add(slot.rank, 0, slot.parameter, target.label, 'too_few_rows');
  if (rectSize(rect) > MAX_RANGE_CELLS) {
    issues.add(slot.rank, 0, slot.parameter, target.label, 'too_many_cells', String(rectSize(rect)));
    return undefined;
  }
  const expanded = expandRange(target.key, target.text);
  if (!expanded.ok) return undefined;
  const cells: ResolvedCell[] = [];
  const loads: ConstantValue[] = [];
  expanded.cells.forEach((address, position) => {
    const cell: ResolvedCell = { sheet: target.sheet, address };
    cells.push(cell);
    const load = blockLoad(issues, slot, position + 1, cell, index.entryAt(target.key, address));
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

/** One cell of the rule as the cross checks see it. `id` is left out when the cell does not resolve. */
interface Item {
  subject: string;
  id?: string;
  order: number;
}

/** An item with the parameter it belongs to and that parameter's place in the rule's order. */
interface Placed {
  rank: number;
  parameter: string;
  item: Item;
}

const cellId = (key: string, address: string): string => `${key}\u0000${address}`;

// One cell, read silently. A cell that does not resolve is named as written.
function silentCell(index: CellIndex, input: CellInput): Item {
  const key = sheetKey(input.sheet);
  const name = index.sheetNameOf(key);
  const rect = readRect(input.address);
  if (name === undefined || rect === null || rectSize(rect) !== 1) {
    return { subject: written(input.sheet, input.address), order: 0 };
  }
  const address = formatCellAddress(rect.column1, rect.row1);
  return { subject: cellLabel({ sheet: name, address }), id: cellId(key, address), order: 0 };
}

// The cells of a list, read silently, one array per entry. Expanded only when every entry reads and
// the whole list fits in 1,000 cells; otherwise an entry stands for itself as written.
function silentList(index: CellIndex, ranges: readonly RangeInput[]): Item[][] {
  const reads = ranges.map((range) => {
    const key = sheetKey(range.sheet);
    const name = index.sheetNameOf(key);
    const rect = readRect(range.range);
    return { key, name, rect };
  });
  let total = 0;
  for (const read of reads) if (read.name !== undefined && read.rect !== null) total += rectSize(read.rect);
  return ranges.map((range, i): Item[] => {
    const read = reads[i];
    const asWritten: Item[] = [{ subject: written(range.sheet, range.range), order: i * ENTRY_STRIDE }];
    if (read === undefined || read.name === undefined || read.rect === null || total > MAX_RANGE_CELLS) return asWritten;
    const expanded = expandRange(read.key, range.range);
    if (!expanded.ok) return asWritten;
    const name = read.name;
    return expanded.cells.map((address, position) => ({
      subject: cellLabel({ sheet: name, address }),
      id: cellId(read.key, address),
      order: i * ENTRY_STRIDE + position,
    }));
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
  if (probe.resolution <= 0) add('resolution_not_positive');
  if (isRefundAmount && probe.min < 0) add('negative_refund_amount');
}

// A cell that appears twice among the given cells is listed once, at its second place.
function checkDuplicates(issues: Issues, cells: readonly Placed[]): void {
  const seen = new Set<string>();
  const reported = new Set<string>();
  for (const { rank, parameter, item } of cells) {
    if (item.id === undefined) continue;
    if (!seen.has(item.id)) {
      seen.add(item.id);
    } else if (!reported.has(item.id)) {
      reported.add(item.id);
      issues.add(rank, item.order, parameter, item.subject, 'duplicate_cell');
    }
  }
}

// A cell of `cells` that is also one of `against` is listed once, on its own parameter.
function checkUsedTwice(issues: Issues, cells: readonly Placed[], against: readonly Placed[]): void {
  const ids = new Set<string>();
  for (const { item } of against) if (item.id !== undefined) ids.add(item.id);
  const reported = new Set<string>();
  for (const { rank, parameter, item } of cells) {
    if (item.id === undefined || !ids.has(item.id) || reported.has(item.id)) continue;
    reported.add(item.id);
    issues.add(rank, item.order, parameter, item.subject, 'cell_used_twice');
  }
}

// One number of a Bounds_Rule: the reasons attach to the number as written.
function checkBound(issues: Issues, rank: number, parameter: string, value: number): void {
  if (!Number.isFinite(value)) issues.add(rank, 0, parameter, String(value), 'non_finite_number');
}

function crossChecks(spec: RuleSpec, index: CellIndex, issues: Issues): void {
  switch (spec.kind) {
    case 'unchanged': {
      if (spec.pattern === 'resort') return;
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
