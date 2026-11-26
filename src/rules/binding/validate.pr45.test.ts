import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { buildCellIndex } from '../cellIndex';
import type { InputListEntry, RuleSpec } from '../types';
import { validateBinding } from './validate';
import type { BindingIssue, BindingResult } from './validate';

// PR #45 review round 1. Each case is worked by hand from Requirement 4 and the glossary.

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const model: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  names: [],
  externalLinks: [],
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('A1', 5),
        num('A2', 6),
        num('A3', 7),
        num('B1', 1),
        { address: 'B2', kind: 'constant', value: { type: 'text', value: 'hi' } },
        { address: 'C1', kind: 'formula', formula: 'A1*2' },
        { address: 'E1', kind: 'constant', value: { type: 'text', value: 'x' } },
        num('E2', 3),
        { address: 'E3', kind: 'constant', value: { type: 'boolean', value: true } },
        num('G3', 0),
      ],
    },
    { name: 'Other', visibility: 'visible', cells: [num('A1', 100), num('A2', 200)] },
  ],
};
const index = buildCellIndex(model);
const probe = { min: 0, max: 10, resolution: 1 };
const cell = (address: string, sheet = 'Sheet1') => ({ sheet, address });
const entry = (range: string, sheet = 'Sheet1', withProbe = true): InputListEntry =>
  withProbe ? { target: { sheet, range }, probe } : { target: { sheet, range } };

type Shown = [string, string, string[]] | [string, string, string[], string];
function shown(result: BindingResult): Shown[] {
  expect(result.ok).toBe(false);
  if (result.ok) return [];
  return result.issues.map((i: BindingIssue): Shown =>
    i.detail === undefined ? [i.parameter, i.subject, [...i.reasons]] : [i.parameter, i.subject, [...i.reasons], i.detail],
  );
}
const direction = (input: string, watched = 'G3', withProbe = true): RuleSpec => ({
  kind: 'direction',
  input: withProbe ? { cell: cell(input), probe } : { cell: cell(input) },
  watched: cell(watched),
});
const bounds = (inputs: [InputListEntry, ...InputListEntry[]], watched = 'G3'): RuleSpec => ({
  kind: 'bounds',
  watched: cell(watched),
  lower: 0,
  upper: 10,
  inputs,
});

describe('PR #45 review round 1, blocking 1: a Resort Watched_Cell inside its Sort_Block is a cell used twice', () => {
  it('rejects watching E2 while sorting E1:E3, whose cells are the Input_Cells (glossary, Rule_Cell_Order)', () => {
    const spec: RuleSpec = { kind: 'unchanged', pattern: 'resort', watched: cell('E2'), sortBlock: { sheet: 'Sheet1', range: 'E1:E3' } };
    expect(shown(validateBinding(spec, index))).toEqual([['watched', 'Sheet1!E2', ['cell_used_twice']]]);
  });
});

describe('PR #45 review round 1, blocking 2: a single-cell parameter must be written as exactly one cell', () => {
  it('rejects A1:A1 as an Input_Cell and as a Watched_Cell (Requirement 4, criteria 2 and 4)', () => {
    expect(shown(validateBinding(direction('A1:A1'), index))).toEqual([['input', 'Sheet1!A1:A1', ['invalid_address']]]);
    expect(shown(validateBinding(direction('A1', 'G3:G3'), index))).toEqual([['watched', 'Sheet1!G3:G3', ['invalid_address']]]);
  });
});

