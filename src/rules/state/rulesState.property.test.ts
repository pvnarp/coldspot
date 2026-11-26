/**
 * Feature: rules-check, Property 29: Stale results are never shown
 * Validates: Requirements 3.1, 3.2, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 6.4, 6.5, 6.7, 6.8,
 * 15.1, 15.2, 15.3, 15.4, 15.5, 15.6
 *
 * Part 1 (reducer). Generator: lists of 1 to 40 events of every `RulesEvent` type, with small id,
 * check id and revision ranges so that late, repeated and foreign events are common, three
 * workbook keys plus none, and sample ids that do and do not have Bundled_Rules. Oracle: `Model`
 * below, a mutable reference written separately from the reducer. After every event the reducer's
 * state must equal the model's, and a set of named invariants must hold (no result of another rule
 * or revision, finished never above total, no rule without a workbook, unique ids).
 *
 * Part 2 (controller with a late port). A real `runCheck` reports into the real reducer. The port
 * answers its first run late. While it waits, a generated list of edits arrives (workbook
 * replaced, rule changed or removed or added, a second start). Oracle: the invariants of part 1
 * plus these facts: a changed, removed or added rule shows no result, a replaced workbook ends the
 * Check as stale with no run sent after the late one and no result kept, and no run is sent while
 * `phase` is loading.
 *
 * Limits: the reference model copies two behaviors that the design text leaves open: `checkStarted`
 * is ignored when there are no rules, and a `ruleChecked` repeated for a rule that has a result is
 * ignored (PR #50 review round 1). Part 2 uses the fake port and a fixed sheet function, not the real
 * engine, and a fixed clock. The shortest failing event list is what fast-check reports after
 * shrinking.
 */
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { CellResult } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { SAMPLE_WORKBOOKS } from '../../samples/manifest';
import type { SampleId } from '../../samples/manifest';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import { BUNDLED_RULES } from '../bundled/bundledRules';
import { buildCellIndex } from '../cellIndex';
import type { CheckDeps } from '../check/context';
import { runCheck } from '../check/runCheck';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleResult, RuleSpec } from '../types';
import { initialRulesState, rulesReducer } from './rulesState';
import type { RulesEvent, RulesState } from './rulesState';

const RUNS = 200;
const RUNS_CONTROLLER = 100;

// ---------------------------------------------------------------------------------------------
// Generators

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const probe = { min: 0, max: 3, resolution: 1 };
const specOf = (watched: string): RuleSpec => ({
  kind: 'direction',
  input: { cell: cell('A1'), probe },
  watched: cell(watched),
});
const SPECS: readonly RuleSpec[] = [specOf('B1'), specOf('C1'), specOf('D1')];

const KEYS: readonly object[] = [{}, {}, {}];
const arbKey: fc.Arbitrary<object | null> = fc.oneof(
  fc.constant<object | null>(null),
  fc.constantFrom<object | null>(...KEYS),
);
const SAMPLE_IDS: readonly SampleId[] = SAMPLE_WORKBOOKS.map((s) => s.id);
const arbSampleId: fc.Arbitrary<SampleId | undefined> = fc.oneof(
  fc.constant<SampleId | undefined>(undefined),
  fc.constantFrom<SampleId | undefined>(...SAMPLE_IDS),
);
const arbSpec: fc.Arbitrary<RuleSpec> = fc.constantFrom(...SPECS);
const arbRuleId = fc.integer({ min: 1, max: 8 });
const arbCheckId = fc.integer({ min: 1, max: 3 });
const arbRevision = fc.integer({ min: 0, max: 3 });

const resultOf = (ruleId: number, revision: number, tried: number): RuleResult => ({
  ruleId,
  revision,
  status: 'holds',
  scenariosTried: tried,
});

