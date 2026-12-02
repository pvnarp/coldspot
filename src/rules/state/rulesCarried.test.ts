/**
 * Unit tests for the `rulesCarried` event (guided-check-ui task 14.1; Requirement 12, criteria 8 and
 * 10; design "Recheck"). The existing reducer tests are not edited: this is a separate file.
 *
 * Limit: the reducer only. The App flow that raises the event is tested in `App.recheck.test.tsx`.
 */
import { describe, expect, it } from 'vitest';
import type { RuleResult, RuleSpec } from '../types';
import { initialRulesState, rulesReducer, type RulesEvent, type RulesState } from './rulesState';

const spec = (watched: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'Sheet1', address: watched },
});

const run = (events: RulesEvent[], from: RulesState = initialRulesState): RulesState => events.reduce(rulesReducer, from);

const keyA = {};
const keyB = {};

const holds = (ruleId: number, revision: number): RuleResult => ({ ruleId, revision, status: 'holds', scenariosTried: 3 });

describe('rulesReducer rulesCarried', () => {
  it('replaces the rules with one fresh entry per spec, in the given order', () => {
    const state = run([
      { type: 'workbookChanged', key: keyA },
      { type: 'ruleAdded', spec: spec('C1') },
      { type: 'workbookChanged', key: keyB },
      { type: 'rulesCarried', key: keyB, specs: [spec('D1'), spec('C1'), spec('E1')] },
    ]);
    expect(state.rules.map((e) => e.rule.spec)).toEqual([spec('D1'), spec('C1'), spec('E1')]);
  });

  it('gives new ids from nextRuleId, revision 0 and no result, and advances nextRuleId', () => {
    const before = run([
      { type: 'workbookChanged', key: keyA },
      { type: 'ruleAdded', spec: spec('C1') },
      { type: 'ruleAdded', spec: spec('C2') },
      { type: 'workbookChanged', key: keyB },
    ]);
    const after = rulesReducer(before, { type: 'rulesCarried', key: keyB, specs: [spec('C1'), spec('C2')] });
    expect(after.rules.map((e) => e.rule.id)).toEqual([before.nextRuleId, before.nextRuleId + 1]);
    expect(after.rules.every((e) => e.rule.revision === 0 && e.result === null)).toBe(true);
    expect(after.nextRuleId).toBe(before.nextRuleId + 2);
    // None of the new ids was used by the rules of the workbook before.
    expect(after.rules.some((e) => e.rule.id === 1 || e.rule.id === 2)).toBe(false);
  });

  it('carries bundled and added specs alike, as plain specs', () => {
    const bundled = run([{ type: 'workbookChanged', key: keyA, sampleId: 'commission-ai-built' }]);
    expect(bundled.rules.length).toBeGreaterThan(0);
    const specs = [...bundled.rules.map((e) => e.rule.spec), spec('C1')];
    const next = rulesReducer(
      rulesReducer(bundled, { type: 'workbookChanged', key: keyB }),
      { type: 'rulesCarried', key: keyB, specs },
    );
    expect(next.rules.map((e) => e.rule.spec)).toEqual(specs);
  });

  it('is ignored for another key', () => {
    const state = run([{ type: 'workbookChanged', key: keyB }]);
    expect(rulesReducer(state, { type: 'rulesCarried', key: keyA, specs: [spec('C1')] })).toBe(state);
  });

  it('is ignored when no workbook is loaded', () => {
    expect(rulesReducer(initialRulesState, { type: 'rulesCarried', key: keyA, specs: [spec('C1')] })).toBe(initialRulesState);
  });

  it('is ignored while a Check runs', () => {
    const running = run([
      { type: 'workbookChanged', key: keyA },
      { type: 'ruleAdded', spec: spec('C1') },
      { type: 'checkStarted' },
    ]);
    expect(running.check).not.toBeNull();
    expect(rulesReducer(running, { type: 'rulesCarried', key: keyA, specs: [spec('D1')] })).toBe(running);
  });

  it('with no specs leaves no rules', () => {
    const state = run([
      { type: 'workbookChanged', key: keyA },
      { type: 'ruleAdded', spec: spec('C1') },
    ]);
    expect(rulesReducer(state, { type: 'rulesCarried', key: keyA, specs: [] }).rules).toEqual([]);
  });

  it('a late ruleChecked of an old Check cannot land on a carried rule', () => {
    const started = run([
      { type: 'workbookChanged', key: keyA },
      { type: 'ruleAdded', spec: spec('C1') },
      { type: 'checkStarted' },
    ]);
    const oldCheck = started.check;
    expect(oldCheck).not.toBeNull();
    const checkId = oldCheck === null ? 0 : oldCheck.id;
    const ended = rulesReducer(started, { type: 'checkEnded', checkId });
    const carried = rulesReducer(ended, { type: 'rulesCarried', key: keyA, specs: [spec('C1')] });
    const carriedRule = carried.rules[0];
    expect(carriedRule).toBeDefined();
    const id = carriedRule === undefined ? 0 : carriedRule.rule.id;
    // A late report that names the old rule id, the old check id and a carried id: none lands.
    const late = [
      rulesReducer(carried, { type: 'ruleChecked', checkId, id: 1, revision: 0, result: holds(1, 0) }),
      rulesReducer(carried, { type: 'ruleChecked', checkId, id, revision: 0, result: holds(id, 0) }),
    ];
    for (const state of late) expect(state.rules.every((e) => e.result === null)).toBe(true);
  });
});
