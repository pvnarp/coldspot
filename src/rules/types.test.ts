import { describe, expect, it } from 'vitest';
import { isPlainData } from '../model/isPlainData';
import {
  EQUALITY_TOLERANCE,
  NOT_NARROWED_TEXT,
  PROBE_BUDGET,
  defaultCheckConfig,
  type Rule,
  type RuleResult,
  type RuleSpec,
} from './types';

const cell = { sheet: 'Sheet1', address: 'E12' };

const specs: RuleSpec[] = [
  {
    kind: 'unchanged',
    pattern: 'resort',
    watched: { sheet: 'Sheet1', address: 'E12' },
    sortBlock: { sheet: 'Sheet1', range: 'A2:C20' },
  },
  {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: { sheet: 'Sheet1', address: 'E12' },
    base: {
      cell: { sheet: 'Sheet1', address: 'B2' },
      probe: { min: 0, max: 200000, resolution: 1 },
    },
    refund: { sheet: 'Sheet1', address: 'C2' },
    rebooking: { sheet: 'Sheet1', address: 'D2' },
    refundAmount: { min: 0, max: 100, resolution: 1 },
  },
  {
    kind: 'direction',
    input: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 0, max: 10, resolution: 0.5 } },
    watched: { sheet: 'Sheet1', address: 'E12' },
  },
  {
    kind: 'bounds',
    watched: { sheet: 'Sheet1', address: 'E12' },
    lower: 0,
    upper: 100,
    inputs: [{ target: { sheet: 'Sheet1', range: 'B2:B3' }, probe: { min: 0, max: 1, resolution: 0.1 } }],
  },
  {
    kind: 'totals',
    total: { sheet: 'Sheet1', address: 'E12' },
    rows: [{ sheet: 'Sheet1', range: 'E2:E11' }],
    inputs: [{ target: { sheet: 'Sheet1', range: 'B2' } }],
  },
];

const results: RuleResult[] = [
  { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 2001 },
  {
    ruleId: 2,
    revision: 3,
    status: 'broken',
    scenariosTried: 17,
    broken: {
      cell,
      inputs: [{ cell: { sheet: 'Sheet1', address: 'B2' }, value: 100001 }],
      pair: { from: 100000, raised: 100001 },
      expected: { kind: 'notBelow', value: 9000 },
      actual: { kind: 'number', value: 0.12 },
      note: 'pairNotNarrowed',
    },
  },
  {
    ruleId: 3,
    revision: 0,
    status: 'cantTest',
    scenariosTried: 1,
    cantTest: { cells: [{ cell, reasons: [{ type: 'unparsable' }] }] },
  },
  {
    ruleId: 4,
    revision: 0,
    status: 'notRun',
    scenariosTried: 0,
    notRun: {
      issues: [{ parameter: 'watched', subject: 'Sheet1!E12', reasons: ['formula_cell', 'empty_cell'] }],
      rejection: { code: 'no_workbook' },
      internal: true,
    },
  },
];

describe('rule types and constants', () => {
  it('has the three note sentences of the glossary, exactly', () => {
    expect(NOT_NARROWED_TEXT.noNarrowing).toBe('No narrowing was performed.');
    expect(NOT_NARROWED_TEXT.capRanOut).toBe(
      'Narrowing stopped before it finished. The limit on narrowing scenarios was used up.',
    );
    expect(NOT_NARROWED_TEXT.pairNotNarrowed).toBe('The pair was not narrowed to neighbouring values.');
    expect(Object.keys(NOT_NARROWED_TEXT)).toHaveLength(3);
  });

  it('has the fixed budget, cap and tolerance', () => {
    expect(PROBE_BUDGET).toBe(2000);
    expect(EQUALITY_TOLERANCE).toBe(0.000001);
    expect(defaultCheckConfig.probeBudget).toBe(2000);
    expect(defaultCheckConfig.narrowingCap).toBe(2000);
    expect(Object.keys(defaultCheckConfig).sort()).toEqual(['narrowingCap', 'probeBudget']);
  });

  it('keeps sample specs, rules and results plain data', () => {
    for (const spec of specs) expect(isPlainData(spec)).toBe(true);
    const rule: Rule = { id: 1, revision: 0, spec: specs[2] as RuleSpec };
    expect(isPlainData(rule)).toBe(true);
    for (const result of results) expect(isPlainData(result)).toBe(true);
  });

  it('rejects empty input lists and an expected status at compile time', () => {
    const watched = { sheet: 'S', address: 'A1' };
    // @ts-expect-error a Bounds spec needs at least one input list entry
    const emptyBounds: RuleSpec = { kind: 'bounds', watched, lower: 0, upper: 1, inputs: [] };
    // @ts-expect-error a Totals spec needs at least one row range
    const noRows: RuleSpec = { kind: 'totals', total: watched, rows: [], inputs: [{ target: { sheet: 'S', range: 'B1' } }] };
    // @ts-expect-error a Totals spec needs at least one input list entry
    const noInputs: RuleSpec = { kind: 'totals', total: watched, rows: [{ sheet: 'S', range: 'A1' }], inputs: [] };
    // @ts-expect-error a Rule has no expectedStatus field
    const withStatus: Rule = { id: 1, revision: 0, spec: specs[2] as RuleSpec, expectedStatus: 'holds' };
    expect([emptyBounds, noRows, noInputs, withStatus]).toHaveLength(4);

    type HasExpectedStatus = 'expectedStatus' extends keyof Rule ? true : false;
    const hasIt: HasExpectedStatus = false;
    expect(hasIt).toBe(false);
  });
});
