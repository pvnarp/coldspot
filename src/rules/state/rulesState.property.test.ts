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
 * PR #64 review round 1 (blocking 2 and 3) adds: the model drops a changed or removed rule from the
 * running Check, as the fixed reducer does; a pinned event list for that bug and a generator whose
 * reports match the current state; and, for the controller, the surviving rules and their results
 * after a stale answer, a pause that starts mid-Check, a replacement Check beside the old pending
 * reply, and an engine failure after earlier results.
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
import type { FakeScenarioPortOptions } from '../../testing/fakeScenarioPort';
import { BUNDLED_RULES } from '../bundled/bundledRules';
import { buildCellIndex } from '../cellIndex';
import type { CheckDeps, CheckEnd } from '../check/context';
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

// PR #64 review round 1, blocking 2. The exact list that made `finished` pass the number of rules:
// a counted result, an edit, then a report for the new revision under the same Check.
const PINNED_REPORT_AFTER_EDIT: RulesEvent[] = [
  { type: 'workbookChanged', key: KEYS[0] ?? {} },
  { type: 'ruleAdded', spec: SPECS[0] ?? specOf('B1') },
  { type: 'checkStarted' },
  { type: 'ruleChecked', checkId: 1, id: 1, revision: 0, result: resultOf(1, 0, 3) },
  { type: 'ruleChanged', id: 1, spec: SPECS[1] ?? specOf('C1') },
  { type: 'ruleChecked', checkId: 1, id: 1, revision: 1, result: resultOf(1, 1, 3) },
];

// Events read against the current state, so that reports for the running Check and the rule's
// current revision are common rather than a lucky guess (PR #64 review round 1, blocking 2).
type Intent =
  | { kind: 'raw'; event: RulesEvent }
  | { kind: 'reportOwn'; pick: number; tried: number }
  | { kind: 'startOwn'; pick: number }
  | { kind: 'changeOwn'; pick: number; spec: RuleSpec }
  | { kind: 'removeOwn'; pick: number };

const arbPick = fc.nat({ max: 7 });
const arbIntent: fc.Arbitrary<Intent> = fc.oneof(
  { weight: 3, arbitrary: arbEvent.map((event): Intent => ({ kind: 'raw', event })) },
  { weight: 4, arbitrary: fc.tuple(arbPick, fc.nat({ max: 5 })).map(([pick, tried]): Intent => ({ kind: 'reportOwn', pick, tried })) },
  { weight: 1, arbitrary: arbPick.map((pick): Intent => ({ kind: 'startOwn', pick })) },
  { weight: 2, arbitrary: fc.tuple(arbPick, arbSpec).map(([pick, spec]): Intent => ({ kind: 'changeOwn', pick, spec })) },
  { weight: 1, arbitrary: arbPick.map((pick): Intent => ({ kind: 'removeOwn', pick })) },
  { weight: 1, arbitrary: fc.constant<Intent>({ kind: 'raw', event: { type: 'checkStarted' } }) },
);

/** A workbook open, then one to three rules added, and most often a Check started. */
const arbOpened: fc.Arbitrary<RulesEvent[]> = fc
  .tuple(fc.constantFrom(...KEYS), fc.array(arbSpec, { minLength: 1, maxLength: 3 }), fc.nat({ max: 4 }))
  .map(([key, specs, start]): RulesEvent[] => [
    { type: 'workbookChanged', key },
    ...specs.map((spec): RulesEvent => ({ type: 'ruleAdded', spec })),
    ...(start > 0 ? [{ type: 'checkStarted' } satisfies RulesEvent] : []),
  ]);

