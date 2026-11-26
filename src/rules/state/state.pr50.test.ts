import { describe, expect, it } from 'vitest';
import type { RuleResult, RuleSpec } from '../types';
import { initialRulesState, rulesReducer, type RulesEvent, type RulesState } from './rulesState';

// PR #50 review round 1. Each case is worked by hand from the design's "Rules state" section and
// Requirements 3, 5, 6 and 15.

const spec = (address: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'Sheet1', address },
});
const holds = (ruleId: number, revision = 0): RuleResult => ({ ruleId, revision, status: 'holds', scenariosTried: 3 });
const run = (events: RulesEvent[], from: RulesState = initialRulesState): RulesState => events.reduce(rulesReducer, from);
const keyA = {};
const keyB = {};
// Two rules, ids 1 and 2, and Check 1 over both.
const checking = (): RulesState =>
  run([
    { type: 'workbookChanged', key: keyA },
    { type: 'ruleAdded', spec: spec('C2') },
    { type: 'ruleAdded', spec: spec('D2') },
    { type: 'checkStarted' },
  ]);

describe('PR #50 review round 1, should fix 1: no running rule that the panel cannot show', () => {
  it('clears running when the running rule is removed', () => {
    const state = run([{ type: 'ruleStarted', checkId: 1, id: 1 }, { type: 'ruleRemoved', id: 1 }], checking());
    expect(state.check?.running).toBeNull();
  });

  it('clears running when the running rule is changed', () => {
    const state = run([{ type: 'ruleStarted', checkId: 1, id: 1 }, { type: 'ruleChanged', id: 1, spec: spec('E2') }], checking());
    expect(state.check?.running).toBeNull();
  });

  it('keeps running when another rule is removed', () => {
    const state = run([{ type: 'ruleStarted', checkId: 1, id: 1 }, { type: 'ruleRemoved', id: 2 }], checking());
    expect(state.check?.running).toBe(1);
  });
});

describe('PR #50 review round 1, should fix 2: each rule of the Check is counted once', () => {
  it('ignores a result for a rule added after the Check started', () => {
    const state = run(
      [{ type: 'ruleAdded', spec: spec('E2') }, { type: 'ruleChecked', checkId: 1, id: 3, revision: 0, result: holds(3) }],
      checking(),
    );
    expect(state.rules.find((e) => e.rule.id === 3)?.result).toBeNull();
    expect(state.check?.finished).toBe(0);
  });

  it('counts a repeated result once', () => {
    const event: RulesEvent = { type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: holds(1) };
    expect(run([event, event], checking()).check?.finished).toBe(1);
  });

  it('ignores a result whose own rule or revision differs from the event', () => {
    const state = run(
      [
        { type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: holds(2) },
        { type: 'ruleChecked', checkId: 1, id: 2, revision: 0, result: holds(2, 5) },
      ],
      checking(),
    );
    expect(state.rules.map((e) => e.result)).toEqual([null, null]);
    expect(state.check?.finished).toBe(0);
  });
});

describe('PR #50 review round 1, should fix 5: state cases that pin what they name', () => {
  it('lists rules in the order added, not by address', () => {
    const state = run([{ type: 'workbookChanged', key: keyA }, { type: 'ruleAdded', spec: spec('D2') }, { type: 'ruleAdded', spec: spec('C2') }]);
    expect(state.rules.map((e) => (e.rule.spec.kind === 'direction' ? e.rule.spec.watched.address : ''))).toEqual(['D2', 'C2']);
  });

  it('an engine failure (no workbook) clears the rules, their results and the running Check', () => {
    const state = run(
      [{ type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: holds(1) }, { type: 'workbookChanged', key: null }],
      checking(),
    );
    expect(state.rules).toEqual([]);
    expect(state.check).toBeNull();
  });

  it('a file opened after a sample carries over none of its bundled rules', () => {
    const state = run([
      { type: 'workbookChanged', key: keyA, sampleId: 'planted-clean' },
      { type: 'workbookChanged', key: keyB },
    ]);
    expect(run([{ type: 'workbookChanged', key: keyA, sampleId: 'planted-clean' }]).rules).toHaveLength(1);
    expect(state.rules).toEqual([]);
  });

  it('checkStarted clears the result of every rule', () => {
    const done = run(
      [
        { type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: holds(1) },
        { type: 'ruleChecked', checkId: 1, id: 2, revision: 0, result: holds(2) },
        { type: 'checkEnded', checkId: 1 },
      ],
      checking(),
    );
    expect(done.rules.every((e) => e.result !== null)).toBe(true);
    expect(run([{ type: 'checkStarted' }], done).rules.map((e) => e.result)).toEqual([null, null]);
  });

  it('a resume clears paused', () => {
    const state = run(
      [{ type: 'checkPaused', checkId: 1, paused: true }, { type: 'checkPaused', checkId: 1, paused: false }],
      checking(),
    );
    expect(state.check?.paused).toBe(false);
  });
});