describe('PR #45 review round 1, blocking 3: a missing probe is reported beside the other reasons', () => {
  it('on a single Input_Cell that is also a formula cell', () => {
    expect(shown(validateBinding(direction('C1', 'G3', false), index))).toEqual([
      ['input', 'Sheet1!C1', ['formula_cell', 'probe_range_missing']],
    ]);
  });

  it('on an Offsetting Base_Cell that is also a formula cell', () => {
    const spec: RuleSpec = {
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: cell('G3'),
      base: { cell: cell('C1') },
      refund: cell('A2'),
      rebooking: cell('A3'),
      refundAmount: { min: 1, max: 5, resolution: 1 },
    };
    expect(shown(validateBinding(spec, index))).toEqual([['base', 'Sheet1!C1', ['formula_cell', 'probe_range_missing']]]);
  });

  it('on list entries that are malformed, on an unknown sheet, or over the cell limit', () => {
    expect(shown(validateBinding(bounds([entry('A1', 'Nope', false), entry('B1:A1', 'Sheet1', false)]), index))).toEqual([
      ['inputs', 'Nope!A1', ['unknown_sheet', 'probe_range_missing']],
      ['inputs', 'Sheet1!B1:A1', ['invalid_address', 'probe_range_missing']],
    ]);
    expect(shown(validateBinding(bounds([entry('A1:A1001', 'Sheet1', false)]), index))).toEqual([
      ['inputs', 'Sheet1!A1:A1001', ['too_many_cells', 'probe_range_missing'], '1001'],
    ]);
  });
});

describe('PR #45 review round 1, blocking 4: each list entry and expanded cell is its own item', () => {
  it('lists both occurrences of a bad cell named twice, the second with duplicate cell', () => {
    expect(shown(validateBinding(bounds([entry('C1'), entry('C1')]), index))).toEqual([
      ['inputs', 'Sheet1!C1', ['formula_cell']],
      ['inputs', 'Sheet1!C1', ['formula_cell', 'duplicate_cell']],
    ]);
  });

  it('gives two malformed entries two issues', () => {
    expect(shown(validateBinding(bounds([entry('A01'), entry('A01')]), index))).toEqual([
      ['inputs', 'Sheet1!A01', ['invalid_address']],
      ['inputs', 'Sheet1!A01', ['invalid_address']],
    ]);
  });

  it('keeps the order of the entries', () => {
    const inverted: InputListEntry = { target: { sheet: 'Sheet1', range: 'A1' }, probe: { min: 5, max: 1, resolution: 1 } };
    expect(shown(validateBinding(bounds([inverted, entry('B2'), entry('A1', 'Sheet1', false)]), index))).toEqual([
      ['inputs', 'Sheet1!A1', ['min_above_max']],
      ['inputs', 'Sheet1!B2', ['not_a_number'], 'text'],
      ['inputs', 'Sheet1!A1', ['duplicate_cell', 'probe_range_missing']],
    ]);
  });
});

describe('PR #45 review round 1, blocking 5: a cell that is the total, a row and an input is reported on each part', () => {
  it('rejects the total and the row, each with cell used twice', () => {
    const spec: RuleSpec = { kind: 'totals', total: cell('A1'), rows: [{ sheet: 'Sheet1', range: 'A1' }], inputs: [entry('A1')] };
    expect(shown(validateBinding(spec, index))).toEqual([
      ['total', 'Sheet1!A1', ['cell_used_twice']],
      ['rows', 'Sheet1!A1', ['cell_used_twice']],
    ]);
  });
});

describe('PR #45 review round 1, blocking 6: what the written rectangles decide is checked without expanding', () => {
  it('counts an entry on an unknown sheet toward the cell limit', () => {
    expect(shown(validateBinding(bounds([entry('A1:A600', 'Missing'), entry('A1:A401', 'Other')]), index))).toEqual([
      ['inputs', 'Missing!A1:A600', ['unknown_sheet']],
      ['inputs', 'the list', ['too_many_cells'], '1001'],
    ]);
  });

  it('gives a one-row Sort_Block on an unknown sheet both reasons', () => {
    const spec: RuleSpec = { kind: 'unchanged', pattern: 'resort', watched: cell('G3'), sortBlock: { sheet: 'Missing', range: 'A1:B1' } };
    expect(shown(validateBinding(spec, index))).toEqual([['sortBlock', 'Missing!A1:B1', ['unknown_sheet', 'too_few_rows']]]);
  });

  // Round 2 (blocking 3) names the shared cell A1 rather than the whole range.
  it('finds an Input_Cell inside a Row_Cell range that is over the limit', () => {
    const spec: RuleSpec = { kind: 'totals', total: cell('G3'), rows: [{ sheet: 'Sheet1', range: 'A1:A1001' }], inputs: [entry('A1')] };
    expect(shown(validateBinding(spec, index))).toEqual([
      ['rows', 'Sheet1!A1:A1001', ['too_many_cells'], '1001'],
      ['rows', 'Sheet1!A1', ['cell_used_twice']],
    ]);
  });
});

