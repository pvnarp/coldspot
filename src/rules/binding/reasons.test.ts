import { describe, expect, it } from 'vitest';
import type { BindingIssue, BindingReasonCode } from '../types';
import { BINDING_REASON_ORDER, describeBindingIssue } from './reasons';

const ALL_CODES: BindingReasonCode[] = [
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

function issue(code: BindingReasonCode, detail?: string): BindingIssue {
  const base: BindingIssue = { parameter: 'Input_Cells', subject: 'Sheet1!B2', reasons: [code] };
  return detail === undefined ? base : { ...base, detail };
}

describe('BINDING_REASON_ORDER', () => {
  it('lists every reason code once, in the order of Requirement 4', () => {
    expect([...BINDING_REASON_ORDER]).toEqual(ALL_CODES);
  });
});

describe('describeBindingIssue', () => {
  const expected: Record<BindingReasonCode, string> = {
    unknown_sheet: 'Input_Cells: Sheet1!B2 is on a sheet that the workbook does not have.',
    invalid_address:
      'Input_Cells: Sheet1!B2 is not written as one cell such as B2, or as a range such as B2:C3 where a range is accepted.',
    too_many_cells: 'Input_Cells: Sheet1!B2 has too many cells, and the limit is 1,000.',
    formula_cell: 'Input_Cells: Sheet1!B2 holds a formula, and only a typed value can be used here.',
    empty_cell: 'Input_Cells: Sheet1!B2 is empty.',
    not_a_number: 'Input_Cells: Sheet1!B2 does not hold a number.',
    not_a_usable_constant: 'Input_Cells: Sheet1!B2 holds an error value, which cannot be used here.',
    too_few_rows: 'Input_Cells: Sheet1!B2 has fewer than two rows.',
    duplicate_cell: 'Input_Cells: Sheet1!B2 is listed more than once.',
    cell_used_twice: 'Input_Cells: Sheet1!B2 is used for two different parts of the rule.',
    lower_above_upper: 'Input_Cells: Sheet1!B2 has a lower value above its upper value.',
    min_above_max: 'Input_Cells: Sheet1!B2 has a probe range with a min above its max.',
    resolution_not_positive:
      'Input_Cells: Sheet1!B2 has a probe range with a resolution that is not above zero.',
    negative_refund_amount:
      'Input_Cells: Sheet1!B2 has a refund amount probe range with a min below 0.',
    non_finite_number: 'Input_Cells: Sheet1!B2 has a number that is not finite (NaN or infinity).',
    probe_range_missing: 'Input_Cells: Sheet1!B2 needs a probe range and has none.',
  };

  for (const code of ALL_CODES) {
    it(`gives the plain text for ${code}`, () => {
      expect(describeBindingIssue(issue(code))).toBe(expected[code]);
    });
  }

  it('states the count and the limit for too_many_cells', () => {
    expect(describeBindingIssue(issue('too_many_cells', '1,001'))).toBe(
      'Input_Cells: Sheet1!B2 has 1,001 cells, and the limit is 1,000.',
    );
  });

  it('states the constant type for not_a_number', () => {
    expect(describeBindingIssue(issue('not_a_number', 'text'))).toBe(
      'Input_Cells: Sheet1!B2 holds a text value, not a number.',
    );
  });

  it('lists two reasons in BINDING_REASON_ORDER whatever order the issue gives them', () => {
    const forward: BindingIssue = {
      parameter: 'Watched_Cell',
      subject: 'Sheet1!A1',
      reasons: ['formula_cell', 'cell_used_twice'],
    };
    const backward: BindingIssue = { ...forward, reasons: ['cell_used_twice', 'formula_cell'] };
    const text = describeBindingIssue(forward);
    expect(text).toBe(
      'Watched_Cell: Sheet1!A1 holds a formula, and only a typed value can be used here; and is used for two different parts of the rule.',
    );
    expect(describeBindingIssue(backward)).toBe(text);
  });

  it('names the item as written when it is not a cell', () => {
    const text = describeBindingIssue({
      parameter: 'Sort_Block',
      subject: 'C5:A2',
      reasons: ['invalid_address'],
    });
    expect(text.startsWith('Sort_Block: C5:A2 ')).toBe(true);
  });

  it('holds no em dash, en dash or library error prefix in any text', () => {
    const emDash = String.fromCharCode(0x2014);
    const enDash = String.fromCharCode(0x2013);
    const all: BindingIssue = {
      parameter: 'P',
      subject: 'S',
      reasons: ['unknown_sheet', ...ALL_CODES.slice(1)],
      detail: '3',
    };
    for (const text of [describeBindingIssue(all), ...ALL_CODES.map((c) => describeBindingIssue(issue(c)))]) {
      expect(text).not.toContain(emDash);
      expect(text).not.toContain(enDash);
      expect(text).not.toContain('Error:');
    }
  });
});
