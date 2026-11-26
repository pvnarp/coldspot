import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { ConstantValue, WorkbookModel } from '../../model/workbook';
import { arbFaultyRule, arbRule, type RuleCase } from '../../testing/arbRules';
import { buildCellIndex } from '../cellIndex';
import type { BindingIssue, BindingReasonCode, InputListEntry, ProbeRangeInput, RangeInput, ResolvedBinding, ResolvedCell, ResolvedInput, RuleSpec } from '../types';
import { validateBinding } from './validate';

// Feature: rules-check, Property 7: Binding validation lists every reason once, in order
// Validates: Requirements 1.8, 4.1, 4.2, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16
//
// The oracle below is a reference validator written for this test. It imports nothing from the code
// under test. It reads the model only (Decision R2): a cell with no cell of its own and outside
// every array range (corners in either order) is empty, spill cells included.
//
// PR #57 review round 1 (blocking 1 and 2, should fix 1 and 2): the oracle also covers a list over
// 1,000 cells (named as `the list`, or as its one entry, and not expanded), a Sort_Block of one cell
// (named by its Cell_Label, its reasons joined with the cell's), a Sort_Block over 1,000 cells, an
// entry that shares only parts of itself (each shared part named, a part inside another left out),
// and addresses in any letter case with `$` signs. It builds the resolved binding of a valid rule
// and compares it field by field. `arbEdgeRule` below draws these shapes, which arbRule and
// arbFaultyRule do not.

type Code = BindingReasonCode;

const REASON_ORDER: readonly Code[] = [
  'unknown_sheet',
  'invalid_address',
  'too_many_cells',
  'formula_cell',
  'empty_cell',
  'not_a_number',
  'not_a_usable_constant',
  'too_few_rows',
  'duplicate_cell',
  'cell_used_twice',
  'lower_above_upper',
  'min_above_max',
  'resolution_not_positive',
  'negative_refund_amount',
  'non_finite_number',
  'probe_range_missing',
];

const ENTRY_STRIDE = 2000;
const LIST_LEVEL = Number.MAX_SAFE_INTEGER;
const CELL_LIMIT = 1000;
const LAST_COLUMN = 16384;
const LAST_ROW = 1048576;

type SheetOf = WorkbookModel['sheets'][number];

interface Rect {
  c1: number;
  r1: number;
  c2: number;
  r2: number;
}

interface Item {
  subject: string;
  order: number;
  key: string;
  /** The sheet a shared part is named on: the workbook's name when known, else as written. */
  sheet: string;
  rect?: Rect;
  codes: Code[];
  detail?: string;
  /** The issue of a list over the limit, which is no cell (PR #57 review round 2, should fix 3). */
  listLevel?: true;
}

interface Group {
  rank: number;
  parameter: string;
  items: Item[];
}

type Kind = { k: 'empty' } | { k: 'formula' } | { k: 'constant'; value: ConstantValue };

const keyOf = (name: string): string => name.toLowerCase();

function findSheet(model: WorkbookModel, name: string): SheetOf | undefined {
  return model.sheets.find((s) => keyOf(s.name) === keyOf(name));
}

function parseAddr(text: string): { col: number; row: number } | undefined {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]{0,6})$/.exec(text);
  if (m === null) return undefined;
  let col = 0;
  for (const ch of (m[1] ?? '').toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  const row = Number(m[2]);
  if (col > LAST_COLUMN || row > LAST_ROW) return undefined;
  return { col, row };
}

