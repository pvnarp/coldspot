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
    expect(shown(validateBinding(bounds([gone('B1'), gone('A1:A2'), gone('A1:A2')]), index))).toEqual([
      ['inputs', 'Gone!B1', ['unknown_sheet']],
      ['inputs', 'Gone!A1:A2', ['unknown_sheet']],
      ['inputs', 'Gone!A1:A2', ['unknown_sheet', 'duplicate_cell']],
    ]);
  });
});
