import { describe, expect, it } from 'vitest';
import type { NumberFormatSource } from '../number/source';
import { noNumberFormats } from '../number/source';
import type { ResolvedCell, Rule, RuleResult, RuleSpec } from '../types';
import { buildRuleView, isMoney } from './ruleView';

// Task 1.6 (guided-check-ui, spec 2 task 20.4): Money_Numbers in buildRuleView for flagged rules.
// Expected texts are written by hand from Requirement 11.

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Tracker', address });
const resolved = (address: string): ResolvedCell => ({ sheet: 'Tracker', address });

function offsettingSpec(money?: boolean): RuleSpec {
  return {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: cell('B22'),
    base: { cell: cell('B19') },
    refund: cell('B20'),
    rebooking: cell('B21'),
    ...(money === undefined ? {} : { money }),
  };
}

function totalsSpec(money?: boolean): RuleSpec {
  return {
    kind: 'totals',
    total: cell('E12'),
    rows: [{ sheet: 'Tracker', range: 'E2:E11' }],
    inputs: [{ target: { sheet: 'Tracker', range: 'B2' } }],
    ...(money === undefined ? {} : { money }),
  };
}

const directionSpec: RuleSpec = {
  kind: 'direction',
  input: { cell: cell('B2') },
  watched: cell('E12'),
};

const boundsSpec: RuleSpec = {
  kind: 'bounds',
  watched: cell('E12'),
  lower: 0,
  upper: 100,
  inputs: [{ target: { sheet: 'Tracker', range: 'B2' } }],
};

const resortSpec: RuleSpec = {
  kind: 'unchanged',
  pattern: 'resort',
  watched: cell('E12'),
  sortBlock: { sheet: 'Tracker', range: 'A2:C20' },
};

const ruleOf = (spec: RuleSpec): Rule => ({ id: 1, revision: 0, spec });

function brokenResult(partial: NonNullable<RuleResult['broken']>): RuleResult {
  return { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 3, broken: partial };
}

const heroResult = brokenResult({
  cell: resolved('B22'),
  inputs: [
    { cell: resolved('B19'), value: 10000000 },
    { cell: resolved('B20'), value: -5000000 },
    { cell: resolved('B21'), value: 5000000 },
  ],
  expected: { kind: 'observed', value: { kind: 'number', value: 6701.925706 } },
  actual: { kind: 'number', value: 10052.888559 },
});

const build = (
  spec: RuleSpec,
  result: RuleResult,
  fmt: NumberFormatSource = noNumberFormats,
): ReturnType<typeof buildRuleView> => buildRuleView(ruleOf(spec), result, undefined, [], fmt);

describe('isMoney', () => {
  it('is true only for a flagged offsettingPair or totals spec', () => {
    expect(isMoney(offsettingSpec(true))).toBe(true);
    expect(isMoney(totalsSpec(true))).toBe(true);
  });

  it('is false when the flag is false or absent on those two variants', () => {
    expect(isMoney(offsettingSpec(false))).toBe(false);
    expect(isMoney(offsettingSpec())).toBe(false);
    expect(isMoney(totalsSpec(false))).toBe(false);
    expect(isMoney(totalsSpec())).toBe(false);
  });

  it('is false for direction, bounds and resort specs', () => {
    expect(isMoney(directionSpec)).toBe(false);
    expect(isMoney(boundsSpec)).toBe(false);
    expect(isMoney(resortSpec)).toBe(false);
  });
});