function colName(n: number): string {
  let out = '';
  let rest = n;
  while (rest > 0) {
    const r = (rest - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    rest = (rest - 1 - r) / 26;
  }
  return out;
}

const addr = (col: number, row: number): string => `${colName(col)}${row}`;
const rectText = (r: Rect): string => (r.c1 === r.c2 && r.r1 === r.r2 ? addr(r.c1, r.r1) : `${addr(r.c1, r.r1)}:${addr(r.c2, r.r2)}`);
const sizeOf = (r: Rect): number => (r.c2 - r.c1 + 1) * (r.r2 - r.r1 + 1);

// A rectangle as the user writes it: the first corner is the top left.
function readRect(text: string): Rect | undefined {
  const parts = text.split(':');
  if (parts.length > 2) return undefined;
  const a = parseAddr(parts[0] ?? '');
  const b = parts.length === 2 ? parseAddr(parts[1] ?? '') : a;
  if (a === undefined || b === undefined) return undefined;
  if (a.col > b.col || a.row > b.row) return undefined;
  return { c1: a.col, r1: a.row, c2: b.col, r2: b.row };
}

// An array formula's range: corners in either order.
function readArea(text: string): Rect | undefined {
  // A third corner makes no range (PR #57 review round 2, should fix 3).
  if (text.split(':').length > 2) return undefined;
  const [p, q] = text.split(':').map(parseAddr);
  if (p === undefined) return undefined;
  const o = q ?? p;
  return { c1: Math.min(p.col, o.col), r1: Math.min(p.row, o.row), c2: Math.max(p.col, o.col), r2: Math.max(p.row, o.row) };
}

function label(sheet: string, text: string): string {
  const plain = /^[\p{L}\p{Nd}_]+$/u.test(sheet);
  return `${plain ? sheet : `'${sheet.replace(/'/g, "''")}'`}!${text}`;
}

function kindAt(sheet: SheetOf, col: number, row: number): Kind {
  for (const cell of sheet.cells) {
    const p = parseAddr(cell.address);
    if (p !== undefined && p.col === col && p.row === row) {
      return cell.kind === 'constant' ? { k: 'constant', value: cell.value } : { k: 'formula' };
    }
  }
  for (const cell of sheet.cells) {
    if (cell.kind !== 'formula' || cell.arrayRange === undefined) continue;
    const r = readArea(cell.arrayRange);
    if (r !== undefined && col >= r.c1 && col <= r.c2 && row >= r.r1 && row <= r.r2) return { k: 'formula' };
  }
  return { k: 'empty' };
}

function loadCodes(kind: Kind, item: Item): void {
  if (kind.k === 'empty') item.codes.push('empty_cell');
  else if (kind.k === 'formula') item.codes.push('formula_cell');
  else if (kind.value.type !== 'number') {
    item.codes.push('not_a_number');
    item.detail = kind.value.type;
  }
}

function probeCodes(probe: ProbeRangeInput | undefined, refundAmount: boolean): Code[] {
  if (probe === undefined) return ['probe_range_missing'];
  const codes: Code[] = [];
  if (![probe.min, probe.max, probe.resolution].every(Number.isFinite)) codes.push('non_finite_number');
  if (probe.min > probe.max) codes.push('min_above_max');
  if (!(probe.resolution > 0)) codes.push('resolution_not_positive');
  if (refundAmount && probe.min < 0) codes.push('negative_refund_amount');
  return codes;
}

// One cell written as a single cell. A cell that reads on a known sheet is named by its Cell_Label.
function single(model: WorkbookModel, sheet: string, address: string, needsNumber: boolean): Item {
  const known = findSheet(model, sheet);
  const rect = address.includes(':') ? undefined : readRect(address);
  const subject = known !== undefined && rect !== undefined ? label(known.name, addr(rect.c1, rect.r1)) : label(sheet, address);
  const item: Item = { subject, order: 0, key: keyOf(sheet), sheet: known?.name ?? sheet, codes: [] };
  if (rect !== undefined) item.rect = rect;
  if (known === undefined) item.codes.push('unknown_sheet');
  if (rect === undefined) item.codes.push('invalid_address');
  if (known !== undefined && rect !== undefined && needsNumber) loadCodes(kindAt(known, rect.c1, rect.r1), item);
  return item;
}

