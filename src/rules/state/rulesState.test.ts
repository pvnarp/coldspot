/**
 * Unit tests for the rules state reducer (task 20.1).
 * Requirements 3.1 to 3.11, 5.2 to 5.5, 6.4, 6.7, 6.8, 15.1, 15.2 and 15.6.
 *
 * Limit: the event-sequence property test is task 20.2 and is not written here.
 */
import { describe, expect, it } from 'vitest';
import { BUNDLED_RULES } from '../bundled/bundledRules';
import type { RuleResult, RuleSpec } from '../types';
import { initialRulesState, rulesReducer, type RulesEvent, type RulesState } from './rulesState';

const spec: RuleSpec = {
  kind: 'direction',
  input: { cell: { sheet: 'Sheet1', address: 'B2' }, probe: { min: 0, max: 10, resolution: 1 } },
  watched: { sheet: 'Sheet1', address: 'C2' },
};
const otherSpec: RuleSpec = { ...spec, watched: { sheet: 'Sheet1', address: 'D2' } };

const run = (events: RulesEvent[], from: RulesState = initialRulesState): RulesState =>
  events.reduce(rulesReducer, from);

const resultOf = (ruleId: number, revision: number): RuleResult => ({
  ruleId,
  revision,
  status: 'holds',
  scenariosTried: 3,
});

const keyA = {};
const keyB = {};

const loaded = (events: RulesEvent[] = []): RulesState =>
  run([{ type: 'workbookChanged', key: keyA }, ...events]);

describe('rulesReducer workbook events', () => {
  it('ignores ruleAdded when no workbook is loaded', () => {
    expect(run([{ type: 'ruleAdded', spec }])).toBe(initialRulesState);
  });

  it('lists rules in the order added', () => {
    const s = loaded([
      { type: 'ruleAdded', spec },
      { type: 'ruleAdded', spec: otherSpec },
    ]);
    expect(s.rules.map((e) => e.rule.id)).toEqual([1, 2]);
    expect(s.rules.every((e) => e.result === null)).toBe(true);
  });

  it('discards rules and results for a different key or none', () => {
    const s = loaded([{ type: 'ruleAdded', spec }]);
    expect(rulesReducer(s, { type: 'workbookChanged', key: keyB }).rules).toEqual([]);
    const cleared = rulesReducer(s, { type: 'workbookChanged', key: null });
    expect(cleared.rules).toEqual([]);
    expect(cleared.workbookKey).toBeNull();
  });

  it('keeps rules and results for the same key (rejected or partial open)', () => {
    let s = loaded([{ type: 'ruleAdded', spec }]);
    s = run([{ type: 'checkStarted' }], s);
    s = run([{ type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: resultOf(1, 0) }], s);
    const same = rulesReducer(s, { type: 'workbookChanged', key: keyA });
    expect(same).toBe(s);
  });

  it('keeps a running Check for the same key and ends it for a new workbook', () => {
    const s = loaded([{ type: 'ruleAdded', spec }, { type: 'checkStarted' }]);
    expect(rulesReducer(s, { type: 'workbookChanged', key: keyA }).check).not.toBeNull();
    expect(rulesReducer(s, { type: 'workbookChanged', key: keyB }).check).toBeNull();
  });
});

describe('rulesReducer bundled rules', () => {
  it('adds the bundled rules of a new sample as ordinary rules, before later ones', () => {
    const s = run([
      { type: 'workbookChanged', key: keyA, sampleId: 'commission-ai-built' },
      { type: 'ruleAdded', spec },
    ]);
    const expected = BUNDLED_RULES.filter((b) => b.sampleId === 'commission-ai-built');
    expect(expected.length).toBe(1);
    expect(s.rules).toHaveLength(2);
    expect(s.rules[0]?.rule.spec).toEqual(expected[0]?.spec);
    expect(s.rules[1]?.rule.spec).toEqual(spec);
    expect(s.rules[0]?.result).toBeNull();
  });

  it('adds none for a file with the same bytes (no sample id)', () => {
    expect(loaded().rules).toEqual([]);
  });

  it('lets bundled rules be changed and removed', () => {
    let s = run([{ type: 'workbookChanged', key: keyA, sampleId: 'planted-clean' }]);
    const id = s.rules[0]?.rule.id ?? -1;
    s = run([{ type: 'ruleChanged', id, spec }], s);
    expect(s.rules[0]?.rule.spec).toEqual(spec);
    expect(s.rules[0]?.rule.revision).toBe(1);
    s = run([{ type: 'ruleRemoved', id }], s);
    expect(s.rules).toEqual([]);
  });

  it('does not reuse rule ids across workbooks', () => {
    const a = run([{ type: 'workbookChanged', key: keyA, sampleId: 'planted-clean' }]);
    const b = run([{ type: 'workbookChanged', key: keyB, sampleId: 'planted-clean' }], a);
    expect(b.rules[0]?.rule.id).not.toBe(a.rules[0]?.rule.id);
  });
});

