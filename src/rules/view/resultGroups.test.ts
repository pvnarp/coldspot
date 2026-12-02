import { describe, expect, it } from 'vitest';
import type { RuleEntry } from '../state/rulesState';
import type { RuleResult, RuleStatus } from '../types';
import { resultGroups } from './resultGroups';

function entry(id: number, status: RuleStatus | null, revision = 0): RuleEntry {
  const result: RuleResult | null =
    status === null ? null : { ruleId: id, revision, status, scenariosTried: 1 };
  return {
    rule: { id, revision: 0, spec: { kind: 'direction', input: { cell: { sheet: 'S', address: 'A1' } }, watched: { sheet: 'S', address: 'B1' } } },
    result,
  };
}

describe('resultGroups (Requirement 12, criterion 2)', () => {
  it('orders the groups Broken, Holds, Can\'t test, Needs a fix with names and counts', () => {
    const groups = resultGroups([
      entry(1, 'notRun'),
      entry(2, 'holds'),
      entry(3, 'cantTest'),
      entry(4, 'broken'),
      entry(5, 'holds'),
    ]);
    expect(groups.map((g) => [g.kind, g.name, g.count])).toEqual([
      ['broken', 'Broken', 1],
      ['holds', 'Holds', 2],
      ['cant_test', "Can't test", 1],
      ['needs_fix', 'Needs a fix', 1],
    ]);
    expect(groups[1]?.rules.map((r) => r.ruleId)).toEqual([2, 5]);
  });

  it('leaves out empty groups', () => {
    expect(resultGroups([entry(1, 'holds')]).map((g) => g.kind)).toEqual(['holds']);
    expect(resultGroups([])).toEqual([]);
  });

  it('puts a rule that is not checked yet, or has a stale result, in no group', () => {
    expect(resultGroups([entry(1, null), entry(2, 'broken', 7)])).toEqual([]);
  });

  it('changes nothing it is given', () => {
    const entries = [entry(1, 'broken'), entry(2, 'holds')];
    const before = JSON.stringify(entries);
    resultGroups(entries);
    expect(JSON.stringify(entries)).toBe(before);
  });
});
