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
import { noNumberFormats } from '../number/source';
import type { Rule, RuleResult } from '../types';
import { detailView } from './detailView';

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