// The items of a list: each entry's cells when the entry reads and the whole list fits in 1,000
// cells, else the entry as written. A list over the limit gets its own item.
function listItems(model: WorkbookModel, parameterEntries: readonly RangeInput[], needsNumber: boolean): Item[][] {
  let total = 0;
  for (const e of parameterEntries) {
    const r = readRect(e.range);
    if (r !== undefined) total += sizeOf(r);
  }
  const over = total > CELL_LIMIT;
  const lists = parameterEntries.map((e, i): Item[] => {
    const known = findSheet(model, e.sheet);
    const rect = readRect(e.range);
    if (known !== undefined && rect !== undefined && !over) {
      const items: Item[] = [];
      let position = 0;
      for (let row = rect.r1; row <= rect.r2; row += 1) {
        for (let col = rect.c1; col <= rect.c2; col += 1) {
          const item: Item = {
            subject: label(known.name, addr(col, row)),
            order: i * ENTRY_STRIDE + position,
            key: keyOf(e.sheet),
            sheet: known.name,
            rect: { c1: col, r1: row, c2: col, r2: row },
            codes: [],
          };
          if (needsNumber) loadCodes(kindAt(known, col, row), item);
          items.push(item);
          position += 1;
        }
      }
      return items;
    }
    const item: Item = { subject: label(e.sheet, e.range), order: i * ENTRY_STRIDE, key: keyOf(e.sheet), sheet: known?.name ?? e.sheet, codes: [] };
    if (rect !== undefined) item.rect = rect;
    if (known === undefined) item.codes.push('unknown_sheet');
    if (rect === undefined) item.codes.push('invalid_address');
    return [item];
  });
  if (over) {
    const only = parameterEntries.length === 1 ? parameterEntries[0] : undefined;
    const subject = only === undefined ? 'the list' : label(only.sheet, only.range);
    lists.push([{ subject, order: only === undefined ? LIST_LEVEL : 0, key: '', sheet: '', codes: ['too_many_cells'], detail: String(total), listLevel: true }]);
  }
  return lists;
}

function inputList(model: WorkbookModel, entries: readonly InputListEntry[]): Item[][] {
  const lists = listItems(model, entries.map((e) => e.target), true);
  entries.forEach((entry, i) => {
    for (const item of lists[i] ?? []) item.codes.push(...probeCodes(entry.probe, false));
  });
  return lists;
}

const meet = (p: Rect, q: Rect): Rect | undefined => {
  const r = { c1: Math.max(p.c1, q.c1), r1: Math.max(p.r1, q.r1), c2: Math.min(p.c2, q.c2), r2: Math.min(p.r2, q.r2) };
  return r.c1 <= r.c2 && r.r1 <= r.r2 ? r : undefined;
};

// Gives `item` the code when the cells it shares with `others` are all of it, else a new item for
// each shared part, named right after it. The parts come from the shared cells one by one: each
// row's runs of shared cells, a run joined to the same run in the row above, in row then column
// order (PR #57 review round 2, blocking 1 and should fix 1). Returns the new items.
function markShared(item: Item, others: readonly Item[], code: Code): Item[] {
  const { rect } = item;
  if (rect === undefined) return [];
  const shared = new Set<string>();
  for (const other of others) {
    if (other.rect === undefined || other.key !== item.key) continue;
    const common = meet(rect, other.rect);
    if (common === undefined) continue;
    for (let row = common.r1; row <= common.r2; row += 1) for (let col = common.c1; col <= common.c2; col += 1) shared.add(`${String(col)},${String(row)}`);
  }
  if (shared.size === 0) return [];
  if (shared.size === sizeOf(rect)) {
    item.codes.push(code);
    return [];
  }
  const parts: Rect[] = [];
  let open: Rect[] = [];
  for (let row = rect.r1; row <= rect.r2; row += 1) {
    const runs: Array<[number, number]> = [];
    for (let col = rect.c1; col <= rect.c2; col += 1) {
      if (!shared.has(`${String(col)},${String(row)}`)) continue;
      const last = runs[runs.length - 1];
      if (last !== undefined && last[1] === col - 1) last[1] = col;
      else runs.push([col, col]);
    }
    const still: Rect[] = [];
    for (const [c1, c2] of runs) {
      const above = open.find((o) => o.c1 === c1 && o.c2 === c2);
      if (above !== undefined) {
        above.r2 = row;
        still.push(above);
      } else {
        const part = { c1, r1: row, c2, r2: row };
        parts.push(part);
        still.push(part);
      }
    }
    open = still;
  }
  return parts
    .sort((a, b) => a.r1 - b.r1 || a.c1 - b.c1)
    .map((p) => ({ subject: label(item.sheet, rectText(p)), order: item.order + 1, key: item.key, sheet: item.sheet, codes: [code] }));
}

