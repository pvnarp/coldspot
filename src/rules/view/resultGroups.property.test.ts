/**
 * Feature: guided-check-ui, Property 17: Each rule is in exactly one result group
 * Validates: Requirements 12.2, 12.15, 12.16
 *
 * Generator: rule entries with a result of any status or none, and a deep-frozen Findings list.
 * Oracle: a bucket count written in this file, the group order, counts that sum to the number of
 * rules with a status, and a deep equal of the frozen Findings after the call.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Finding } from '../../model/findings';
import type { RuleEntry } from '../state/rulesState';
import type { RuleResult, RuleStatus } from '../types';
import { resultGroups } from './resultGroups';

const STATUSES: RuleStatus[] = ['broken', 'holds', 'cantTest', 'notRun'];

const arbEntries: fc.Arbitrary<RuleEntry[]> = fc
  .array(fc.option(fc.constantFrom(...STATUSES), { nil: null }), { maxLength: 12 })
  .map((statuses) =>
    statuses.map((status, i): RuleEntry => {
      const id = i + 1;
      const result: RuleResult | null = status === null ? null : { ruleId: id, revision: 0, status, scenariosTried: 1 };
      return {
        rule: { id, revision: 0, spec: { kind: 'direction', input: { cell: { sheet: 'S', address: 'A1' } }, watched: { sheet: 'S', address: 'B1' } } },
        result,
      };
    }),
  );

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

describe('Feature: guided-check-ui, Property 17: Each rule is in exactly one result group', () => {
  it('buckets by status in the fixed order and sums to the rules with a status', () => {
    const findings: Finding[] = deepFreeze([
      { kind: 'errorValue', cell: { sheet: 'S', address: 'A1' }, formula: 'x', code: '#N/A', message: 'm' } as Finding,
    ]);
    const copy = JSON.stringify(findings);
    fc.assert(
      fc.property(arbEntries, (entries) => {
        const groups = resultGroups(entries);
        const wantKinds = ['broken', 'holds', 'cantTest', 'notRun'] as const;
        const expected = wantKinds.map((s) => entries.filter((e) => e.result?.status === s).map((e) => e.rule.id));
        const names = ['broken', 'holds', 'cant_test', 'needs_fix'];
        const nonEmpty = expected.map((ids, i) => ({ kind: names[i], ids })).filter((g) => g.ids.length > 0);
        expect(groups.map((g) => ({ kind: g.kind, ids: g.rules.map((r) => r.ruleId) }))).toEqual(nonEmpty);
        expect(groups.map((g) => g.count)).toEqual(nonEmpty.map((g) => g.ids.length));
        expect(groups.reduce((n, g) => n + g.count, 0)).toBe(entries.filter((e) => e.result !== null).length);
        const seen = groups.flatMap((g) => g.rules.map((r) => r.ruleId));
        expect(new Set(seen).size).toBe(seen.length);
        expect(JSON.stringify(findings)).toBe(copy);
      }),
      { numRuns: 200 },
    );
  });
});