describe('rulesReducer rule edits', () => {
  it('raises the revision and clears the result on change', () => {
    let s = loaded([{ type: 'ruleAdded', spec }, { type: 'checkStarted' }]);
    s = run([{ type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: resultOf(1, 0) }], s);
    s = run([{ type: 'ruleChanged', id: 1, spec: otherSpec }], s);
    expect(s.rules[0]?.rule.revision).toBe(1);
    expect(s.rules[0]?.result).toBeNull();
  });

  it('clears the result of a changed rule only, and ignores an unknown id', () => {
    let s = loaded([{ type: 'ruleAdded', spec }, { type: 'ruleAdded', spec }]);
    s = run([{ type: 'checkStarted' }], s);
    s = run([{ type: 'ruleChecked', checkId: 1, id: 2, revision: 0, result: resultOf(2, 0) }], s);
    expect(run([{ type: 'ruleChanged', id: 99, spec }], s)).toBe(s);
    const changed = run([{ type: 'ruleChanged', id: 1, spec }], s);
    expect(changed.rules[1]?.result).not.toBeNull();
  });
});

describe('rulesReducer Check events', () => {
  const started = (): RulesState =>
    loaded([{ type: 'ruleAdded', spec }, { type: 'ruleAdded', spec }, { type: 'checkStarted' }]);

  it('checkStarted clears every result and records the rules of the Check', () => {
    let s = started();
    s = run([{ type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: resultOf(1, 0) }], s);
    s = run([{ type: 'checkEnded', checkId: 1 }], s);
    s = run([{ type: 'checkStarted' }], s);
    expect(s.rules.every((e) => e.result === null)).toBe(true);
    expect(s.check).toEqual({ id: 2, ruleIds: [1, 2], finished: 0, running: null, paused: false });
  });

  it('ignores a second checkStarted while a Check runs', () => {
    const s = started();
    expect(rulesReducer(s, { type: 'checkStarted' })).toBe(s);
  });

  it('ignores checkStarted with no workbook or no rules', () => {
    expect(rulesReducer(initialRulesState, { type: 'checkStarted' })).toBe(initialRulesState);
    expect(rulesReducer(loaded(), { type: 'checkStarted' }).check).toBeNull();
  });

  it('tracks running, finished and paused', () => {
    let s = started();
    s = run([{ type: 'ruleStarted', checkId: 1, id: 1 }], s);
    expect(s.check?.running).toBe(1);
    s = run([{ type: 'checkPaused', checkId: 1, paused: true }], s);
    expect(s.check?.paused).toBe(true);
    s = run([{ type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: resultOf(1, 0) }], s);
    expect(s.check).toMatchObject({ finished: 1, running: null });
    expect(s.rules[0]?.result).toEqual(resultOf(1, 0));
  });

  it('ignores ruleStarted, ruleChecked and checkPaused of another check id', () => {
    const s = started();
    for (const event of [
      { type: 'ruleStarted', checkId: 7, id: 1 },
      { type: 'ruleChecked', checkId: 7, id: 1, revision: 0, result: resultOf(1, 0) },
      { type: 'checkPaused', checkId: 7, paused: true },
      { type: 'checkEnded', checkId: 7 },
    ] satisfies RulesEvent[]) {
      expect(rulesReducer(s, event)).toBe(s);
    }
  });

  it('ignores a late ruleChecked for a changed or removed rule', () => {
    const s = started();
    const changed = run([{ type: 'ruleChanged', id: 1, spec }], s);
    const late: RulesEvent = {
      type: 'ruleChecked',
      checkId: 1,
      id: 1,
      revision: 0,
      result: resultOf(1, 0),
    };
    expect(rulesReducer(changed, late)).toBe(changed);
    const removed = run([{ type: 'ruleRemoved', id: 1 }], s);
    expect(rulesReducer(removed, late)).toBe(removed);
    expect(rulesReducer(removed, { type: 'ruleStarted', checkId: 1, id: 1 })).toBe(removed);
  });

  it('ignores a ruleChecked after the Check ended', () => {
    const s = run([{ type: 'checkEnded', checkId: 1 }], started());
    expect(s.check).toBeNull();
    const late: RulesEvent = {
      type: 'ruleChecked',
      checkId: 1,
      id: 1,
      revision: 0,
      result: resultOf(1, 0),
    };
    expect(rulesReducer(s, late)).toBe(s);
  });

  it('ends a Check that is paused without a resume', () => {
    const s = run(
      [
        { type: 'checkPaused', checkId: 1, paused: true },
        { type: 'checkEnded', checkId: 1 },
      ],
      started(),
    );
    expect(s.check).toBeNull();
  });
});
