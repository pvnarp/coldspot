import { describe, expect, it } from 'vitest';
import type { WorkbookModel } from '../../model/workbook';
import { buildCellIndex } from '../cellIndex';
import type { InputListEntry, RuleSpec } from '../types';
import { validateBinding } from './validate';
import type { BindingIssue, BindingResult } from './validate';

// PR #57 review round 1, blocking 1. Requirement 4, criterion 10 names every repeated cell. An
// entry that is not expanded and shares cells with several earlier items names each shared part,
// not only the first one found. Worked by hand.

const model: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  names: [],
  externalLinks: [],
  sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [{ address: 'G3', kind: 'constant', value: { type: 'number', value: 0 } }] }],
};
const index = buildCellIndex(model);
const probe = { min: 0, max: 10, resolution: 1 };
const gone = (range: string): InputListEntry => ({ target: { sheet: 'Gone', range }, probe });
const bounds = (inputs: [InputListEntry, ...InputListEntry[]]): RuleSpec => ({
  kind: 'bounds',
  watched: { sheet: 'Sheet1', address: 'G3' },
  lower: 0,
  upper: 10,
  inputs,
});

type Shown = [string, string, string[]];
function shown(result: BindingResult): Shown[] {
  expect(result.ok).toBe(false);
  if (result.ok) return [];
  return result.issues.map((i: BindingIssue): Shown => [i.parameter, i.subject, [...i.reasons]]);
}

describe('PR #57 review round 1, blocking 1: every shared part of an entry is named', () => {
  it('names both repeated cells when a range repeats two earlier cells', () => {
    expect(shown(validateBinding(bounds([gone('A1'), gone('A3'), gone('A1:A3')]), index))).toEqual([
      ['inputs', 'Gone!A1', ['unknown_sheet']],
      ['inputs', 'Gone!A3', ['unknown_sheet']],
      ['inputs', 'Gone!A1:A3', ['unknown_sheet']],
      ['inputs', 'Gone!A1', ['duplicate_cell']],
      ['inputs', 'Gone!A3', ['duplicate_cell']],
    ]);
  });

  it('names a shared part once when one earlier item holds it inside another', () => {
    expect(shown(validateBinding(bounds([gone('A1:A4'), gone('A2'), gone('A1:A3:B1'), gone('A2:B3')]), index))).toEqual([
      ['inputs', 'Gone!A1:A4', ['unknown_sheet']],
      ['inputs', 'Gone!A2', ['unknown_sheet', 'duplicate_cell']],
      ['inputs', 'Gone!A1:A3:B1', ['unknown_sheet', 'invalid_address']],
      ['inputs', 'Gone!A2:B3', ['unknown_sheet']],
      ['inputs', 'Gone!A2:A3', ['duplicate_cell']],
    ]);
  });

  it('names the whole entry when one earlier item covers it, beside the other parts', () => {
    // The first entry is A1, inside A1:A2, so the last entry also meets a smaller shared part (A1).
    // Row 3 is the second entry repeating A1. The last entry repeats the second entry whole, so it
    // is named once (row 4), with no separate A1 row of its own (PR #57 follow-up: B1 lay outside
    // A1:A2, so no smaller part sat beside the whole match).
    expect(shown(validateBinding(bounds([gone('A1'), gone('A1:A2'), gone('A1:A2')]), index))).toEqual([
      ['inputs', 'Gone!A1', ['unknown_sheet']],
      ['inputs', 'Gone!A1:A2', ['unknown_sheet']],
      ['inputs', 'Gone!A1', ['duplicate_cell']],
      ['inputs', 'Gone!A1:A2', ['unknown_sheet', 'duplicate_cell']],
    ]);
  });
});

describe('PR #57 review round 2: shared parts are disjoint, and a covered entry is named whole', () => {
  it('blocking 1: names no repeated cell twice when two shared parts cross', () => {
    expect(shown(validateBinding(bounds([gone('B1:B3'), gone('A2:C2'), gone('A1:C3')]), index))).toEqual([
      ['inputs', 'Gone!B1:B3', ['unknown_sheet']],
      ['inputs', 'Gone!A2:C2', ['unknown_sheet']],
      ['inputs', 'Gone!B2', ['duplicate_cell']],
      ['inputs', 'Gone!A1:C3', ['unknown_sheet']],
      ['inputs', 'Gone!B1', ['duplicate_cell']],
      ['inputs', 'Gone!A2:C2', ['duplicate_cell']],
      ['inputs', 'Gone!B3', ['duplicate_cell']],
    ]);
  });

  it('should fix 1: names the entry itself when earlier items cover it together', () => {
    expect(shown(validateBinding(bounds([gone('A1'), gone('A2'), gone('A1:A2')]), index))).toEqual([
      ['inputs', 'Gone!A1', ['unknown_sheet']],
      ['inputs', 'Gone!A2', ['unknown_sheet']],
      ['inputs', 'Gone!A1:A2', ['unknown_sheet', 'duplicate_cell']],
    ]);
  });

  it('should fix 1: lists the parts of one entry by reason, in the reason order, then by row and column', () => {
    const spec: RuleSpec = {
      kind: 'totals',
      total: { sheet: 'Sheet1', address: 'G3' },
      rows: [{ sheet: 'Gone', range: 'C3' }, { sheet: 'Gone', range: 'A1:C3' }],
      inputs: [gone('A1')],
    };
    expect(shown(validateBinding(spec, index))).toEqual([
      ['rows', 'Gone!C3', ['unknown_sheet']],
      ['rows', 'Gone!A1:C3', ['unknown_sheet']],
      ['rows', 'Gone!C3', ['duplicate_cell']],
      ['rows', 'Gone!A1', ['cell_used_twice']],
      ['inputs', 'Gone!A1', ['unknown_sheet']],
    ]);
  });

  it('blocking 2: checks 20,000 copies of one two-cell entry quickly', () => {
    const many = Array.from({ length: 20000 }, () => gone('A1:A2')) as [InputListEntry, ...InputListEntry[]];
    const started = performance.now();
    const result = validateBinding(bounds(many), index);
    const took = performance.now() - started;
    expect(result.ok).toBe(false);
    expect(took).toBeLessThan(1000);
  });

  it('blocking 2: checks one large entry against 20,000 earlier single cells quickly', () => {
    const singles = Array.from({ length: 19999 }, (_, i) => gone(`A${String(i + 2)}`));
    const all: [InputListEntry, ...InputListEntry[]] = [gone('A1'), ...singles, gone('A1:B30000')];
    const started = performance.now();
    const result = validateBinding(bounds(all), index);
    const took = performance.now() - started;
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.filter((i) => i.reasons.includes('duplicate_cell')).map((i) => i.subject)).toEqual(['Gone!A1:A20000']);
    expect(took).toBeLessThan(1000);
  });
});