describe('buildRuleView with a money-flagged rule', () => {
  it('writes the expected, actual and input figures of an offsetting rule as Money_Numbers', () => {
    const view = build(offsettingSpec(true), heroResult).broken;
    expect(view?.expected).toBe('$6,701.93');
    expect(view?.actual).toBe('$10,052.89');
    expect(view?.inputs).toEqual([
      'Tracker!B19 set to $10,000,000.00',
      'Tracker!B20 set to -$5,000,000.00',
      'Tracker!B21 set to $5,000,000.00',
    ]);
  });

  it('writes the sum of a flagged totals rule as a Money_Number', () => {
    const result = brokenResult({
      cell: resolved('E12'),
      inputs: [{ cell: resolved('B2'), value: 1234.5 }],
      expected: { kind: 'sum', value: 6701.925706 },
      actual: { kind: 'number', value: 6700 },
    });
    const view = build(totalsSpec(true), result).broken;
    expect(view?.expected).toBe('$6,701.93');
    expect(view?.actual).toBe('$6,700.00');
    expect(view?.inputs).toEqual(['Tracker!B2 set to $1,234.50']);
  });

  it('keeps a supported Cell_Number_Format ahead of the Money_Number', () => {
    const fmt: NumberFormatSource = {
      formatOf: (_sheet, address) => (address === 'B22' ? '0.0' : undefined),
    };
    const view = build(offsettingSpec(true), heroResult, fmt).broken;
    expect(view?.expected).toBe('6701.9');
    expect(view?.actual).toBe('10052.9');
    // The input cells have no format, so they are still Money_Numbers.
    expect(view?.inputs[0]).toBe('Tracker!B19 set to $10,000,000.00');
  });

  it('does not route text, booleans, empty or error codes through the money format', () => {
    const textResult = brokenResult({
      cell: resolved('B22'),
      inputs: [{ cell: resolved('B19'), value: 'abc' }],
      expected: { kind: 'observed', value: { kind: 'text', value: 'ok' } },
      actual: { kind: 'error', code: '#DIV/0!' },
    });
    const view = build(offsettingSpec(true), textResult).broken;
    expect(view?.expected).toBe('ok');
    expect(view?.actual).toBe('#DIV/0!');
    expect(view?.inputs).toEqual(['Tracker!B19 set to abc']);
    const boolResult = brokenResult({
      cell: resolved('B22'),
      inputs: [{ cell: resolved('B19'), value: true }],
      expected: { kind: 'observed', value: { kind: 'boolean', value: false } },
      actual: { kind: 'empty' },
    });
    const boolView = build(offsettingSpec(true), boolResult).broken;
    expect(boolView?.expected).toBe('FALSE');
    expect(boolView?.actual).toBe('empty');
    expect(boolView?.inputs).toEqual(['Tracker!B19 set to TRUE']);
  });

  it('leaves the Scenarios_Tried count as a grouped whole number', () => {
    const holds: RuleResult = { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 2001 };
    const view = buildRuleView(ruleOf(offsettingSpec(true)), holds, undefined, [], noNumberFormats);
    expect(view.summary).toContain('Coldspot tried 2,001 scenarios');
  });
});

describe('buildRuleView with an unflagged rule', () => {
  it.each([
    ['a direction spec', directionSpec],
    ['a bounds spec', boundsSpec],
    ['a resort spec', resortSpec],
    ['an offsetting spec with money absent', offsettingSpec()],
    ['an offsetting spec with money false', offsettingSpec(false)],
    ['a totals spec with money absent', totalsSpec()],
    ['a totals spec with money false', totalsSpec(false)],
  ])('writes Plain_Numbers for %s', (_name, spec) => {
    const view = build(spec, heroResult).broken;
    expect(view?.expected).toBe('6,701.925706');
    expect(view?.actual).toBe('10,052.888559');
    expect(view?.inputs).toEqual([
      'Tracker!B19 set to 10,000,000.00',
      'Tracker!B20 set to -5,000,000.00',
      'Tracker!B21 set to 5,000,000.00',
    ]);
  });

  it('reads the planted pair as 9,000.00 and 0.12 and a small rate as 0.00067', () => {
    const planted = brokenResult({
      cell: resolved('E12'),
      inputs: [{ cell: resolved('B2'), value: 100001 }],
      pair: { from: 100000, raised: 100001 },
      expected: { kind: 'notBelow', value: 9000 },
      actual: { kind: 'number', value: 0.12 },
    });
    const view = build(directionSpec, planted).broken;
    expect(view?.expected).toBe('not below 9,000.00');
    expect(view?.actual).toBe('0.12');
    expect(view?.inputs).toEqual(['Tracker!B2 raised to 100,001.00 (from 100,000.00)']);
    const rate = brokenResult({
      cell: resolved('E12'),
      inputs: [],
      expected: { kind: 'observed', value: { kind: 'number', value: 0.00067019 } },
      actual: { kind: 'number', value: 0.00067019 },
    });
    expect(build(directionSpec, rate).broken?.actual).toBe('0.00067');
  });
});
