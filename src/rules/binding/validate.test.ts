import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { CellModel, ConstantValue, WorkbookModel } from '../../model/workbook';
import { buildCellIndex } from '../cellIndex';
import type { InputListEntry, RuleSpec } from '../types';
import { validateBinding } from './validate';
import type { BindingIssue, BindingReasonCode, BindingResult } from './validate';

const num = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});
const constant = (address: string, value: ConstantValue): CellModel => ({ address, kind: 'constant', value });
const formula = (address: string, text: string): CellModel => ({ address, kind: 'formula', formula: text });

function modelOf(sheets: Array<{ name: string; cells: CellModel[] }>): WorkbookModel {
  return {
    fileName: 'test.xlsx',
    date1904: false,
    sheets: sheets.map((s) => ({ name: s.name, visibility: 'visible', cells: s.cells })),
    names: [],
    externalLinks: [],
  };
}

const probe = { min: 0, max: 10, resolution: 1 };

const model = modelOf([
  {
    name: 'Sheet1',
    cells: [
      num('A1', 5),
      num('A2', 6),
      num('A3', 7),
      num('B1', 1),
      constant('B2', { type: 'text', value: 'hi' }),
      constant('B3', { type: 'error', code: '#N/A' }),
      formula('C1', 'A1*2'),
      formula('C2', 'A2*2'),
      formula('C3', 'A3*2'),
      constant('E1', { type: 'text', value: 'x' }),
      constant('E2', { type: 'number', value: 3 }),
      constant('E3', { type: 'boolean', value: true }),
      constant('F1', { type: 'error', code: '#DIV/0!' }),
      num('G1', -5),
      num('G2', 5),
      num('G3', 0),
    ],
  },
  { name: 'Other', cells: [num('A1', 100), num('A2', 200)] },
]);
const index = buildCellIndex(model);

function issuesOf(result: BindingResult): BindingIssue[] {
  if (result.ok) throw new Error('expected issues');
  return result.issues;
}

const reasonsOf = (result: BindingResult): BindingReasonCode[][] => issuesOf(result).map((i) => [...i.reasons]);

const direction = (cell: { sheet: string; address: string }, watched = { sheet: 'Sheet1', address: 'C1' }): RuleSpec => ({
  kind: 'direction',
  input: { cell, probe },
  watched,
});

const entry = (sheet: string, range: string, withProbe = true): InputListEntry =>
  withProbe ? { target: { sheet, range }, probe } : { target: { sheet, range } };

