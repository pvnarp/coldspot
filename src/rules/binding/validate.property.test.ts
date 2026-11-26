import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { ConstantValue, WorkbookModel } from '../../model/workbook';
import { arbFaultyRule, arbRule } from '../../testing/arbRules';
import type { BindingIssue, BindingReasonCode, ProbeRangeInput, RuleSpec } from '../types';
import { validateBinding } from './validate';

// Feature: rules-check, Property 7: Binding validation lists every reason once, in order
// Validates: Requirements 1.8, 4.1, 4.2, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16
//
// The oracle below is a reference validator written for this test. It imports nothing from the code
// under test. It reads the model only (Decision R2): a cell with no cell of its own and outside
// every array range is empty, spill cells included. Limits of the oracle: it handles the shapes
// that arbRule and arbFaultyRule make. It treats an overlap of an unexpanded range with another
// item as a whole-item overlap, it never meets a list over 1,000 cells, and it never meets a
// Sort_Block of one cell.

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
  rect?: Rect;
  codes: Code[];
  detail?: string;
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
  const m = /^([A-Z]+)([1-9][0-9]*)$/.exec(text);
  if (m === null) return undefined;
  let col = 0;
  for (const ch of m[1] ?? '') col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col, row: Number(m[2]) };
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

function readRect(text: string): Rect | undefined {
  const parts = text.split(':');
  if (parts.length > 2) return undefined;
  const a = parseAddr(parts[0] ?? '');
  const b = parts.length === 2 ? parseAddr(parts[1] ?? '') : a;
  if (a === undefined || b === undefined) return undefined;
  if (a.col > b.col || a.row > b.row) return undefined;
  return { c1: a.col, r1: a.row, c2: b.col, r2: b.row };
}