const arbRuleChecked: fc.Arbitrary<RulesEvent> = fc
  .record({
    checkId: arbCheckId,
    id: arbRuleId,
    revision: arbRevision,
    // Most results are the rule's own; some name another rule or revision.
    ownId: fc.boolean(),
    ownRevision: fc.boolean(),
    tried: fc.integer({ min: 0, max: 5 }),
  })
  .map(
    (r): RulesEvent => ({
      type: 'ruleChecked',
      checkId: r.checkId,
      id: r.id,
      revision: r.revision,
      result: resultOf(r.ownId ? r.id : r.id + 1, r.ownRevision ? r.revision : r.revision + 1, r.tried),
    }),
  );

const arbEvent: fc.Arbitrary<RulesEvent> = fc.oneof(
  fc
    .tuple(arbKey, arbSampleId)
    .map(([key, sampleId]): RulesEvent => (sampleId === undefined ? { type: 'workbookChanged', key } : { type: 'workbookChanged', key, sampleId })),
  { weight: 2, arbitrary: arbSpec.map((spec): RulesEvent => ({ type: 'ruleAdded', spec })) },
  fc.tuple(arbRuleId, arbSpec).map(([id, spec]): RulesEvent => ({ type: 'ruleChanged', id, spec })),
  arbRuleId.map((id): RulesEvent => ({ type: 'ruleRemoved', id })),
  { weight: 2, arbitrary: fc.constant<RulesEvent>({ type: 'checkStarted' }) },
  { weight: 2, arbitrary: fc.tuple(arbCheckId, arbRuleId).map(([checkId, id]): RulesEvent => ({ type: 'ruleStarted', checkId, id })) },
  { weight: 4, arbitrary: arbRuleChecked },
  fc.tuple(arbCheckId, fc.boolean()).map(([checkId, paused]): RulesEvent => ({ type: 'checkPaused', checkId, paused })),
  arbCheckId.map((checkId): RulesEvent => ({ type: 'checkEnded', checkId })),
);

const arbEvents: fc.Arbitrary<RulesEvent[]> = fc.array(arbEvent, { minLength: 1, maxLength: 40 });

// ---------------------------------------------------------------------------------------------
// Oracle: a mutable reference model, written from the design's "Rules state" text.

interface Item {
  id: number;
  rev: number;
  spec: RuleSpec;
  res: RuleResult | null;
}
interface Running {
  id: number;
  ids: number[];
  finished: number;
  running: number | null;
  paused: boolean;
}
interface Shape {
  rules: { id: number; revision: number; spec: RuleSpec; result: RuleResult | null }[];
  check: { id: number; ruleIds: number[]; finished: number; running: number | null; paused: boolean } | null;
  nextRuleId: number;
  nextCheckId: number;
}

class Model {
  key: object | null = null;
  list: Item[] = [];
  chk: Running | null = null;
  nextRule = 1;
  nextCheck = 1;

  private stopRunning(id: number): void {
    if (this.chk !== null && this.chk.running === id) this.chk.running = null;
  }

  apply(e: RulesEvent): void {
    switch (e.type) {
      case 'workbookChanged': {
        if (e.key === this.key) return;
        this.chk = null;
        if (e.key === null) {
          this.key = null;
          this.list = [];
          return;
        }
        this.key = e.key;
        const bundled = e.sampleId === undefined ? [] : BUNDLED_RULES.filter((b) => b.sampleId === e.sampleId);
        this.list = bundled.map((b, i) => ({ id: this.nextRule + i, rev: 0, spec: b.spec, res: null }));
        this.nextRule += bundled.length;
        return;
      }
      case 'ruleAdded':
        if (this.key === null) return;
        this.list.push({ id: this.nextRule, rev: 0, spec: e.spec, res: null });
        this.nextRule += 1;
        return;
      case 'ruleChanged': {
        const item = this.list.find((i) => i.id === e.id);
        if (item === undefined) return;
        item.rev += 1;
        item.spec = e.spec;
        item.res = null;
        this.stopRunning(e.id);
        return;
      }
      case 'ruleRemoved':
        this.list = this.list.filter((i) => i.id !== e.id);
        this.stopRunning(e.id);
        return;
      case 'checkStarted':
        if (this.key === null || this.chk !== null || this.list.length === 0) return;
        for (const i of this.list) i.res = null;
        this.chk = { id: this.nextCheck, ids: this.list.map((i) => i.id), finished: 0, running: null, paused: false };
        this.nextCheck += 1;
        return;
      case 'ruleStarted':
        if (this.chk === null || this.chk.id !== e.checkId) return;
        if (!this.list.some((i) => i.id === e.id)) return;
        this.chk.running = e.id;
        return;
      case 'ruleChecked': {
        if (this.chk === null || this.chk.id !== e.checkId) return;
        const item = this.list.find((i) => i.id === e.id);
        if (item === undefined || item.rev !== e.revision) return;
        if (!this.chk.ids.includes(e.id) || item.res !== null) return;
        if (e.result.ruleId !== e.id || e.result.revision !== e.revision) return;
        item.res = e.result;
        this.chk.finished += 1;
        this.chk.running = null;
        return;
      }
      case 'checkPaused':
        if (this.chk !== null && this.chk.id === e.checkId) this.chk.paused = e.paused;
        return;
      case 'checkEnded':
        if (this.chk !== null && this.chk.id === e.checkId) this.chk = null;
        return;
    }
  }

