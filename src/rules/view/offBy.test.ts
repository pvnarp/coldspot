import { describe, expect, it } from 'vitest';
import type { BrokenDetail, Rule, RuleResult, RuleSpec } from '../types';
import { offBy } from './offBy';

// Task 16.1 (Requirement 13, criteria 4, 17, 18 and 19; Requirement 11, criterion 4). One case for
// each kind of rule, each case with no Off_By, the planted pair (8,999.88 before it is written) and
// the hero difference of 10,052.888559 and 6,701.925706. Limit: pure values, no engine.

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'S', address });
const probe = { min: 0, max: 10, resolution: 1 };

const OFFSET: RuleSpec = {
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched: cell('M21'),
  base: { cell: cell('B19'), probe },
  refund: cell('B20'),
  rebooking: cell('B21'),
  refundAmount: probe,
  money: true,
};
const DIRECTION: RuleSpec = { kind: 'direction', input: { cell: cell('A1'), probe }, watched: cell('B1') };
const BOUNDS: RuleSpec = {
  kind: 'bounds',
  watched: cell('B1'),
  lower: 1,
  upper: 5,
  inputs: [{ target: { sheet: 'S', range: 'A1' }, probe }],
};
const TOTALS: RuleSpec = {
  kind: 'totals',
  total: cell('B9'),
  rows: [{ sheet: 'S', range: 'B1:B8' }],
  inputs: [{ target: { sheet: 'S', range: 'A1' }, probe }],
};

function ruleOf(spec: RuleSpec): Rule {
  return { id: 1, revision: 0, spec };
}
function resultOf(broken: BrokenDetail): RuleResult {
  return { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 10, broken };
}
const num = (value: number): { kind: 'number'; value: number } => ({ kind: 'number', value });

describe('offBy', () => {
  it('Unchanged_Rule: the absolute difference from the Reference (the hero figures)', () => {
    const result = resultOf({
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(6701.925706) },
      actual: num(10052.888559),
    });
    expect(offBy(ruleOf(OFFSET), result)).toBe(Math.abs(10052.888559 - 6701.925706));
    expect(offBy(ruleOf(OFFSET), result)).toBeCloseTo(3350.962853, 6);
  });

  it('Unchanged_Rule: also when the actual value is below the Reference', () => {
    const result = resultOf({
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(10) },
      actual: num(4),
    });
    expect(offBy(ruleOf(OFFSET), result)).toBe(6);
  });

  it('Breaking_Pair: the output at the from value minus the actual value (the planted pair)', () => {
    const result = resultOf({
      cell: cell('B1'),
      inputs: [{ cell: cell('A1'), value: 100_001 }],
      pair: { from: 100_000, raised: 100_001 },
      expected: { kind: 'notBelow', value: 9000 },
      actual: num(0.12),
    });
    expect(offBy(ruleOf(DIRECTION), result)).toBe(9000 - 0.12);
    expect(offBy(ruleOf(DIRECTION), result)).toBeCloseTo(8999.88, 10);
  });

  it('Bounds_Rule: the distance to the nearest bound that is broken, above and below', () => {
    const above = resultOf({
      cell: cell('B1'),
      inputs: [],
      expected: { kind: 'between', lower: 1, upper: 5 },
      actual: num(7.5),
    });
    const below = resultOf({
      cell: cell('B1'),
      inputs: [],
      expected: { kind: 'between', lower: 1, upper: 5 },
      actual: num(-2),
    });
    expect(offBy(ruleOf(BOUNDS), above)).toBe(2.5);
    expect(offBy(ruleOf(BOUNDS), below)).toBe(3);
  });

  it('Totals_Rule: the absolute difference between the Total_Cell and the sum of the rows', () => {
    const result = resultOf({
      cell: cell('B9'),
      inputs: [],
      expected: { kind: 'sum', value: 100 },
      actual: num(90.5),
    });
    expect(offBy(ruleOf(TOTALS), result)).toBe(9.5);
  });

  it('gives no Off_By when the actual value is not a number', () => {
    const result = resultOf({
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(3) },
      actual: { kind: 'text', value: 'x' },
    });
    expect(offBy(ruleOf(OFFSET), result)).toBeNull();
  });

  it('gives no Off_By when the Reference is not a number', () => {
    const result = resultOf({
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: { kind: 'text', value: 'a' } },
      actual: num(3),
    });
    expect(offBy(ruleOf(OFFSET), result)).toBeNull();
  });

  it('gives no Off_By when the expected value is "a number"', () => {
    const result = resultOf({
      cell: cell('B1'),
      inputs: [{ cell: cell('A1'), value: 3 }],
      expected: { kind: 'aNumber' },
      actual: { kind: 'text', value: 'oops' },
    });
    expect(offBy(ruleOf(DIRECTION), result)).toBeNull();
  });

  it('gives no Off_By when the expected value is "not calculable"', () => {
    const result = resultOf({
      cell: cell('B9'),
      inputs: [],
      expected: { kind: 'notCalculable', cell: cell('B2'), got: { kind: 'text', value: 'n/a' } },
      actual: num(5),
    });
    expect(offBy(ruleOf(TOTALS), result)).toBeNull();
  });

  it('gives no Off_By for a Bounds_Rule whose actual value is inside the bounds (no bound is broken)', () => {
    const result = resultOf({
      cell: cell('B1'),
      inputs: [],
      expected: { kind: 'between', lower: 1, upper: 5 },
      actual: num(3),
    });
    expect(offBy(ruleOf(BOUNDS), result)).toBeNull();
  });

  it('gives no Off_By for a result that is not Broken, has no detail or belongs to another rule', () => {
    const detail: BrokenDetail = {
      cell: cell('M21'),
      inputs: [],
      expected: { kind: 'observed', value: num(1) },
      actual: num(2),
    };
    const holds: RuleResult = { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 3 };
    const bare: RuleResult = { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 3 };
    const stale: RuleResult = { ...resultOf(detail), revision: 4 };
    expect(offBy(ruleOf(OFFSET), holds)).toBeNull();
    expect(offBy(ruleOf(OFFSET), bare)).toBeNull();
    expect(offBy(ruleOf(OFFSET), stale)).toBeNull();
    expect(offBy(ruleOf(OFFSET), null)).toBeNull();
  });
});