function markDuplicates(items: readonly Item[]): Item[] {
  return items.flatMap((item, j) => markShared(item, items.slice(0, j), 'duplicate_cell'));
}

function markUsedTwice(items: readonly Item[], against: readonly Item[]): Item[] {
  return items.flatMap((item) => markShared(item, against, 'cell_used_twice'));
}

function numberItem(subject: string, codes: Code[]): Item {
  return { subject, order: 0, key: '', sheet: '', codes };
}

function sortBlockItems(model: WorkbookModel, sheet: string, range: string): Item[] {
  const known = findSheet(model, sheet);
  const rect = readRect(range);
  const one = known !== undefined && rect !== undefined && sizeOf(rect) === 1;
  const subject = one ? label(known.name, addr(rect.c1, rect.r1)) : label(sheet, range);
  const head: Item = { subject, order: 0, key: keyOf(sheet), sheet: known?.name ?? sheet, codes: [] };
  if (rect !== undefined) head.rect = rect;
  if (known === undefined) head.codes.push('unknown_sheet');
  if (rect === undefined) head.codes.push('invalid_address');
  if (rect === undefined) return [head];
  if (rect.r2 - rect.r1 + 1 < 2) head.codes.push('too_few_rows');
  if (sizeOf(rect) > CELL_LIMIT) {
    head.codes.push('too_many_cells');
    head.detail = String(sizeOf(rect));
    return [head];
  }
  const items: Item[] = [head];
  if (known === undefined) return items;
  let position = 1;
  for (let row = rect.r1; row <= rect.r2; row += 1) {
    for (let col = rect.c1; col <= rect.c2; col += 1) {
      const item: Item = { subject: label(known.name, addr(col, row)), order: one ? 0 : position, key: keyOf(sheet), sheet: known.name, codes: [] };
      const kind = kindAt(known, col, row);
      if (kind.k === 'empty') item.codes.push('empty_cell');
      else if (kind.k === 'formula') item.codes.push('formula_cell');
      else if (kind.value.type === 'error') item.codes.push('not_a_usable_constant');
      items.push(item);
      position += 1;
    }
  }
  return items;
}