describe('PR #45 review round 1, blocking 7: a NaN resolution is not above zero', () => {
  it('gives both resolution not positive and non-finite number', () => {
    const spec: RuleSpec = { kind: 'direction', input: { cell: cell('A1'), probe: { min: 0, max: 1, resolution: Number.NaN } }, watched: cell('G3') };
    expect(shown(validateBinding(spec, index))).toEqual([['input', 'Sheet1!A1', ['resolution_not_positive', 'non_finite_number']]]);
  });
});

describe('PR #45 review round 1, should fix 3: success cases assert success and the exact binding', () => {
  it('resolves an offsetting rule with both loads 0 and no loadDerived key', () => {
    const zeros = buildCellIndex({
      ...model,
      sheets: [{ name: 'Sheet1', visibility: 'visible', cells: [num('A1', 1), num('A2', 0), num('A3', 0), num('G3', 0)] }],
    });
    const spec: RuleSpec = {
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: cell('G3'),
      base: { cell: cell('A1'), probe },
      refund: cell('A2'),
      rebooking: cell('A3'),
      refundAmount: { min: 1, max: 5, resolution: 1 },
    };
    const result = validateBinding(spec, zeros);
    expect(result).toEqual({
      ok: true,
      binding: {
        kind: 'offsetting',
        watched: cell('G3'),
        base: { cell: cell('A1'), load: 1, probe },
        refund: cell('A2'),
        rebooking: cell('A3'),
        refundLoad: 0,
        rebookingLoad: 0,
        refundAmount: { min: 1, max: 5, resolution: 1 },
      },
    });
    expect(result.ok && 'loadDerived' in result.binding).toBe(false);
  });

  it('resolves each kind to the exact binding', () => {
    expect(validateBinding(direction('a1', 'g3'), index)).toEqual({
      ok: true,
      binding: { kind: 'direction', input: { cell: cell('A1'), load: 5, probe }, watched: cell('G3') },
    });
    expect(validateBinding(bounds([entry('A1:A2'), entry('A1', 'other')]), index)).toEqual({
      ok: true,
      binding: {
        kind: 'bounds',
        watched: cell('G3'),
        lower: 0,
        upper: 10,
        inputs: [
          { cell: cell('A1'), load: 5, probe },
          { cell: cell('A2'), load: 6, probe },
          { cell: cell('A1', 'Other'), load: 100, probe },
        ],
      },
    });
    const totals = validateBinding({ kind: 'totals', total: cell('G3'), rows: [{ sheet: 'Sheet1', range: 'C1' }], inputs: [entry('B1')] }, index);
    expect(totals).toEqual({
      ok: true,
      binding: { kind: 'totals', total: cell('G3'), rows: [cell('C1')], inputs: [{ cell: cell('B1'), load: 1, probe }] },
    });
    const resort = validateBinding({ kind: 'unchanged', pattern: 'resort', watched: cell('G3'), sortBlock: { sheet: 'Sheet1', range: 'E1:E3' } }, index);
    expect(resort).toEqual({
      ok: true,
      binding: {
        kind: 'resort',
        watched: cell('G3'),
        block: {
          sheet: 'Sheet1',
          topLeft: 'E1',
          bottomRight: 'E3',
          rows: 3,
          cols: 1,
          cells: [cell('E1'), cell('E2'), cell('E3')],
          loads: [
            { type: 'text', value: 'x' },
            { type: 'number', value: 3 },
            { type: 'boolean', value: true },
          ],
        },
      },
    });
    for (const result of [totals, resort]) expect(result.ok && isPlainData(result.binding)).toBe(true);
  });

  it('rejects a Totals input with no probe with the exact issue', () => {
    const spec: RuleSpec = { kind: 'totals', total: cell('G3'), rows: [{ sheet: 'Sheet1', range: 'C1' }], inputs: [entry('B1', 'Sheet1', false)] };
    expect(shown(validateBinding(spec, index))).toEqual([['inputs', 'Sheet1!B1', ['probe_range_missing']]]);
  });
});