function label(sheet: string, text: string): string {
  const plain = /^[\p{L}\p{N}_]+$/u.test(sheet);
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
    const r = readRect(cell.arrayRange);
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

// One cell written as a single cell.
function single(model: WorkbookModel, sheet: string, address: string, needsNumber: boolean): Item {
  const known = findSheet(model, sheet);
  const rect = address.includes(':') ? undefined : readRect(address);
  const item: Item = { subject: label(sheet, address), order: 0, key: keyOf(sheet), codes: [] };
  if (rect !== undefined) item.rect = rect;
  if (known === undefined) item.codes.push('unknown_sheet');
  if (rect === undefined) item.codes.push('invalid_address');
  if (known !== undefined && rect !== undefined && needsNumber) loadCodes(kindAt(known, rect.c1, rect.r1), item);
  return item;
}

// The items of a list entry: its cells when it reads, else the entry as written.
function entryItems(model: WorkbookModel, entry: number, sheet: string, range: string, needsNumber: boolean): Item[] {
  const known = findSheet(model, sheet);
  const rect = readRect(range);
  if (known !== undefined && rect !== undefined) {
    const items: Item[] = [];
    let position = 0;
    for (let row = rect.r1; row <= rect.r2; row += 1) {
      for (let col = rect.c1; col <= rect.c2; col += 1) {
        const address = `${colName(col)}${row}`;
        const item: Item = {
          subject: label(known.name, address),
          order: entry * ENTRY_STRIDE + position,
          key: keyOf(sheet),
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
  const item: Item = { subject: label(sheet, range), order: entry * ENTRY_STRIDE, key: keyOf(sheet), codes: [] };
  if (rect !== undefined) item.rect = rect;
  if (known === undefined) item.codes.push('unknown_sheet');
  if (rect === undefined) item.codes.push('invalid_address');
  return [item];
}

function inputList(
  model: WorkbookModel,
  entries: ReadonlyArray<{ target: { sheet: string; range: string }; probe?: ProbeRangeInput }>,
): Item[] {
  return entries.flatMap((entry, i) => {
    const items = entryItems(model, i, entry.target.sheet, entry.target.range, true);
    for (const item of items) item.codes.push(...probeCodes(entry.probe, false));
    return items;
  });
}

function overlap(a: Item, b: Item): boolean {
  if (a.rect === undefined || b.rect === undefined || a.key !== b.key) return false;
  return a.rect.c1 <= b.rect.c2 && b.rect.c1 <= a.rect.c2 && a.rect.r1 <= b.rect.r2 && b.rect.r1 <= a.rect.r2;
}

function markDuplicates(items: readonly Item[]): void {
  items.forEach((item, j) => {
    if (items.slice(0, j).some((earlier) => overlap(item, earlier))) item.codes.push('duplicate_cell');
  });
}

function markUsedTwice(items: readonly Item[], against: readonly Item[]): void {
  for (const item of items) {
    if (against.some((other) => overlap(item, other))) item.codes.push('cell_used_twice');
  }
}

function numberItem(subject: string, codes: Code[]): Item {
  return { subject, order: 0, key: '', codes };
}

function groupsOf(spec: RuleSpec, model: WorkbookModel): Group[] {
  switch (spec.kind) {
    case 'unchanged': {
      if (spec.pattern === 'resort') {
        const watched = single(model, spec.watched.sheet, spec.watched.address, false);
        const { sheet, range } = spec.sortBlock;
        const known = findSheet(model, sheet);
        const rect = readRect(range);
        const head: Item = { subject: label(sheet, range), order: 0, key: keyOf(sheet), codes: [] };
        const items: Item[] = [head];
        if (rect !== undefined) head.rect = rect;
        if (known === undefined) head.codes.push('unknown_sheet');
        if (rect === undefined) head.codes.push('invalid_address');
        if (rect !== undefined && rect.r2 - rect.r1 + 1 < 2) head.codes.push('too_few_rows');
        if (known !== undefined && rect !== undefined) {
          let position = 1;
          for (let row = rect.r1; row <= rect.r2; row += 1) {
            for (let col = rect.c1; col <= rect.c2; col += 1) {
              const item: Item = {
                subject: label(known.name, `${colName(col)}${row}`),
                order: position,
                key: keyOf(sheet),
                codes: [],
              };
              const kind = kindAt(known, col, row);
              if (kind.k === 'empty') item.codes.push('empty_cell');
              else if (kind.k === 'formula') item.codes.push('formula_cell');
              else if (kind.value.type === 'error') item.codes.push('not_a_usable_constant');
              items.push(item);
              position += 1;
            }
          }
        }
        markUsedTwice([watched], [head]);
        return [
          { rank: 0, parameter: 'watched', items: [watched] },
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
      markDuplicates([base, refund, rebooking]);
      markUsedTwice([watched], [base, refund, rebooking]);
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
      const inputs = inputList(model, spec.inputs);
      markDuplicates(inputs);
      markUsedTwice([watched], inputs);
      return [
        { rank: 0, parameter: 'watched', items: [watched] },
        { rank: 1, parameter: 'lower', items: [lower] },
        { rank: 2, parameter: 'upper', items: [upper] },
        { rank: 3, parameter: 'inputs', items: inputs },
      ];
    }
    case 'totals': {
      const total = single(model, spec.total.sheet, spec.total.address, false);
      const rows = spec.rows.flatMap((row, i) => entryItems(model, i, row.sheet, row.range, false));
      const inputs = inputList(model, spec.inputs);
      markDuplicates(rows);
      markDuplicates(inputs);
      markUsedTwice([total], rows);
      markUsedTwice([total, ...rows], inputs);
      return [
        { rank: 0, parameter: 'total', items: [total] },
        { rank: 1, parameter: 'rows', items: rows },
        { rank: 2, parameter: 'inputs', items: inputs },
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
          const positions = issue.reasons.map((code) => REASON_ORDER.indexOf(code));
          expect(positions.every((p) => p >= 0)).toBe(true);
          expect(positions).toEqual([...new Set(positions)].sort((a, b) => a - b));
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('resolves a valid rule to a plain-data binding of its own kind, and the reference finds no issue', () => {
    fc.assert(
      fc.property(arbRule, ({ model, index, spec }) => {
        const result = validateBinding(spec, index);
        expect(referenceIssues(spec, model)).toEqual([]);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(isPlainData(result.binding)).toBe(true);
        const expectedKind = spec.kind === 'unchanged' ? (spec.pattern === 'resort' ? 'resort' : 'offsetting') : spec.kind;
        expect(result.binding.kind).toBe(expectedKind);
      }),
      { numRuns: RUNS },
    );
  });
});