function groupsOf(spec: RuleSpec, model: WorkbookModel): Group[] {
  switch (spec.kind) {
    case 'unchanged': {
      if (spec.pattern === 'resort') {
        const watched = single(model, spec.watched.sheet, spec.watched.address, false);
        const items = sortBlockItems(model, spec.sortBlock.sheet, spec.sortBlock.range);
        const [head] = items;
        const blockAsWritten: Item[] = head === undefined ? [] : [{ ...head, codes: [] }];
        const extra = markUsedTwice([watched], blockAsWritten);
        return [
          { rank: 0, parameter: 'watched', items: [watched, ...extra] },
          { rank: 1, parameter: 'sortBlock', items },
        ];
      }
      const watched = single(model, spec.watched.sheet, spec.watched.address, false);
      const base = single(model, spec.base.cell.sheet, spec.base.cell.address, true);
      base.codes.push(...probeCodes(spec.base.probe, false));
      const refund = single(model, spec.refund.sheet, spec.refund.address, true);
      const rebooking = single(model, spec.rebooking.sheet, spec.rebooking.address, true);
      const amount = single(model, spec.refund.sheet, spec.refund.address, false);
      amount.codes = probeCodes(spec.refundAmount, true);
      // Single cells share all of themselves or nothing, so no part is named apart.
      const inputs = [base, refund, rebooking];
      markDuplicates(inputs);
      markUsedTwice([watched], inputs);
      return [
        { rank: 0, parameter: 'watched', items: [watched] },
        { rank: 1, parameter: 'base', items: [base] },
        { rank: 2, parameter: 'refund', items: [refund] },
        { rank: 3, parameter: 'rebooking', items: [rebooking] },
        { rank: 4, parameter: 'refundAmount', items: [amount] },
      ];
    }
    case 'direction': {
      const input = single(model, spec.input.cell.sheet, spec.input.cell.address, true);
      input.codes.push(...probeCodes(spec.input.probe, false));
      const watched = single(model, spec.watched.sheet, spec.watched.address, false);
      markUsedTwice([watched], [input]);
      return [
        { rank: 0, parameter: 'input', items: [input] },
        { rank: 1, parameter: 'watched', items: [watched] },
      ];
    }
    case 'bounds': {
      const watched = single(model, spec.watched.sheet, spec.watched.address, false);
      const lower = numberItem(String(spec.lower), []);
      if (!Number.isFinite(spec.lower)) lower.codes.push('non_finite_number');
      if (spec.lower > spec.upper) lower.codes.push('lower_above_upper');
      const upper = numberItem(String(spec.upper), []);
      if (!Number.isFinite(spec.upper)) upper.codes.push('non_finite_number');
      const inputs = inputList(model, spec.inputs).flat();
      const cells = inputs.filter((i) => i.listLevel !== true);
      const extra = [...markDuplicates(cells), ...markUsedTwice([watched], cells)];
      return [
        { rank: 0, parameter: 'watched', items: [watched] },
        { rank: 1, parameter: 'lower', items: [lower] },
        { rank: 2, parameter: 'upper', items: [upper] },
        { rank: 3, parameter: 'inputs', items: [...inputs, ...extra] },
      ];
    }
    case 'totals': {
      const total = single(model, spec.total.sheet, spec.total.address, false);
      const rows = listItems(model, spec.rows, false).flat();
      const inputs = inputList(model, spec.inputs).flat();
      const rowCells = rows.filter((i) => i.listLevel !== true);
      const inputCells = inputs.filter((i) => i.listLevel !== true);
      const rowExtra = markDuplicates(rowCells);
      const inputExtra = markDuplicates(inputCells);
      markUsedTwice([total], rowCells);
      const rowsUsed = markUsedTwice(rowCells, inputCells);
      const totalUsed = markUsedTwice([total], inputCells);
      return [
        { rank: 0, parameter: 'total', items: [total, ...totalUsed] },
        { rank: 1, parameter: 'rows', items: [...rows, ...rowExtra, ...rowsUsed] },
        { rank: 2, parameter: 'inputs', items: [...inputs, ...inputExtra] },
      ];
    }
  }
}

// The reference result: the issues of the rule, or none when the rule is valid.
function referenceIssues(spec: RuleSpec, model: WorkbookModel): BindingIssue[] {
  const records = new Map<string, { rank: number; order: number; issue: { parameter: string; subject: string; codes: Set<Code>; detail?: string } }>();
  for (const group of groupsOf(spec, model)) {
    for (const item of group.items) {
      if (item.codes.length === 0) continue;
      const id = `${group.rank}|${item.order}|${item.subject}`;
      let record = records.get(id);
      if (record === undefined) {
        record = { rank: group.rank, order: item.order, issue: { parameter: group.parameter, subject: item.subject, codes: new Set() } };
        records.set(id, record);
      }
      for (const code of item.codes) record.issue.codes.add(code);
      if (item.detail !== undefined) record.issue.detail = item.detail;
    }
  }
  const sorted = [...records.values()].sort((a, b) => a.rank - b.rank || a.order - b.order);
  const issues: BindingIssue[] = [];
  for (const { issue } of sorted) {
    const [first, ...rest] = REASON_ORDER.filter((code) => issue.codes.has(code));
    if (first === undefined) continue;
    const out: BindingIssue = { parameter: issue.parameter, subject: issue.subject, reasons: [first, ...rest] };
    if (issue.detail !== undefined) out.detail = issue.detail;
    issues.push(out);
  }
  return issues;
}

// ---- The reference binding of a valid rule ----