describe('validateBinding part 1: single cells', () => {
  it('resolves a direction rule', () => {
    const result = validateBinding(direction({ sheet: 'sheet1', address: '$a$1' }), index);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.binding).toEqual({
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' }, load: 5, probe },
      watched: { sheet: 'Sheet1', address: 'C1' },
    });
  });

  it('rejects an unknown sheet and names it', () => {
    const issues = issuesOf(validateBinding(direction({ sheet: 'Nope', address: 'A1' }), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['unknown_sheet']);
    expect(issues[0]?.subject).toBe('Nope!A1');
    expect(issues[0]?.parameter).toBe('input');
  });

  it('rejects an invalid address, a range where none is accepted and a reversed range', () => {
    for (const address of ['A0', 'A1:A2', 'Sheet1!A1', '', 'ZZZZ1']) {
      const result = validateBinding(direction({ sheet: 'Sheet1', address }), index);
      expect(reasonsOf(result)).toEqual([['invalid_address']]);
    }
  });

  it('lists an A01 address on an unknown sheet once with both reasons', () => {
    const issues = issuesOf(validateBinding(direction({ sheet: 'Nope', address: 'A01' }), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['unknown_sheet', 'invalid_address']);
  });

  it('rejects a formula cell, an empty cell, and a text, boolean or error constant as an Input_Cell', () => {
    const cases: Array<[string, BindingReasonCode, string | undefined]> = [
      ['C1', 'formula_cell', undefined],
      ['Z50', 'empty_cell', undefined],
      ['B2', 'not_a_number', 'text'],
      ['B3', 'not_a_number', 'error'],
      ['E3', 'not_a_number', 'boolean'],
    ];
    for (const [address, code, detail] of cases) {
      // The watched cell is G3, not the default C1: this fixture predates part 2, and C1 as both
      // the watched cell and an input broke Requirement 4, criterion 11 (cell used twice).
      const issues = issuesOf(validateBinding(direction({ sheet: 'Sheet1', address }, { sheet: 'Sheet1', address: 'G3' }), index));
      expect(issues).toHaveLength(1);
      expect(issues[0]?.reasons).toEqual([code]);
      expect(issues[0]?.detail).toBe(detail);
      expect(issues[0]?.subject).toBe(`Sheet1!${address}`);
    }
  });

  it('does not check the kind of a watched cell', () => {
    for (const address of ['C1', 'B2', 'Z50']) {
      expect(validateBinding(direction({ sheet: 'Sheet1', address: 'A1' }, { sheet: 'Sheet1', address }), index).ok).toBe(true);
    }
  });

  it('lists the issues in the order of the rule parameters', () => {
    const issues = issuesOf(validateBinding(direction({ sheet: 'Sheet1', address: 'Z50' }, { sheet: 'Nope', address: 'A1' }), index));
    expect(issues.map((i) => i.parameter)).toEqual(['input', 'watched']);
  });

  it('rejects a missing probe with the cell named', () => {
    const spec: RuleSpec = { kind: 'direction', input: { cell: { sheet: 'Sheet1', address: 'A1' } }, watched: { sheet: 'Sheet1', address: 'C1' } };
    const issues = issuesOf(validateBinding(spec, index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['probe_range_missing']);
    expect(issues[0]?.subject).toBe('Sheet1!A1');
  });
});

describe('validateBinding part 1: lists of cells', () => {
  const bounds = (inputs: [InputListEntry, ...InputListEntry[]], watchedAddress = 'C1'): RuleSpec => ({
    kind: 'bounds',
    watched: { sheet: 'Sheet1', address: watchedAddress },
    lower: 0,
    upper: 10,
    inputs,
  });

  it('expands a range row by row', () => {
    const result = validateBinding(bounds([entry('Sheet1', 'A1:B1')]), index);
    expect(result.ok).toBe(true);
    if (!result.ok || result.binding.kind !== 'bounds') return;
    expect(result.binding.inputs.map((i) => [i.cell.address, i.load])).toEqual([['A1', 5], ['B1', 1]]);
  });

  it('gives a range of three bad cells three issues in expansion order', () => {
    // The watched cell is G3, not the default C1: this fixture predates part 2, and C1 as both
    // the watched cell and an input broke Requirement 4, criterion 11 (cell used twice).
    const issues = issuesOf(validateBinding(bounds([entry('Sheet1', 'C1:C3')], 'G3'), index));
    expect(issues.map((i) => i.subject)).toEqual(['Sheet1!C1', 'Sheet1!C2', 'Sheet1!C3']);
    expect(issues.every((i) => i.reasons.length === 1 && i.reasons[0] === 'formula_cell')).toBe(true);
  });

  it('keeps two entries on different sheets with the same address as two cells', () => {
    const result = validateBinding(bounds([entry('Sheet1', 'A1'), entry('Other', 'A1')]), index);
    expect(result.ok).toBe(true);
    if (!result.ok || result.binding.kind !== 'bounds') return;
    expect(result.binding.inputs.map((i) => [i.cell.sheet, i.cell.address, i.load])).toEqual([
      ['Sheet1', 'A1', 5],
      ['Other', 'A1', 100],
    ]);
  });

  it('gives each malformed entry its own issue', () => {
    const issues = issuesOf(validateBinding(bounds([entry('Sheet1', 'B1:A1'), entry('Nope', 'A1'), entry('Sheet1', 'A1')]), index));
    expect(issues.map((i) => [i.subject, [...i.reasons]])).toEqual([
      ['Sheet1!B1:A1', ['invalid_address']],
      ['Nope!A1', ['unknown_sheet']],
    ]);
  });

  it('gives one too-many-cells issue with the total when entries fit alone but not together', () => {
    const issues = issuesOf(validateBinding(bounds([entry('Sheet1', 'A1:A600'), entry('Other', 'A1:A401')]), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['too_many_cells']);
    expect(issues[0]?.detail).toBe('1001');
  });

  it('accepts exactly 1,000 cells in total', () => {
    const spec = bounds([entry('Sheet1', 'A1:A500'), entry('Other', 'A1:A500')]);
    const issues = issuesOf(validateBinding(spec, index));
    // The cells are empty, so each is rejected one by one, and none is rejected for the count.
    expect(issues.some((i) => i.reasons.includes('too_many_cells'))).toBe(false);
    // Sheet1 holds 3 numbers in A1:A3 and Other holds 2 in A1:A2, so 995 cells are empty.
    expect(issues).toHaveLength(995);
  });

  it('rejects a Totals list that is too big and builds no per-cell issue', () => {
    const spec: RuleSpec = {
      kind: 'totals',
      total: { sheet: 'Sheet1', address: 'C1' },
      rows: [{ sheet: 'Sheet1', range: 'A1:A1001' }],
      // The input is B1, not A1: A1 is inside the Row_Cell range, which broke Requirement 4,
      // criterion 11, now found without expanding the range (PR #45 review round 1, blocking 6).
      inputs: [entry('Sheet1', 'B1')],
    };
    const issues = issuesOf(validateBinding(spec, index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.parameter).toBe('rows');
    expect(issues[0]?.reasons).toEqual(['too_many_cells']);
  });

  it('does not check the kind of Row_Cells and resolves a Totals rule', () => {
    const spec: RuleSpec = {
      kind: 'totals',
      total: { sheet: 'Sheet1', address: 'C3' },
      rows: [{ sheet: 'Sheet1', range: 'C1:C2' }, { sheet: 'Other', range: 'Z9' }],
      inputs: [entry('Sheet1', 'A1:A2')],
    };
    const result = validateBinding(spec, index);
    expect(result.ok).toBe(true);
    if (!result.ok || result.binding.kind !== 'totals') return;
    expect(result.binding.rows.map((c) => `${c.sheet}!${c.address}`)).toEqual(['Sheet1!C1', 'Sheet1!C2', 'Other!Z9']);
  });

  it('rejects a missing probe on an entry, naming each cell', () => {
    const issues = issuesOf(validateBinding(bounds([entry('Sheet1', 'A1:A2', false)]), index));
    expect(issues.map((i) => [i.subject, [...i.reasons]])).toEqual([
      ['Sheet1!A1', ['probe_range_missing']],
      ['Sheet1!A2', ['probe_range_missing']],
    ]);
  });

  it('lists a cell that fails two checks once with both reasons', () => {
    const issues = issuesOf(validateBinding(bounds([entry('Sheet1', 'Z50', false)]), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['empty_cell', 'probe_range_missing']);
  });
});

describe('validateBinding part 1: Sort_Block', () => {
  const resort = (sheet: string, range: string, watched = 'C1'): RuleSpec => ({
    kind: 'unchanged',
    pattern: 'resort',
    watched: { sheet: 'Sheet1', address: watched },
    sortBlock: { sheet, range },
  });

  it('accepts number, text and boolean constants and reads the loads in order', () => {
    const result = validateBinding(resort('Sheet1', 'E1:E3'), index);
    expect(result.ok).toBe(true);
    if (!result.ok || result.binding.kind !== 'resort') return;
    const { block } = result.binding;
    expect([block.topLeft, block.bottomRight, block.rows, block.cols]).toEqual(['E1', 'E3', 3, 1]);
    expect(block.loads).toEqual([
      { type: 'text', value: 'x' },
      { type: 'number', value: 3 },
      { type: 'boolean', value: true },
    ]);
    expect(isPlainData(result.binding)).toBe(true);
  });

  it('rejects a block of one row', () => {
    expect(reasonsOf(validateBinding(resort('Sheet1', 'E1:F1'), index))).toEqual([['too_few_rows'], ['not_a_usable_constant']]);
    expect(reasonsOf(validateBinding(resort('Sheet1', 'E1'), index))).toEqual([['too_few_rows']]);
  });

  it('rejects formula, empty and error cells with their reasons', () => {
    // The watched cell is G3, not the default C1: C1 is inside the block, and the block's cells are
    // the Resort pattern's Input_Cells, so C1 broke Requirement 4, criterion 11 (PR #45 review
    // round 1, blocking 1).
    const issues = issuesOf(validateBinding(resort('Sheet1', 'C1:F2', 'G3'), index));
    expect(issues.map((i) => [i.subject, [...i.reasons]])).toEqual([
      ['Sheet1!C1', ['formula_cell']],
      ['Sheet1!D1', ['empty_cell']],
      ['Sheet1!F1', ['not_a_usable_constant']],
      ['Sheet1!C2', ['formula_cell']],
      ['Sheet1!D2', ['empty_cell']],
      ['Sheet1!F2', ['empty_cell']],
    ]);
  });

  it('rejects an unknown sheet and a block over 1,000 cells', () => {
    expect(reasonsOf(validateBinding(resort('Nope', 'A1:A5'), index))).toEqual([['unknown_sheet']]);
    const issues = issuesOf(validateBinding(resort('Sheet1', 'A1:A1001'), index));
    expect(issues[0]?.reasons).toEqual(['too_many_cells']);
    expect(issues[0]?.detail).toBe('1001');
  });
});

describe('validateBinding part 1: Offsetting_Pair_Pattern and loadDerived', () => {
  const offsetting = (refundCell: string, rebookingCell: string, withAmount = true, watchedAddress = 'C1'): RuleSpec => ({
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: { sheet: 'Sheet1', address: watchedAddress },
    base: { cell: { sheet: 'Sheet1', address: 'A1' }, probe },
    refund: { sheet: 'Sheet1', address: refundCell },
    rebooking: { sheet: 'Sheet1', address: rebookingCell },
    ...(withAmount ? { refundAmount: { min: 1, max: 5, resolution: 1 } } : {}),
  });

  it('leaves loadDerived out when there is no derived amount, and passes isPlainData', () => {
    const result = validateBinding(offsetting('A2', 'A3'), index);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect('loadDerived' in result.binding).toBe(false);
    expect(isPlainData(result.binding)).toBe(true);
  });

  it('sets loadDerived when the rebooking is above 0 and the refund is its negation', () => {
    const withPair = buildCellIndex(modelOf([{ name: 'Sheet1', cells: [num('A1', 1), num('A2', -7), num('A3', 7), formula('C1', '1')] }]));
    const result = validateBinding(offsetting('A2', 'A3'), withPair);
    expect(result.ok).toBe(true);
    if (!result.ok || result.binding.kind !== 'offsetting') return;
    expect(result.binding.loadDerived).toBe(7);
    expect(result.binding.refundLoad).toBe(-7);
    expect(result.binding.rebookingLoad).toBe(7);
    expect(isPlainData(result.binding)).toBe(true);
  });

  it('has no loadDerived when both loads are 0', () => {
    const zeros = buildCellIndex(modelOf([{ name: 'Sheet1', cells: [num('A1', 1), num('A2', 0), num('A3', 0), formula('C1', '1')] }]));
    const result = validateBinding(offsetting('A2', 'A3'), zeros);
    expect(result.ok && 'loadDerived' in result.binding).toBe(false);
  });

  it('rejects bad refund and rebooking cells in parameter order', () => {
    // The watched cell is G3, not the default C1: this fixture predates part 2, and C1 as both
    // the watched cell and the rebooking cell broke Requirement 4, criterion 11 (cell used twice).
    const issues = issuesOf(validateBinding(offsetting('B2', 'C1', true, 'G3'), index));
    expect(issues.map((i) => [i.parameter, [...i.reasons], i.detail])).toEqual([
      ['refund', ['not_a_number'], 'text'],
      ['rebooking', ['formula_cell'], undefined],
    ]);
  });

  it('rejects a missing refund amount probe with the refund cell named', () => {
    const issues = issuesOf(validateBinding(offsetting('A2', 'A3', false), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.parameter).toBe('refundAmount');
    expect(issues[0]?.subject).toBe('Sheet1!A2');
    expect(issues[0]?.reasons).toEqual(['probe_range_missing']);
  });
});

describe('validateBinding part 2: numbers and cross checks', () => {
  const cellA1 = { sheet: 'Sheet1', address: 'A1' };
  const watchedC1 = { sheet: 'Sheet1', address: 'C1' };
  const withProbe = (p: { min: number; max: number; resolution: number }): RuleSpec => ({
    kind: 'direction',
    input: { cell: cellA1, probe: p },
    watched: watchedC1,
  });
  const bounds = (lower: number, upper: number, inputs: [InputListEntry, ...InputListEntry[]] = [entry('Sheet1', 'A1')]): RuleSpec => ({
    kind: 'bounds',
    watched: watchedC1,
    lower,
    upper,
    inputs,
  });
  const offsetting = (refundAmount: { min: number; max: number; resolution: number } | undefined, refund = 'A2', rebooking = 'A3'): RuleSpec => ({
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: watchedC1,
    base: { cell: cellA1, probe },
    refund: { sheet: 'Sheet1', address: refund },
    rebooking: { sheet: 'Sheet1', address: rebooking },
    ...(refundAmount === undefined ? {} : { refundAmount }),
  });
  const totals = (rows: Array<{ sheet: string; range: string }>, inputs: [InputListEntry, ...InputListEntry[]], total = 'C3'): RuleSpec => ({
    kind: 'totals',
    total: { sheet: 'Sheet1', address: total },
    rows: rows as [{ sheet: string; range: string }, ...Array<{ sheet: string; range: string }>],
    inputs,
  });

  it('rejects a probe with min above max, naming the cell', () => {
    const issues = issuesOf(validateBinding(withProbe({ min: 5, max: 1, resolution: 1 }), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['min_above_max']);
    expect(issues[0]?.subject).toBe('Sheet1!A1');
    expect(issues[0]?.parameter).toBe('input');
  });

  it('accepts min equal to max', () => {
    expect(validateBinding(withProbe({ min: 3, max: 3, resolution: 1 }), index).ok).toBe(true);
  });

  it('rejects a resolution of 0 and a negative resolution', () => {
    for (const resolution of [0, -1]) {
      expect(reasonsOf(validateBinding(withProbe({ min: 0, max: 5, resolution }), index))).toEqual([['resolution_not_positive']]);
    }
  });

  it('rejects NaN, Infinity and -Infinity in any probe number', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      for (const field of ['min', 'max', 'resolution'] as const) {
        const result = validateBinding(withProbe({ min: 0, max: 5, resolution: 1, [field]: bad }), index);
        expect(issuesOf(result)[0]?.reasons).toContain('non_finite_number');
      }
    }
  });

  it('rejects a non-finite lower or upper value on its own parameter', () => {
    const lower = issuesOf(validateBinding(bounds(Number.NaN, 5), index));
    expect(lower.map((i) => [i.parameter, [...i.reasons]])).toEqual([['lower', ['non_finite_number']]]);
    const upper = issuesOf(validateBinding(bounds(0, Number.POSITIVE_INFINITY), index));
    expect(upper.map((i) => [i.parameter, [...i.reasons]])).toEqual([['upper', ['non_finite_number']]]);
  });

  it('rejects lower above upper and accepts lower equal to upper', () => {
    expect(issuesOf(validateBinding(bounds(5, 1), index))[0]?.reasons).toEqual(['lower_above_upper']);
    expect(validateBinding(bounds(4, 4), index).ok).toBe(true);
  });

  it('accepts a refund-amount min of 0 and rejects -1 with the refund cell named', () => {
    expect(validateBinding(offsetting({ min: 0, max: 5, resolution: 1 }), index).ok).toBe(true);
    const issues = issuesOf(validateBinding(offsetting({ min: -1, max: 5, resolution: 1 }), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.parameter).toBe('refundAmount');
    expect(issues[0]?.subject).toBe('Sheet1!A2');
    expect(issues[0]?.reasons).toEqual(['negative_refund_amount']);
  });

  it('lists several faults of one probe on one cell, in reason order', () => {
    const issues = issuesOf(validateBinding(withProbe({ min: 5, max: 1, resolution: -1 }), index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['min_above_max', 'resolution_not_positive']);
    const refund = issuesOf(validateBinding(offsetting({ min: -3, max: -5, resolution: 0 }), index));
    expect(refund).toHaveLength(1);
    expect(refund[0]?.reasons).toEqual(['min_above_max', 'resolution_not_positive', 'negative_refund_amount']);
  });

  it('joins a probe fault to the cell issue of part 1', () => {
    const spec: RuleSpec = { kind: 'direction', input: { cell: { sheet: 'Sheet1', address: 'Z50' }, probe: { min: 5, max: 1, resolution: 1 } }, watched: watchedC1 };
    const issues = issuesOf(validateBinding(spec, index));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.reasons).toEqual(['empty_cell', 'min_above_max']);
  });

  it('names each cell of a range for a probe fault, in expansion order', () => {
    const bad = { target: { sheet: 'Sheet1', range: 'A1:A2' }, probe: { min: 2, max: 1, resolution: 1 } };
    const issues = issuesOf(validateBinding(bounds(0, 10, [bad]), index));
    expect(issues.map((i) => [i.subject, [...i.reasons]])).toEqual([
      ['Sheet1!A1', ['min_above_max']],
      ['Sheet1!A2', ['min_above_max']],
    ]);
  });

  it('rejects every kind without its Probe_Range, naming the cell', () => {
    const direction: RuleSpec = { kind: 'direction', input: { cell: cellA1 }, watched: watchedC1 };
    expect(issuesOf(validateBinding(direction, index))[0]?.subject).toBe('Sheet1!A1');
    expect(issuesOf(validateBinding(offsetting(undefined), index))[0]?.subject).toBe('Sheet1!A2');
    expect(issuesOf(validateBinding(bounds(0, 1, [entry('Sheet1', 'A1', false)]), index))[0]?.subject).toBe('Sheet1!A1');
    expect(issuesOf(validateBinding(totals([{ sheet: 'Sheet1', range: 'C1' }], [entry('Sheet1', 'A1', false)]), index))[0]?.subject).toBe('Sheet1!A1');
    const base: RuleSpec = { ...offsetting({ min: 0, max: 1, resolution: 1 }), base: { cell: cellA1 } } as RuleSpec;
    const baseIssues = issuesOf(validateBinding(base, index));
    expect(baseIssues[0]?.parameter).toBe('base');
    expect(baseIssues[0]?.reasons).toEqual(['probe_range_missing']);
  });

  // Each list entry is its own item since PR #45 review round 1 (blocking 4), so every later
  // appearance of A2 is listed with the reason (Requirement 4, criteria 10 and 16). This case
  // expected one issue when every appearance merged into one (PR #45 review round 2, blocking 2).
  it('rejects each later appearance of a duplicate Input_Cell, across entries', () => {
    const issues = issuesOf(validateBinding(bounds(0, 10, [entry('Sheet1', 'A1:A2'), entry('Sheet1', 'A2'), entry('sheet1', '$A$2')]), index));
    expect(issues.map((i) => [i.subject, [...i.reasons]])).toEqual([
      ['Sheet1!A2', ['duplicate_cell']],
      ['Sheet1!A2', ['duplicate_cell']],
    ]);
  });

  it('keeps the same address on two sheets as two cells', () => {
    expect(validateBinding(bounds(0, 10, [entry('Sheet1', 'A1'), entry('Other', 'A1')]), index).ok).toBe(true);
  });

  it('rejects a duplicate Row_Cell', () => {
    const issues = issuesOf(validateBinding(totals([{ sheet: 'Sheet1', range: 'C1:C2' }, { sheet: 'Sheet1', range: 'C2' }], [entry('Sheet1', 'A1')]), index));
    expect(issues.map((i) => [i.parameter, i.subject, [...i.reasons]])).toEqual([['rows', 'Sheet1!C2', ['duplicate_cell']]]);
  });

  it('rejects a duplicate among the offsetting Input_Cells', () => {
    const issues = issuesOf(validateBinding(offsetting({ min: 0, max: 1, resolution: 1 }, 'A1', 'A3'), index));
    expect(issues.map((i) => [i.parameter, [...i.reasons]])).toEqual([['refund', ['duplicate_cell']]]);
  });

  it('rejects a watched cell that is also an Input_Cell', () => {
    const spec: RuleSpec = { kind: 'direction', input: { cell: cellA1, probe }, watched: cellA1 };
    const issues = issuesOf(validateBinding(spec, index));
    expect(issues.map((i) => [i.parameter, i.subject, [...i.reasons]])).toEqual([['watched', 'Sheet1!A1', ['cell_used_twice']]]);
  });

  it('rejects a Total_Cell or Row_Cell that is also an Input_Cell, and a Total_Cell that is also a Row_Cell', () => {
    const inputTotal = issuesOf(validateBinding(totals([{ sheet: 'Sheet1', range: 'C1' }], [entry('Sheet1', 'A1')], 'A1'), index));
    expect(inputTotal.map((i) => [i.parameter, [...i.reasons]])).toEqual([['total', ['cell_used_twice']]]);
    const inputRow = issuesOf(validateBinding(totals([{ sheet: 'Sheet1', range: 'A1' }], [entry('Sheet1', 'A1')]), index));
    expect(inputRow.map((i) => [i.parameter, [...i.reasons]])).toEqual([['rows', ['cell_used_twice']]]);
    const totalRow = issuesOf(validateBinding(totals([{ sheet: 'Sheet1', range: 'C1:C3' }], [entry('Sheet1', 'A1')]), index));
    expect(totalRow.map((i) => [i.parameter, i.subject, [...i.reasons]])).toEqual([['total', 'Sheet1!C3', ['cell_used_twice']]]);
  });

  it('rejects an offsetting watched cell that is also one of its inputs', () => {
    const spec: RuleSpec = { ...offsetting({ min: 0, max: 1, resolution: 1 }), watched: { sheet: 'Sheet1', address: 'A3' } } as RuleSpec;
    const issues = issuesOf(validateBinding(spec, index));
    expect(issues.map((i) => [i.parameter, [...i.reasons]])).toEqual([['watched', ['cell_used_twice']]]);
  });

  it('checks the whole binding: part 1 and part 2 issues together, in parameter order', () => {
    const spec: RuleSpec = {
      kind: 'bounds',
      watched: { sheet: 'Nope', address: 'A1' },
      lower: 9,
      upper: 1,
      inputs: [{ target: { sheet: 'Sheet1', range: 'C1' }, probe: { min: 3, max: 1, resolution: 0 } }],
    };
    const issues = issuesOf(validateBinding(spec, index));
    expect(issues.map((i) => [i.parameter, [...i.reasons]])).toEqual([
      ['watched', ['unknown_sheet']],
      ['lower', ['lower_above_upper']],
      ['inputs', ['formula_cell', 'min_above_max', 'resolution_not_positive']],
    ]);
  });

  // Learning loop: three part 1 tests used the formula cell C1 as both the watched cell and the
  // rejected input. Requirement 4, criterion 11 makes that a second fault, so this test pins it.
  it('reports a watched cell that is also a rejected input as two separate items', () => {
    const issues = issuesOf(validateBinding(direction({ sheet: 'Sheet1', address: 'C1' }), index));
    expect(issues.map((i) => [i.parameter, [...i.reasons]])).toEqual([
      ['input', ['formula_cell']],
      ['watched', ['cell_used_twice']],
    ]);
  });

  it('resolves a fully valid rule of each kind', () => {
    const specs: RuleSpec[] = [
      withProbe({ min: 0, max: 5, resolution: 1 }),
      offsetting({ min: 0, max: 5, resolution: 1 }),
      bounds(0, 10, [entry('Sheet1', 'A1:A2'), entry('Other', 'A1')]),
      totals([{ sheet: 'Sheet1', range: 'C1:C2' }], [entry('Sheet1', 'A1:A2')]),
      { kind: 'unchanged', pattern: 'resort', watched: watchedC1, sortBlock: { sheet: 'Sheet1', range: 'E1:E3' } },
    ];
    for (const spec of specs) {
      const result = validateBinding(spec, index);
      expect(result.ok).toBe(true);
      if (result.ok) expect(isPlainData(result.binding)).toBe(true);
    }
  });
});