  shape(): Shape {
    return {
      rules: this.list.map((i) => ({ id: i.id, revision: i.rev, spec: i.spec, result: i.res })),
      check:
        this.chk === null
          ? null
          : { id: this.chk.id, ruleIds: [...this.chk.ids], finished: this.chk.finished, running: this.chk.running, paused: this.chk.paused },
      nextRuleId: this.nextRule,
      nextCheckId: this.nextCheck,
    };
  }
}

function shapeOf(state: RulesState): Shape {
  return {
    rules: state.rules.map((e) => ({ id: e.rule.id, revision: e.rule.revision, spec: e.rule.spec, result: e.result })),
    check:
      state.check === null
        ? null
        : {
            id: state.check.id,
            ruleIds: [...state.check.ruleIds],
            finished: state.check.finished,
            running: state.check.running,
            paused: state.check.paused,
          },
    nextRuleId: state.nextRuleId,
    nextCheckId: state.nextCheckId,
  };
}

/** Invariants that hold in every state, whatever the history. Named after the property's claims. */
function expectInvariants(state: RulesState): void {
  for (const e of state.rules) {
    // A result is never one of another rule or another revision.
    if (e.result !== null) {
      expect(e.result.ruleId).toBe(e.rule.id);
      expect(e.result.revision).toBe(e.rule.revision);
    }
  }
  // Ids are unique.
  const ids = state.rules.map((e) => e.rule.id);
  expect(new Set(ids).size).toBe(ids.length);
  // No rules without a workbook.
  if (state.workbookKey === null) {
    expect(state.rules).toEqual([]);
    expect(state.check).toBeNull();
  }
  // Progress is finished over total, and finished never passes total.
  if (state.check !== null) {
    expect(state.check.finished).toBeGreaterThanOrEqual(0);
    expect(state.check.finished).toBeLessThanOrEqual(state.check.ruleIds.length);
    // A running rule is one the panel can show.
    if (state.check.running !== null) expect(ids).toContain(state.check.running);
  }
}