function cellOf(model: WorkbookModel, sheet: string, address: string): ResolvedCell {
  const known = findSheet(model, sheet);
  const p = parseAddr(address);
  if (known === undefined || p === undefined) throw new Error('reference: a valid rule names a cell that does not read');
  return { sheet: known.name, address: addr(p.col, p.row) };
}

function numberAt(model: WorkbookModel, cell: ResolvedCell): number {
  const known = findSheet(model, cell.sheet);
  const p = parseAddr(cell.address);
  if (known === undefined || p === undefined) throw new Error('reference: no such cell');
  const kind = kindAt(known, p.col, p.row);
  if (kind.k !== 'constant' || kind.value.type !== 'number') throw new Error('reference: a valid input holds no number');
  return kind.value.value;
}

function cellsOf(model: WorkbookModel, range: RangeInput): ResolvedCell[] {
  const known = findSheet(model, range.sheet);
  const r = readRect(range.range);
  if (known === undefined || r === undefined) throw new Error('reference: a valid list entry does not read');
  const out: ResolvedCell[] = [];
  for (let row = r.r1; row <= r.r2; row += 1) for (let col = r.c1; col <= r.c2; col += 1) out.push({ sheet: known.name, address: addr(col, row) });
  return out;
}

const probeOf = (p: ProbeRangeInput | undefined): { min: number; max: number; resolution: number } => {
  if (p === undefined) throw new Error('reference: a valid input has no probe');
  return { min: p.min, max: p.max, resolution: p.resolution };
};

function inputsOf(model: WorkbookModel, entries: readonly InputListEntry[]): ResolvedInput[] {
  return entries.flatMap((e) => cellsOf(model, e.target).map((cell) => ({ cell, load: numberAt(model, cell), probe: probeOf(e.probe) })));
}

function referenceBinding(spec: RuleSpec, model: WorkbookModel): ResolvedBinding {
  switch (spec.kind) {
    case 'unchanged': {
      const watched = cellOf(model, spec.watched.sheet, spec.watched.address);
      if (spec.pattern === 'resort') {
        const cells = cellsOf(model, spec.sortBlock);
        const r = readRect(spec.sortBlock.range);
        const known = findSheet(model, spec.sortBlock.sheet);
        if (r === undefined || known === undefined) throw new Error('reference: no block');
        const loads = cells.map((c): ConstantValue => {
          const p = parseAddr(c.address);
          const kind = p === undefined ? undefined : kindAt(known, p.col, p.row);
          if (kind?.k !== 'constant') throw new Error('reference: a block cell holds no constant');
          return kind.value;
        });
        return {
          kind: 'resort',
          watched,
          block: { sheet: known.name, topLeft: addr(r.c1, r.r1), bottomRight: addr(r.c2, r.r2), rows: r.r2 - r.r1 + 1, cols: r.c2 - r.c1 + 1, cells, loads },
        };
      }
      const baseCell = cellOf(model, spec.base.cell.sheet, spec.base.cell.address);
      const refund = cellOf(model, spec.refund.sheet, spec.refund.address);
      const rebooking = cellOf(model, spec.rebooking.sheet, spec.rebooking.address);
      const refundLoad = numberAt(model, refund);
      const rebookingLoad = numberAt(model, rebooking);
      const binding: ResolvedBinding = {
        kind: 'offsetting',
        watched,
        base: { cell: baseCell, load: numberAt(model, baseCell), probe: probeOf(spec.base.probe) },
        refund,
        rebooking,
        refundLoad,
        rebookingLoad,
        refundAmount: probeOf(spec.refundAmount),
      };
      return rebookingLoad > 0 && refundLoad === -rebookingLoad ? { ...binding, loadDerived: rebookingLoad } : binding;
    }
    case 'direction': {
      const cell = cellOf(model, spec.input.cell.sheet, spec.input.cell.address);
      return { kind: 'direction', input: { cell, load: numberAt(model, cell), probe: probeOf(spec.input.probe) }, watched: cellOf(model, spec.watched.sheet, spec.watched.address) };
    }
    case 'bounds':
      return { kind: 'bounds', watched: cellOf(model, spec.watched.sheet, spec.watched.address), lower: spec.lower, upper: spec.upper, inputs: inputsOf(model, spec.inputs) };
    case 'totals':
      return {
        kind: 'totals',
        total: cellOf(model, spec.total.sheet, spec.total.address),
        rows: spec.rows.flatMap((r) => cellsOf(model, r)),
        inputs: inputsOf(model, spec.inputs),
      };
  }
}

