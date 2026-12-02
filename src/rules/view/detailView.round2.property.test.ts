/**
 * Feature: guided-check-ui, Property 4 (task 16.6, fix round 2, finding K3): a nonzero gap is never
 * written as zero, for the notBelow, between and sum branches of the Precise_Text choice
 * Validates: Requirements 11.8, 11.9
 *
 * Generator: a Broken result of a Direction rule (expected notBelow), a Bounds rule (expected
 * between, actual just outside a bound) and a Totals rule (expected sum), each with a figure of
 * a whole number of cents plus a part of a cent and an actual figure 0.0001 to 0.0099 away. Oracle:
 * written in the test. The Off_By text parses to a nonzero number, the expected and actual texts
 * differ (the violated bound for between), and the Why_Line holds the same texts as the detail.
 * Limit: pure values, no engine, no money flag. Shrinks to the smallest gap.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { preciseText } from '../number/precise';
import { noNumberFormats } from '../number/source';
import type { NumberFormatSource } from '../number/source';
import type { Rule, RuleResult } from '../types';
import { detailView } from './detailView';
import { whyLine } from './whyLine';

const at = (address: string): { sheet: string; address: string } => ({ sheet: 'T', address });
const probe = { min: 0, max: 10, resolution: 1 };

const direction: Rule = {
  id: 1,
  revision: 0,
  spec: { kind: 'direction', input: { cell: at('B1'), probe }, watched: at('M1') },
};
const bounds: Rule = {
  id: 1,
  revision: 0,
  spec: { kind: 'bounds', watched: at('M1'), lower: 0, upper: 9, inputs: [{ target: { sheet: 'T', range: 'B1' }, probe }] },
};
const totals: Rule = {
  id: 1,
  revision: 0,
  spec: {
    kind: 'totals',
    total: at('M1'),
    rows: [{ sheet: 'T', range: 'C1:C3' }],
    inputs: [{ target: { sheet: 'T', range: 'B1' }, probe }],
  },
};

function broken(broken: NonNullable<RuleResult['broken']>): RuleResult {
  return { ruleId: 1, revision: 0, status: 'broken', scenariosTried: 1, broken };
}
const num = (value: number): { kind: 'number'; value: number } => ({ kind: 'number', value });
const parse = (text: string | null): number => Number((text ?? 'NaN').replace(/[$,]/g, ''));

const arbCents = fc.integer({ min: 1, max: 100000 });
const arbGap = fc.integer({ min: 1, max: 99 });

describe('Feature: guided-check-ui, Property 4: Precise_Text tells apart what two decimals cannot (notBelow, between, sum)', () => {
  it('notBelow: a Breaking_Pair gap is nonzero in text, and the figures read differently', () => {
    fc.assert(
      fc.property(arbCents, arbGap, (cents, gap) => {
        const from = cents / 100 + 0.0001;
        const actual = from - gap / 10000;
        const v = detailView(
          direction,
          broken({
            cell: at('M1'),
            inputs: [{ cell: at('B1'), value: 6 }],
            pair: { from: 5, raised: 6 },
            expected: { kind: 'notBelow', value: from },
            actual: num(actual),
          }),
          undefined,
          noNumberFormats,
        );
        expect(v).not.toBeNull();
        expect(parse(v?.offBy ?? null)).not.toBe(0);
        const shown = (v?.expected ?? '').replace(/^not below /, '');
        expect(shown).not.toBe(v?.actual);
        expect(v?.why).toMatch(
          new RegExp(`^T!M1 went down from ${shown.replace(/\./g, '\\.')} to ${(v?.actual ?? '').replace(/\./g, '\\.')} when T!B1 rose from `),
        );
      }),
      { numRuns: 300 },
    );
  });

  it('between: a figure just outside a bound is not written as that bound, and the gap is nonzero', () => {
    fc.assert(
      fc.property(arbCents, arbGap, fc.boolean(), (cents, gap, above) => {
        const lower = cents / 100 + 0.0001;
        const upper = lower + 5;
        const actual = above ? upper + gap / 10000 : lower - gap / 10000;
        const v = detailView(
          bounds,
          broken({
            cell: at('M1'),
            inputs: [{ cell: at('B1'), value: 3 }],
            expected: { kind: 'between', lower, upper },
            actual: num(actual),
          }),
          undefined,
          noNumberFormats,
        );
        expect(v).not.toBeNull();
        expect(parse(v?.offBy ?? null)).not.toBe(0);
        const m = /^between (.+) and (.+)$/.exec(v?.expected ?? '');
        expect(m).not.toBeNull();
        const violated = above ? m?.[2] : m?.[1];
        expect(v?.actual).not.toBe(violated);
        expect(v?.why).toBe(`T!M1 was ${v?.actual}, outside ${m?.[1]} to ${m?.[2]}.`);
      }),
      { numRuns: 300 },
    );
  });

  it('sum: a total that differs from its rows by a part of a cent is not written alike', () => {
    fc.assert(
      fc.property(arbCents, arbGap, fc.boolean(), (cents, gap, up) => {
        const sum = cents / 100 + 0.0001;
        const actual = up ? sum + gap / 10000 : sum - gap / 10000;
        const v = detailView(
          totals,
          broken({
            cell: at('M1'),
            inputs: [{ cell: at('B1'), value: 3 }],
            expected: { kind: 'sum', value: sum },
            actual: num(actual),
          }),
          undefined,
          noNumberFormats,
        );
        expect(v).not.toBeNull();
        expect(parse(v?.offBy ?? null)).not.toBe(0);
        expect(v?.expected).not.toBe(v?.actual);
        expect(v?.why).toBe(`T!M1 was ${v?.actual}, but its rows add up to ${v?.expected}.`);
      }),
      { numRuns: 300 },
    );
  });
});

describe('Feature: guided-check-ui, Property 4 (fixed case): the three branches with a named gap', () => {
  it.each([
    ['notBelow', direction, { kind: 'notBelow' as const, value: 10.0001 }],
    ['sum', totals, { kind: 'sum' as const, value: 10.0001 }],
  ])('%s: 10.0001 against 10.0002 reads as two figures', (_name, rule, expected) => {
    const v = detailView(
      rule,
      broken({ cell: at('M1'), inputs: [{ cell: at('B1'), value: 6 }], pair: rule === direction ? { from: 5, raised: 6 } : undefined, expected, actual: num(10.0002) }),
      undefined,
      noNumberFormats,
    );
    expect(v?.expected.replace(/^not below /, '')).not.toBe(v?.actual);
  });
});

// Round 3, findings 1 and 2: real formatting collisions. The cell format is 0.00, and the expected
// and actual figures differ by a part of a cent, so they print alike at that format.
const twoDecimals: NumberFormatSource = { formatOf: (): string | undefined => '0.00' };
const arbWhole = fc.integer({ min: 100, max: 100000 });
const arbPart = fc.integer({ min: 1, max: 40 });

describe('Feature: guided-check-ui, Property 4 (round 3, finding 1): a Bounds figure that ties with its violated bound is written as Precise_Text', () => {
  it('between 10.0049 and 15.0049 with 9.9951 at format 0.00 names the figures apart', () => {
    const result = broken({
      cell: at('M1'),
      inputs: [{ cell: at('B1'), value: 3 }],
      expected: { kind: 'between', lower: 10.0049, upper: 15.0049 },
      actual: num(9.9951),
    });
    const v = detailView(bounds, result, undefined, twoDecimals);
    expect(v?.actual).toBe('9.9951');
    expect(v?.expected).toBe('between 10.0049 and 15.0049');
    expect(v?.why).toBe('T!M1 was 9.9951, outside 10.0049 to 15.0049.');
    expect(whyLine(bounds, result, undefined, twoDecimals)).toBe(v?.why);
  });
});

describe('Feature: guided-check-ui, Property 4 (round 3, finding 2): real formatting collisions fall back to Precise_Text (notBelow, between, sum)', () => {
  it('notBelow: figures that print alike at 0.00 are written apart', () => {
    let collisions = 0;
    let runs = 0;
    fc.assert(
      fc.property(arbWhole, arbPart, arbPart, (cents, a, b) => {
        const from = cents / 100 + a / 10000;
        const actual = cents / 100 - b / 10000;
        runs += 1;
        if (from.toFixed(2) === actual.toFixed(2) && from !== actual) collisions += 1;
        const v = detailView(
          direction,
          broken({
            cell: at('M1'),
            inputs: [{ cell: at('B1'), value: 6 }],
            pair: { from: 5, raised: 6 },
            expected: { kind: 'notBelow', value: from },
            actual: num(actual),
          }),
          undefined,
          twoDecimals,
        );
        expect(v?.expected).toBe(`not below ${preciseText(from)}`);
        expect(v?.actual).toBe(preciseText(actual));
        expect(parse(v?.offBy ?? null)).not.toBe(0);
        expect(v?.why).toContain(`from ${preciseText(from)} to ${preciseText(actual)} when`);
      }),
      { numRuns: 200 },
    );
    expect(collisions).toBe(runs);
  });

  it('between: a figure that prints like the violated bound at 0.00 is written apart', () => {
    let collisions = 0;
    let runs = 0;
    fc.assert(
      fc.property(arbWhole, arbPart, arbPart, fc.boolean(), (cents, a, b, above) => {
        const edge = above ? cents / 100 - a / 10000 : cents / 100 + a / 10000;
        const lower = above ? edge - 5 : edge;
        const upper = above ? edge : edge + 5;
        const actual = above ? cents / 100 + b / 10000 : cents / 100 - b / 10000;
        runs += 1;
        if (edge.toFixed(2) === actual.toFixed(2) && edge !== actual) collisions += 1;
        const v = detailView(
          bounds,
          broken({
            cell: at('M1'),
            inputs: [{ cell: at('B1'), value: 3 }],
            expected: { kind: 'between', lower, upper },
            actual: num(actual),
          }),
          undefined,
          twoDecimals,
        );
        expect(v?.expected).toBe(`between ${preciseText(lower)} and ${preciseText(upper)}`);
        expect(v?.actual).toBe(preciseText(actual));
        expect(parse(v?.offBy ?? null)).not.toBe(0);
        expect(v?.why).toBe(`T!M1 was ${preciseText(actual)}, outside ${preciseText(lower)} to ${preciseText(upper)}.`);
      }),
      { numRuns: 200 },
    );
    expect(collisions).toBe(runs);
  });

  it('sum: a total that prints like its rows at 0.00 is written apart', () => {
    let collisions = 0;
    let runs = 0;
    fc.assert(
      fc.property(arbWhole, arbPart, arbPart, (cents, a, b) => {
        const sum = cents / 100 + a / 10000;
        const actual = cents / 100 - b / 10000;
        runs += 1;
        if (sum.toFixed(2) === actual.toFixed(2) && sum !== actual) collisions += 1;
        const v = detailView(
          totals,
          broken({
            cell: at('M1'),
            inputs: [{ cell: at('B1'), value: 3 }],
            expected: { kind: 'sum', value: sum },
            actual: num(actual),
          }),
          undefined,
          twoDecimals,
        );
        expect(v?.expected).toBe(preciseText(sum));
        expect(v?.actual).toBe(preciseText(actual));
        expect(parse(v?.offBy ?? null)).not.toBe(0);
        expect(v?.why).toBe(`T!M1 was ${preciseText(actual)}, but its rows add up to ${preciseText(sum)}.`);
      }),
      { numRuns: 200 },
    );
    expect(collisions).toBe(runs);
  });
});