function resolveIntent(intent: Intent, state: RulesState): RulesEvent {
  if (intent.kind === 'raw') return intent.event;
  const entry = state.rules.length === 0 ? undefined : state.rules[intent.pick % state.rules.length];
  if (entry === undefined) return { type: 'checkStarted' };
  const { id, revision } = entry.rule;
  const checkId = state.check?.id ?? state.nextCheckId - 1;
  switch (intent.kind) {
    case 'reportOwn':
      return { type: 'ruleChecked', checkId, id, revision, result: resultOf(id, revision, intent.tried) };
    case 'startOwn':
      return { type: 'ruleStarted', checkId, id };
    case 'changeOwn':
      return { type: 'ruleChanged', id, spec: intent.spec };
    case 'removeOwn':
      return { type: 'ruleRemoved', id };
  }
}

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
  /**
   * Each rule of the Check with its revision when the Check started. Progress is derived from it
   * and from the results present, not kept by the same filter and decrement as the reducer (PR #64
   * review round 2, blocking 1): a rule is in the Check while it is present at its start revision,
   * and finished when it also has a result.
   */
  start: Map<number, number>;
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

  // Requirement 15, criterion 2: a rule changed or removed during a Check leaves it, with its
  // counted result (PR #64 review round 1, blocking 2). Derived, see `Running.start`.
  private members(): Item[] {
    const chk = this.chk;
    if (chk === null) return [];
    return [...chk.start].flatMap(([id, rev]) => this.list.filter((i) => i.id === id && i.rev === rev));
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
        this.chk = { id: this.nextCheck, start: new Map(this.list.map((i) => [i.id, i.rev])), running: null, paused: false };
        this.nextCheck += 1;
        return;
      case 'ruleStarted':
        if (this.chk === null || this.chk.id !== e.checkId) return;
        if (!this.members().some((i) => i.id === e.id)) return;
        this.chk.running = e.id;
        return;
      case 'ruleChecked': {
        if (this.chk === null || this.chk.id !== e.checkId) return;
        const item = this.list.find((i) => i.id === e.id);
        if (item === undefined || item.rev !== e.revision) return;
        if (!this.members().includes(item) || item.res !== null) return;
        if (e.result.ruleId !== e.id || e.result.revision !== e.revision) return;
        item.res = e.result;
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
          : {
              id: this.chk.id,
              ruleIds: this.members().map((i) => i.id),
              finished: this.members().filter((i) => i.res !== null).length,
              running: this.chk.running,
              paused: this.chk.paused,
            },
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
    // A running rule is one the panel can show, and one of the Check (PR #64 review round 2,
    // blocking 1).
    if (state.check.running !== null) {
      expect(ids).toContain(state.check.running);
      expect(state.check.ruleIds).toContain(state.check.running);
    }
    // Every rule of the Check is present, and finished counts exactly its rules with a result.
    for (const id of state.check.ruleIds) expect(ids).toContain(id);
    const members = state.rules.filter((e) => state.check?.ruleIds.includes(e.rule.id) === true);
    expect(state.check.finished).toBe(members.filter((e) => e.result !== null).length);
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
      { numRuns: RUNS, examples: [[PINNED_REPORT_AFTER_EDIT]] },
    );
  });

  it('equals the model when reports name the current Check, rule and revision', () => {
    fc.assert(
      fc.property(arbOpened, fc.array(arbIntent, { minLength: 1, maxLength: 40 }), (opening, intents) => {
        const model = new Model();
        let state = initialRulesState;
        // Opens a workbook with rules first, so that most intents are events the reducer accepts
        // (PR #64 review round 2, should fix 6).
        for (const event of opening) {
          state = rulesReducer(state, event);
          model.apply(event);
        }
        for (const intent of intents) {
          const event = resolveIntent(intent, state);
          state = rulesReducer(state, event);
          model.apply(event);
          expect(shapeOf(state)).toEqual(model.shape());
          expectInvariants(state);
        }
      }),
      { numRuns: RUNS, examples: [[[], PINNED_REPORT_AFTER_EDIT.map((event): Intent => ({ kind: 'raw', event }))]] },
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
        let deps: CheckDeps = {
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
        // The Check as it stood right before it ended (PR #64 review round 1, blocking 3).
        let lastCheck = null as RulesState['check'];
        deps = { ...deps, report: (e) => {
          if (e.type === 'checkEnded' && state.check?.id === checkId) lastCheck = state.check;
          dispatch(e);
        } };
        const pending = runCheck(deps, rules);
        await vi.waitFor(() => expect(port.log).toHaveLength(1));

        for (const edit of edits) dispatch(editEvent(edit, original, other));
        port.release();
        const end = await pending;

        expectInvariants(state);
        // PR #64 review round 1, blocking 3. Without a replace, the Check goes on with every rule
        // that was not changed or removed, and each of them shows its own result; a stale answer for
        // an edited rule never ends the Check.
        const anyReplace = edits.some((e) => e.kind === 'replace');
        if (!anyReplace) {
          const survivors = state.rules.filter((e) => e.rule.id <= 3 && e.rule.revision === 0).map((e) => e.rule.id);
          expect(end).toBe('finished');
          expect(lastCheck).toMatchObject({ ruleIds: survivors, finished: survivors.length });
          for (const id of survivors) {
            const result = state.rules.find((e) => e.rule.id === id)?.result;
            expect(result).not.toBeNull();
            expect(result?.ruleId).toBe(id);
            // The port answers every output with one number, so every survivor Holds (PR #64
            // review round 2, should fix 1).
            expect(result?.status).toBe('holds');
          }
        }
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

// ---------------------------------------------------------------------------------------------
// Part 3 (PR #64 review round 1, blocking 3): a pause that starts mid-Check, a replacement Check
// beside the old pending reply, and an engine failure after earlier results.

/** One store that every Check of a case reports into, as the app has one. */
interface Store {
  state: RulesState;
}

interface Live {
  loading: boolean;
  gate: Promise<void>;
}

interface Harness {
  port: FakeScenarioPort;
  pending: Promise<CheckEnd>;
  /** Runs posted to the port while `loading` was true. */
  postedWhileLoading: () => number;
  /** The Check as it stood right before its `checkEnded`, or null when it never ended. */
  lastCheck: () => RulesState['check'];
  /** The port's run count when each rule's result was reported. */
  reportedAt: ReadonlyMap<number, number>;
}

const dispatchTo = (store: Store, e: RulesEvent): void => {
  store.state = rulesReducer(store.state, e);
};

/** Adds the three SPECS to the store's workbook, starts a Check and runs it into the store. */
function startHarness(store: Store, key: object, options: FakeScenarioPortOptions, live: Live): Harness {
  for (const spec of SPECS) dispatchTo(store, { type: 'ruleAdded', spec });
  dispatchTo(store, { type: 'checkStarted' });
  const rules: Rule[] = store.state.rules.filter((e) => store.state.check?.ruleIds.includes(e.rule.id)).map((e) => e.rule);
  const checkId = store.state.check?.id ?? -1;
  const port = new FakeScenarioPort(options);
  let whileLoading = 0;
  let lastCheck = null as RulesState['check'];
  const reportedAt = new Map<number, number>();
  const deps: CheckDeps = {
    port: {
      run: (request) => {
        if (live.loading) whileLoading += 1;
        return port.run(request);
      },
    },
    index,
    config: defaultCheckConfig,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => live.gate,
    isLoading: () => live.loading,
    isCurrent: (id, revision) => store.state.rules.some((e) => e.rule.id === id && e.rule.revision === revision),
    isCheckCurrent: () => store.state.check?.id === checkId && store.state.workbookKey === key,
    report: (e) => {
      if (e.type === 'checkEnded' && store.state.check?.id === checkId) lastCheck = store.state.check;
      if (e.type === 'ruleChecked') reportedAt.set(e.id, port.log.length);
      dispatchTo(store, e);
    },
    checkId,
  };
  const pending = runCheck(deps, rules);
  return { port, pending, postedWhileLoading: () => whileLoading, lastCheck: () => lastCheck, reportedAt };
}

/** Polls often: each case waits on a few microtasks only. */
// The deadline only matters on failure: each wait settles after microtasks, with no timer, but a
// loaded container can delay the polling timer itself, so it is wide (PR #64 review round 2).
const FAST = { interval: 1, timeout: 15_000 };

const ready = (): Live => ({ loading: false, gate: Promise.resolve() });

function freshStore(key: object): Store {
  const store: Store = { state: initialRulesState };
  dispatchTo(store, { type: 'workbookChanged', key });
  return store;
}

/** A Check with no fault: the run count at each rule's report, each rule's result, and the total. */
async function dryRun(): Promise<{ boundaries: number[]; results: (RuleResult | null)[]; total: number }> {
  const key = {};
  const store = freshStore(key);
  const h = startHarness(store, key, { fn }, ready());
  await h.pending;
  return {
    boundaries: store.state.rules.map((e) => h.reportedAt.get(e.rule.id) ?? Infinity),
    results: store.state.rules.map((e) => e.result),
    total: h.port.log.length,
  };
}

const cannotTest: CellResult = { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] };

describe('Property 29: Stale results are never shown (PR #64 review round 1, blocking 3)', () => {
  it('a pause that starts mid-Check sends nothing while the file opens', async () => {
    const { total } = await dryRun();
    expect(total).toBeGreaterThan(1);
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: total - 1 }), fc.boolean(), async (holdAt, replacedByOpen) => {
        let openGate: () => void = () => undefined;
        const live: Live = {
          loading: false,
          gate: new Promise<void>((resolve) => {
            openGate = resolve;
          }),
        };
        const key = {};
        const store = freshStore(key);
        const h = startHarness(store, key, { fn, lateAt: holdAt }, live);
        await vi.waitFor(() => expect(h.port.log).toHaveLength(holdAt), FAST);
        expect(store.state.check?.paused).toBe(false);

        // The open starts while a run is in flight; that run finishes on the old workbook.
        live.loading = true;
        h.port.release();
        await vi.waitFor(() => expect(store.state.check?.paused).toBe(true), FAST);
        expect(h.port.log).toHaveLength(holdAt);

        if (replacedByOpen) dispatchTo(store, { type: 'workbookChanged', key: {} });
        live.loading = false;
        openGate();
        const end = await h.pending;

        expectInvariants(store.state);
        expect(h.postedWhileLoading()).toBe(0);
        if (replacedByOpen) {
          expect(end).toBe('stale');
          expect(h.port.log).toHaveLength(holdAt);
          expect(store.state.rules).toEqual([]);
        } else {
          // A rejected or partial open keeps the workbook, and the Check goes on unchanged.
          expect(end).toBe('finished');
          expect(h.port.log).toHaveLength(total);
          expect(h.lastCheck()).toMatchObject({ ruleIds: [1, 2, 3], finished: 3, paused: false });
          expect(store.state.rules.every((e) => e.result !== null)).toBe(true);
        }
      }),
      { numRuns: RUNS_CONTROLLER },
    );
  });

  it('a replacement Check is not touched by the old Check, whose reply arrives before, during or after it', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('before', 'during', 'after'), async (when) => {
        const original = {};
        const store = freshStore(original);
        // The old Check's port answers every output with a cannot-test result, so an old answer
        // that reached the new Check would show as Can't test.
        const old = startHarness(store, original, { fn: { rows: [], otherwise: [cannotTest] }, lateAt: 1 }, ready());
        await vi.waitFor(() => expect(old.port.log).toHaveLength(1), FAST);
        const other = {};
        dispatchTo(store, { type: 'workbookChanged', key: other });

        if (when === 'before') {
          // The old Check runs to its end before the replacement starts (PR #64 review round 2,
          // should fix 1).
          old.port.release();
          await old.pending;
        }
        const next = startHarness(store, other, when === 'during' ? { fn, lateAt: 1 } : { fn }, ready());
        if (when === 'during') {
          await vi.waitFor(() => expect(next.port.log).toHaveLength(1), FAST);
          old.port.release();
          await old.pending;
          next.port.release();
        }
        const endNew = await next.pending;
        if (when === 'after') old.port.release();
        const endOld = await old.pending;

        expect(endOld).toBe('stale');
        expect(old.port.log).toHaveLength(1);
        expect(endNew).toBe('finished');
        expectInvariants(store.state);
        expect(store.state.rules.map((e) => e.rule.id)).toEqual([4, 5, 6]);
        expect(next.lastCheck()).toMatchObject({ ruleIds: [4, 5, 6], finished: 3 });
        for (const e of store.state.rules) {
          expect(e.result?.ruleId).toBe(e.rule.id);
          expect(e.result?.status).not.toBe('cantTest');
          expect(e.result?.status).toBe('holds');
        }
      }),
      { numRuns: RUNS_CONTROLLER },
    );
  });

  it('an engine failure after earlier results ends the Check at once, and the app then clears every rule', async () => {
    // The expected runs and results are worked out here, not taken from a fault-free runCheck
    // (PR #64 follow-up). Each of the three Direction rules probes A1 (load 5) over 0 to 3 in steps
    // of 1, so its grid is 0, 1, 2, 3 and 5 (Requirement 7, criterion 6): the Baseline_Run at the
    // load value and one Probe at each of 0, 1, 2 and 3, five runs. The sheet answers 10 for every
    // run, so no scenario breaks a rule and each holds with Scenarios_Tried 5 (Requirement 12,
    // criterion 2). The rules run in order, so rule i has reported after 5 * (i + 1) runs.
    const RUNS_PER_RULE = 5;
    const total = RUNS_PER_RULE * SPECS.length;
    const boundaries = SPECS.map((_, i) => RUNS_PER_RULE * (i + 1));
    const first = RUNS_PER_RULE;
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: first + 1, max: total }), async (failAt) => {
        const key = {};
        const store = freshStore(key);
        const h = startHarness(store, key, { fn, engineFailAt: failAt }, ready());
        // The rules as they stood when the Check started, so a dropped entry fails (PR #78 review,
        // should fix 2).
        const before = store.state.rules.map((e) => ({ id: e.rule.id, revision: e.rule.revision }));
        expect(before).toHaveLength(SPECS.length);
        const end = await h.pending;

        expect(end).toBe('engineFailed');
        expect(h.port.log).toHaveLength(failAt);
        expect(store.state.check).toBeNull();
        expectInvariants(store.state);
        expect(store.state.rules.map((e) => ({ id: e.rule.id, revision: e.rule.revision }))).toStrictEqual(before);
        before.forEach(({ id, revision }, i) => {
          // A rule that finished before the failing run holds with 5 tried; the failing rule and the
          // rules after it report nothing.
          const done = (boundaries[i] ?? Infinity) < failAt;
          const holds: RuleResult = { ruleId: id, revision, status: 'holds', scenariosTried: RUNS_PER_RULE };
          expect(store.state.rules[i]?.result).toStrictEqual(done ? holds : null);
        });
        expect(store.state.rules[0]?.result?.status).toBe('holds');
        // The app answers an engine failure by dropping the workbook (Requirement 15, criteria 4
        // and 5): no rule and no partial result remain.
        dispatchTo(store, { type: 'workbookChanged', key: null });
        expect(store.state.rules).toEqual([]);
        expect(store.state.check).toBeNull();
      }),
      { numRuns: RUNS_CONTROLLER },
    );
  });
});