// ---- Edge shapes (PR #57 review round 1, blocking 1 and 2, should fix 2) ----

const probe: ProbeRangeInput = { min: 0, max: 10, resolution: 1 };

// Another spelling of a valid address: lower case, `$` signs, or both.
function respell(address: string, how: number): string {
  const m = /^([A-Z]+)([0-9]+)$/.exec(address);
  if (m === null) return address;
  const letters = how % 2 === 1 ? (m[1] ?? '').toLowerCase() : (m[1] ?? '');
  return how >= 2 ? `$${letters}$${m[2] ?? ''}` : `${letters}${m[2] ?? ''}`;
}

const arbSmallRect: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 4 }), fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 3 }))
  .map(([c, r, w, h]) => rectText({ c1: c, r1: r, c2: c + w, r2: r + h }));

interface EdgeCase extends RuleCase {
  shape: string;
}

const arbEdgeRule: fc.Arbitrary<EdgeCase> = arbRule.chain(({ model, spec }) => {
  const first = model.sheets[0]?.name ?? 'S';
  let gone = 'Gone';
  while (findSheet(model, gone) !== undefined) gone = `${gone}x`;
  // The workbook again, with each array formula's range written bottom corner first.
  const flipped: WorkbookModel = {
    ...model,
    sheets: model.sheets.map((s) => ({
      ...s,
      cells: s.cells.map((c) => (c.kind === 'formula' && c.arrayRange !== undefined ? { ...c, arrayRange: c.arrayRange.split(':').reverse().join(':') } : c)),
    })),
  };
  const withModel = (m: WorkbookModel, s: RuleSpec, shape: string): EdgeCase => ({ model: m, index: buildCellIndex(m), spec: s, shape });
  const gonePieces = fc.array(arbSmallRect, { minLength: 2, maxLength: 5 }).map((ranges) => ranges.map((range): InputListEntry => ({ target: { sheet: gone, range }, probe })));
  const over = fc.integer({ min: 990, max: 1010 });
  const choices: Array<fc.Arbitrary<EdgeCase>> = [
    fc.integer({ min: 0, max: 3 }).map((how) => {
      const s = structuredClone(spec);
      if (s.kind === 'totals') s.total.address = respell(s.total.address, how);
      else s.watched.address = respell(s.watched.address, how);
      // G2 is inside the flipped range G3:G1, so it must read as a formula cell (PR #57 review
      // round 2, should fix 2).
      if (s.kind === 'bounds' || s.kind === 'totals') s.inputs = [...s.inputs, { target: { sheet: first, range: 'G2' }, probe }];
      if (s.kind === 'direction') s.input.cell = { sheet: first, address: 'G2' };
      return withModel(flipped, s, 'spelling and a flipped array range');
    }),
  ];
  if (spec.kind === 'bounds' || spec.kind === 'totals') {
    choices.push(
      gonePieces.map((pieces) => {
        const s = structuredClone(spec);
        if (s.kind === 'bounds' || s.kind === 'totals') s.inputs = [...s.inputs, ...pieces];
        return withModel(model, s, 'parts shared on an unknown sheet');
      }),
      over.map((n) => {
        const s = structuredClone(spec);
        if (s.kind === 'bounds' || s.kind === 'totals') s.inputs = [...s.inputs, { target: { sheet: first, range: `H1:H${String(n)}` }, probe }];
        return withModel(model, s, 'an input list near the limit');
      }),
      over.map((n) => {
        const s = structuredClone(spec);
        if (s.kind === 'bounds' || s.kind === 'totals') s.inputs = [{ target: { sheet: first, range: `H1:H${String(n)}` }, probe }];
        return withModel(model, s, 'one input entry near the limit');
      }),
    );
  }
  if (spec.kind === 'totals') {
    choices.push(
      fc.tuple(fc.integer({ min: 1, max: 999 }), over).map(([cut, n]) => {
        const s = structuredClone(spec);
        if (s.kind === 'totals') s.rows = [{ sheet: first, range: `H1:H${String(cut)}` }, { sheet: first, range: `H${String(cut + 1)}:H${String(Math.max(cut + 1, n))}` }];
        return withModel(model, s, 'row cells split near the limit');
      }),
    );
  }
  if (spec.kind === 'unchanged' && spec.pattern === 'resort') {
    choices.push(
      fc.tuple(fc.integer({ min: 1, max: 7 }), fc.integer({ min: 1, max: 10 }), fc.integer({ min: 0, max: 3 })).map(([c, r, how]) => {
        const s = structuredClone(spec);
        if (s.kind === 'unchanged' && s.pattern === 'resort') s.sortBlock = { sheet: first, range: respell(addr(c, r), how) };
        return withModel(model, s, 'a Sort_Block of one cell');
      }),
      fc.tuple(fc.integer({ min: 499, max: 502 }), fc.constantFrom(first, gone)).map(([n, sheet]) => {
        const s = structuredClone(spec);
        if (s.kind === 'unchanged' && s.pattern === 'resort') s.sortBlock = { sheet, range: `H1:I${String(n)}` };
        return withModel(model, s, 'a Sort_Block near the limit');
      }),
    );
  }
  return fc.oneof(...choices);
});