describe('Property 29: Stale results are never shown (reducer against a reference model)', () => {
  it('equals the reference model after every event, and keeps the named invariants', () => {
    fc.assert(
      fc.property(arbEvents, (events) => {
        const model = new Model();
        let state = initialRulesState;
        for (const event of events) {
          state = rulesReducer(state, event);
          model.apply(event);
          expect(shapeOf(state)).toEqual(model.shape());
          expect(state.workbookKey).toBe(model.key);
          expectInvariants(state);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('a second start while a Check runs is ignored, and a start clears every old result first', () => {
    fc.assert(
      fc.property(arbEvents, (events) => {
        let state = initialRulesState;
        for (const event of events) {
          const next = rulesReducer(state, event);
          if (event.type === 'checkStarted' && state.check !== null) expect(next).toBe(state);
          if (event.type === 'checkStarted' && state.check === null && next !== state) {
            expect(next.rules.every((e) => e.result === null)).toBe(true);
            expect(next.check?.finished).toBe(0);
          }
          if (event.type === 'ruleAdded' && state.workbookKey === null) expect(next).toBe(state);
          if (event.type === 'workbookChanged' && event.key !== null && event.key !== state.workbookKey) {
            // A file open (no sample id) adds no Bundled_Rule.
            if (event.sampleId === undefined) expect(next.rules).toEqual([]);
            expect(next.rules.every((e) => e.result === null)).toBe(true);
          }
          state = next;
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('lists Bundled_Rules first, in table order, then added rules in the order added', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SAMPLE_IDS), fc.array(arbSpec, { maxLength: 5 }), (sampleId, specs) => {
        let state = rulesReducer(initialRulesState, { type: 'workbookChanged', key: KEYS[0] ?? {}, sampleId });
        for (const spec of specs) state = rulesReducer(state, { type: 'ruleAdded', spec });
        const bundled = BUNDLED_RULES.filter((b) => b.sampleId === sampleId).map((b) => b.spec);
        expect(state.rules.map((e) => e.rule.spec)).toEqual([...bundled, ...specs]);
        // Any rule, bundled or not, can be changed and removed.
        for (const e of state.rules) {
          const changed = rulesReducer(state, { type: 'ruleChanged', id: e.rule.id, spec: SPECS[0] ?? e.rule.spec });
          expect(changed.rules.find((x) => x.rule.id === e.rule.id)?.rule.revision).toBe(e.rule.revision + 1);
          const removed = rulesReducer(state, { type: 'ruleRemoved', id: e.rule.id });
          expect(removed.rules.some((x) => x.rule.id === e.rule.id)).toBe(false);
        }
      }),
      { numRuns: RUNS },
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Part 2: the controller reports into the reducer, and the port answers late.

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const model: WorkbookModel = {
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('A1', 5),
        { address: 'B1', kind: 'formula', formula: 'A1*2' },
        { address: 'C1', kind: 'formula', formula: 'A1*3' },
        { address: 'D1', kind: 'formula', formula: 'A1*4' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};
const index = buildCellIndex(model);
const value = (n: number): CellResult => ({ kind: 'value', value: n });
const fn = { rows: [], otherwise: [value(10)] };

type Edit =
  | { kind: 'replace'; to: 'none' | 'other' }
  | { kind: 'change'; id: number }
  | { kind: 'remove'; id: number }
  | { kind: 'add' }
  | { kind: 'start' }
  | { kind: 'sameKey' };

const arbEdit: fc.Arbitrary<Edit> = fc.oneof(
  fc.constantFrom<Edit>({ kind: 'replace', to: 'none' }, { kind: 'replace', to: 'other' }),
  fc.integer({ min: 1, max: 3 }).map((id): Edit => ({ kind: 'change', id })),
  fc.integer({ min: 1, max: 3 }).map((id): Edit => ({ kind: 'remove', id })),
  fc.constant<Edit>({ kind: 'add' }),
  fc.constant<Edit>({ kind: 'start' }),
  fc.constant<Edit>({ kind: 'sameKey' }),
);

function editEvent(edit: Edit, original: object, other: object): RulesEvent {
  switch (edit.kind) {
    case 'replace':
      return { type: 'workbookChanged', key: edit.to === 'none' ? null : other };
    case 'change':
      return { type: 'ruleChanged', id: edit.id, spec: SPECS[1] ?? specOf('C1') };
    case 'remove':
      return { type: 'ruleRemoved', id: edit.id };
    case 'add':
      return { type: 'ruleAdded', spec: SPECS[2] ?? specOf('D1') };
    case 'start':
      return { type: 'checkStarted' };
    case 'sameKey':
      return { type: 'workbookChanged', key: original };
  }
}

describe('Property 29: Stale results are never shown (controller with a late port)', () => {
  it('shows no result of an edited, removed, added or replaced rule, and sends nothing after a replace', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(arbEdit, { maxLength: 6 }), async (edits) => {
        const original = {};
        const other = {};
        let state: RulesState = initialRulesState;
        const dispatch = (e: RulesEvent): void => {
          state = rulesReducer(state, e);
        };
        dispatch({ type: 'workbookChanged', key: original });
        for (const spec of SPECS) dispatch({ type: 'ruleAdded', spec });
        dispatch({ type: 'checkStarted' });
        const rules: Rule[] = state.rules.map((e) => e.rule);
        const checkId = state.check?.id ?? -1;

        const port = new FakeScenarioPort({ fn, lateAt: 1 });
        const deps: CheckDeps = {
          port,
          index,
          config: defaultCheckConfig,
          clock: () => 0,
          yieldToPage: () => Promise.resolve(),
          untilNotLoading: () => Promise.resolve(),
          isLoading: () => false,
          isCurrent: (id, revision) => state.rules.some((e) => e.rule.id === id && e.rule.revision === revision),
          isCheckCurrent: () => state.check?.id === checkId && state.workbookKey === original,
          report: dispatch,
          checkId,
        };
        const pending = runCheck(deps, rules);
        await vi.waitFor(() => expect(port.log).toHaveLength(1));

        for (const edit of edits) dispatch(editEvent(edit, original, other));
        port.release();
        const end = await pending;

        expectInvariants(state);
        const replaced = state.workbookKey !== original;
        if (replaced) {
          expect(end).toBe('stale');
          expect(state.rules.every((e) => e.result === null)).toBe(true);
          expect(port.log).toHaveLength(1);
        }
        const anyOriginalLeft = state.rules.some((e) => e.rule.id <= 3 && e.rule.revision === 0);
        if (!anyOriginalLeft) expect(port.log).toHaveLength(1);
        for (const e of state.rules) {
          // Changed, added and (by absence) removed rules show no result of the old Check.
          if (e.rule.id > 3 || e.rule.revision > 0) expect(e.result).toBeNull();
        }
      }),
      { numRuns: RUNS_CONTROLLER },
    );
  });

  it('sends no run while a file opens, and none after the open replaced the workbook', async () => {
    await fc.assert(
      fc.asyncProperty(fc.boolean(), async (replacedByOpen) => {
        const original = {};
        let state: RulesState = initialRulesState;
        const dispatch = (e: RulesEvent): void => {
          state = rulesReducer(state, e);
        };
        dispatch({ type: 'workbookChanged', key: original });
        for (const spec of SPECS) dispatch({ type: 'ruleAdded', spec });
        dispatch({ type: 'checkStarted' });
        const rules: Rule[] = state.rules.map((e) => e.rule);
        const checkId = state.check?.id ?? -1;

        let loading = true;
        let openGate: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
          openGate = resolve;
        });
        const port = new FakeScenarioPort({ fn });
        const deps: CheckDeps = {
          port,
          index,
          config: defaultCheckConfig,
          clock: () => 0,
          yieldToPage: () => Promise.resolve(),
          untilNotLoading: () => gate,
          isLoading: () => loading,
          isCurrent: (id, revision) => state.rules.some((e) => e.rule.id === id && e.rule.revision === revision),
          isCheckCurrent: () => state.check?.id === checkId && state.workbookKey === original,
          report: dispatch,
          checkId,
        };
        const pending = runCheck(deps, rules);
        await vi.waitFor(() => expect(state.check?.paused).toBe(true));
        expect(port.log).toHaveLength(0);

        if (replacedByOpen) dispatch({ type: 'workbookChanged', key: {} });
        loading = false;
        openGate();
        const end = await pending;

        expectInvariants(state);
        if (replacedByOpen) {
          expect(end).toBe('stale');
          expect(port.log).toHaveLength(0);
          expect(state.rules).toEqual([]);
        } else {
          expect(end).toBe('finished');
          expect(state.rules.every((e) => e.result !== null)).toBe(true);
        }
      }),
      { numRuns: RUNS_CONTROLLER },
    );
  });
});
