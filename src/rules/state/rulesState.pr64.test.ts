import { describe, expect, it } from 'vitest';
import type { RuleResult, RuleSpec } from '../types';
import { initialRulesState, rulesReducer, type RulesEvent, type RulesState } from './rulesState';

// PR #64 review round 1, blocking 2. A rule that is changed or removed while a Check runs is no
// longer part of that Check (Requirement 15, criterion 2: "drop every result of that Rule from that
// Check"), so a report for its new revision under the same Check is not counted, and progress never
// passes the number of rules in the Check (Requirement 6, criterion 5). Worked by hand.

const spec = (address: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'Sheet1', address },
});
const holds = (ruleId: number, revision: number): RuleResult => ({ ruleId, revision, status: 'holds', scenariosTried: 3 });
const run = (events: RulesEvent[], from: RulesState = initialRulesState): RulesState => events.reduce(rulesReducer, from);
const key = {};

describe('PR #64 review round 1, blocking 2: a changed or removed rule leaves the running Check', () => {
  it('does not count a report for the new revision of a rule changed after its result', () => {
    const state = run([
      { type: 'workbookChanged', key },
      { type: 'ruleAdded', spec: spec('C2') },
      { type: 'checkStarted' },
      { type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: holds(1, 0) },
      { type: 'ruleChanged', id: 1, spec: spec('D2') },
      { type: 'ruleChecked', checkId: 1, id: 1, revision: 1, result: holds(1, 1) },
    ]);
    expect(state.check).not.toBeNull();
    expect(state.check?.finished).toBeLessThanOrEqual(state.check?.ruleIds.length ?? 0);
    expect(state.rules[0]?.result).toBeNull();
    expect(state.check).toEqual({ id: 1, ruleIds: [], finished: 0, running: null, paused: false });
  });

  it('does not count a report for the new revision of a rule changed before its result', () => {
    const state = run([
      { type: 'workbookChanged', key },
      { type: 'ruleAdded', spec: spec('C2') },
      { type: 'ruleAdded', spec: spec('E2') },
      { type: 'checkStarted' },
      { type: 'ruleChanged', id: 1, spec: spec('D2') },
      { type: 'ruleChecked', checkId: 1, id: 1, revision: 1, result: holds(1, 1) },
      { type: 'ruleChecked', checkId: 1, id: 2, revision: 0, result: holds(2, 0) },
    ]);
    expect(state.rules.map((e) => e.result)).toEqual([null, holds(2, 0)]);
    expect(state.check).toEqual({ id: 1, ruleIds: [2], finished: 1, running: null, paused: false });
  });

  it('takes a removed rule and its counted result out of the progress', () => {
    const state = run([
      { type: 'workbookChanged', key },
      { type: 'ruleAdded', spec: spec('C2') },
      { type: 'ruleAdded', spec: spec('E2') },
      { type: 'checkStarted' },
      { type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: holds(1, 0) },
      { type: 'ruleRemoved', id: 1 },
    ]);
    expect(state.check).toEqual({ id: 1, ruleIds: [2], finished: 0, running: null, paused: false });
  });

  it('leaves the Check alone when a rule outside it is changed or removed', () => {
    const before = run([
      { type: 'workbookChanged', key },
      { type: 'ruleAdded', spec: spec('C2') },
      { type: 'checkStarted' },
      { type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: holds(1, 0) },
      { type: 'ruleAdded', spec: spec('E2') },
    ]);
    const changed = run([{ type: 'ruleChanged', id: 2, spec: spec('F2') }], before);
    expect(changed.check).toEqual({ id: 1, ruleIds: [1], finished: 1, running: null, paused: false });
    const removed = run([{ type: 'ruleRemoved', id: 2 }], before);
    expect(removed.check).toEqual({ id: 1, ruleIds: [1], finished: 1, running: null, paused: false });
  });
});

describe('PR #64 review round 2, blocking 1: a rule outside the Check is never shown as running', () => {
  it('ignores a late ruleStarted for a rule changed after the Check started', () => {
    const state = run([
      { type: 'workbookChanged', key },
      { type: 'ruleAdded', spec: spec('C2') },
      { type: 'checkStarted' },
      { type: 'ruleChanged', id: 1, spec: spec('D2') },
      { type: 'ruleStarted', checkId: 1, id: 1 },
    ]);
    expect(state.check).toEqual({ id: 1, ruleIds: [], finished: 0, running: null, paused: false });
  });

  it('ignores a ruleStarted for a rule added after the Check started', () => {
    const state = run([
      { type: 'workbookChanged', key },
      { type: 'ruleAdded', spec: spec('C2') },
      { type: 'checkStarted' },
      { type: 'ruleAdded', spec: spec('E2') },
      { type: 'ruleStarted', checkId: 1, id: 2 },
    ]);
    expect(state.check).toEqual({ id: 1, ruleIds: [1], finished: 0, running: null, paused: false });
  });
});