const RUNS = 300;

describe('Feature: rules-check, Property 7: Binding validation lists every reason once, in order', () => {
  it('returns exactly the issues of the reference validator for rules with injected faults', () => {
    fc.assert(
      fc.property(arbFaultyRule, ({ model, index, faulty }) => {
        const result = validateBinding(faulty, index);
        const expected = referenceIssues(faulty, model);
        if (result.ok) {
          expect(expected).toEqual([]);
        } else {
          expect(result.issues).toEqual(expected);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('returns exactly the reference issues or binding for list limits, one-cell blocks, shared parts and spellings', () => {
    fc.assert(
      fc.property(arbEdgeRule, ({ model, index, spec }) => {
        const result = validateBinding(spec, index);
        const expected = referenceIssues(spec, model);
        if (result.ok) {
          expect(expected).toEqual([]);
          expect(result.binding).toEqual(referenceBinding(spec, model));
        } else {
          expect(result.issues).toEqual(expected);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('rejects a faulty rule and names every fault that was applied', () => {
    fc.assert(
      fc.property(arbFaultyRule, ({ index, faulty, faults }) => {
        const result = validateBinding(faulty, index);
        expect(result.ok).toBe(false);
        if (result.ok) return;
        const given = new Set(result.issues.flatMap((issue) => issue.reasons));
        for (const code of faults) expect(given.has(code)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it('lists each reason of an item once, in the reason order, and gives no empty issue', () => {
    fc.assert(
      fc.property(arbFaultyRule, ({ index, faulty }) => {
        const result = validateBinding(faulty, index);
        if (result.ok) return;
        for (const issue of result.issues) {
          expect(issue.reasons.length).toBeGreaterThan(0);
          const positions = issue.reasons.map((code) => REASON_ORDER.indexOf(code));
          expect(positions.every((p) => p >= 0)).toBe(true);
          expect(positions).toEqual([...new Set(positions)].sort((a, b) => a - b));
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('resolves a valid rule to the reference binding, as plain data, and the reference finds no issue', () => {
    fc.assert(
      fc.property(arbRule, ({ model, index, spec }) => {
        const result = validateBinding(spec, index);
        expect(referenceIssues(spec, model)).toEqual([]);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(isPlainData(result.binding)).toBe(true);
        expect(result.binding).toEqual(referenceBinding(spec, model));
      }),
      { numRuns: RUNS },
    );
  });
});