// PR #45 review round 2. Each case is worked by hand from Requirement 4.

describe('PR #45 review round 2, blocking 1: a one-cell Sort_Block is one item', () => {
  it('lists a one-cell block that holds a formula once, with both reasons', () => {
    const spec: RuleSpec = { kind: 'unchanged', pattern: 'resort', watched: cell('G3'), sortBlock: { sheet: 'Sheet1', range: 'C1' } };
    expect(shown(validateBinding(spec, index))).toEqual([['sortBlock', 'Sheet1!C1', ['formula_cell', 'too_few_rows']]]);
  });

  it.each([['$C$1', 'Sheet1'], ['C1', 'sheet1']])('lists a one-cell block written %s on %s once, by its Cell_Label', (range, sheet) => {
    const spec: RuleSpec = { kind: 'unchanged', pattern: 'resort', watched: cell('G3'), sortBlock: { sheet, range } };
    expect(shown(validateBinding(spec, index))).toEqual([['sortBlock', 'Sheet1!C1', ['formula_cell', 'too_few_rows']]]);
  });
});

describe('PR #45 review round 2, blocking 2: every later appearance of a cell is a duplicate', () => {
  it('gives the third appearance of a cell the duplicate reason beside its own', () => {
    const spec = bounds([entry('A1'), entry('A1'), entry('A1', 'Sheet1', false)]);
    expect(shown(validateBinding(spec, index))).toEqual([
      ['inputs', 'Sheet1!A1', ['duplicate_cell']],
      ['inputs', 'Sheet1!A1', ['duplicate_cell', 'probe_range_missing']],
    ]);
  });
});

describe('PR #45 review round 2, blocking 3: an overlap of ranges that are not expanded names the shared cells', () => {
  it('names the one shared cell of two Input_Cell ranges over the limit', () => {
    expect(shown(validateBinding(bounds([entry('A1:A1000'), entry('A1000:B1000')]), index))).toEqual([
      ['inputs', 'Sheet1!A1000', ['duplicate_cell']],
      ['inputs', 'the list', ['too_many_cells'], '1002'],
    ]);
  });

  it('names a range written twice as the range, with its other reasons', () => {
    const spec = bounds([entry('A1:A1000'), entry('A1:A1000', 'Sheet1', false)]);
    expect(shown(validateBinding(spec, index))).toEqual([
      ['inputs', 'Sheet1!A1:A1000', ['duplicate_cell', 'probe_range_missing']],
      ['inputs', 'the list', ['too_many_cells'], '2000'],
    ]);
  });

  it('names the Input_Cell inside a Row_Cell range over the limit, apart from the range', () => {
    const spec: RuleSpec = { kind: 'totals', total: cell('G3'), rows: [{ sheet: 'Sheet1', range: 'A1:A1001' }], inputs: [entry('A1')] };
    expect(shown(validateBinding(spec, index))).toEqual([
      ['rows', 'Sheet1!A1:A1001', ['too_many_cells'], '1001'],
      ['rows', 'Sheet1!A1', ['cell_used_twice']],
    ]);
  });

  it('names the shared cells on an unknown sheet by the sheet as written', () => {
    expect(shown(validateBinding(bounds([entry('A1:A2', 'Gone'), entry('A2:A3', 'Gone')]), index))).toEqual([
      ['inputs', 'Gone!A1:A2', ['unknown_sheet']],
      ['inputs', 'Gone!A2:A3', ['unknown_sheet']],
      ['inputs', 'Gone!A2', ['duplicate_cell']],
    ]);
  });
});

describe('PR #45 review round 2, should fix: overlap checks do not compare every pair of entries', () => {
  it('checks 20,000 distinct single-cell entries quickly', () => {
    const many = Array.from({ length: 20000 }, (_, i) => entry(`A${i + 1}`)) as [InputListEntry, ...InputListEntry[]];
    const started = performance.now();
    const result = validateBinding(bounds(many), index);
    const took = performance.now() - started;
    expect(result.ok).toBe(false);
    expect(took).toBeLessThan(1000);
  });
});
