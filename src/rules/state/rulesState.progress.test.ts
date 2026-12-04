import { describe, expect, it } from 'vitest';
import { initialRulesState, rulesReducer } from './rulesState';
import type { RulesEvent, RulesState } from './rulesState';
import type { RuleSpec } from '../types';

// Requirement 30.7. Limit: the pure reducer with literal events.

const spec: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'S', address: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'S', address: 'B1' },
};

function run(...events: RulesEvent[]): RulesState {
  return events.reduce(rulesReducer, initialRulesState);
}
const key = {};
const base: RulesEvent[] = [
  { type: 'workbookChanged', key },
  { type: 'ruleAdded', spec },
  { type: 'checkStarted' },
  { type: 'ruleStarted', checkId: 1, id: 1 },
];

describe('rulesReducer ruleProgress (Requirement 30.7)', () => {
  it('keeps the scenarios of the running rule', () => {
    const s = run(...base, { type: 'ruleProgress', checkId: 1, id: 1, tried: 40, total: 2000 });
    expect(s.check?.scenarios).toEqual({ id: 1, tried: 40, total: 2000 });
  });

  it('clamps tried to the total and to zero', () => {
    expect(run(...base, { type: 'ruleProgress', checkId: 1, id: 1, tried: 5000, total: 2000 }).check?.scenarios?.tried).toBe(2000);
    expect(run(...base, { type: 'ruleProgress', checkId: 1, id: 1, tried: -3, total: 2000 }).check?.scenarios?.tried).toBe(0);
  });

  it('ignores a report for another Check, another rule or a bad total', () => {
    const before = run(...base);
    expect(rulesReducer(before, { type: 'ruleProgress', checkId: 2, id: 1, tried: 1, total: 10 })).toBe(before);
    expect(rulesReducer(before, { type: 'ruleProgress', checkId: 1, id: 2, tried: 1, total: 10 })).toBe(before);
    expect(rulesReducer(before, { type: 'ruleProgress', checkId: 1, id: 1, tried: 1, total: 0 })).toBe(before);
    expect(rulesReducer(before, { type: 'ruleProgress', checkId: 1, id: 1, tried: Number.NaN, total: 10 })).toBe(before);
  });

  it('clears the scenarios when the rule is checked, and adds no field before a report', () => {
    expect(Object.keys(run(...base).check ?? {})).not.toContain('scenarios');
    const mid = run(...base, { type: 'ruleProgress', checkId: 1, id: 1, tried: 10, total: 100 });
    const done = rulesReducer(mid, {
      type: 'ruleChecked',
      checkId: 1,
      id: 1,
      revision: 0,
      result: { ruleId: 1, revision: 0, status: 'holds', scenariosTried: 100 },
    });
    expect(done.check?.finished).toBe(1);
    expect(done.check?.scenarios).toBeUndefined();
    expect(Object.keys(done.check ?? {})).not.toContain('scenarios');
  });
});
