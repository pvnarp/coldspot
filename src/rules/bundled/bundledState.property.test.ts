/**
 * Feature: rules-check, Property 32: Bundled rules validate and carry their status
 * Validates: Requirements 5.1, 5.2, 5.4, 5.5, 5.6, 5.7, 18.1, 18.3
 *
 * Generators: sequences of `workbookChanged` events (a pool of workbook keys, with or without a
 * sample id, so files and samples are both inputs); the table entries; `arbRule` for a cell index
 * and `arbSheetFunction` for the sheet answers of a Check.
 *
 * Oracles (structural, written in this file):
 * - state: a small model that keeps a key and, for a new key, the table entries whose `sampleId`
 *   matches, in table order. A file, a repeated key and no key add or keep nothing new.
 * - check: the same spec run as a bundled rule and as an ordinary added rule gives equal events.
 * - expectedStatus: the table is cloned, deep-frozen, and every `expectedStatus` is replaced by a
 *   getter that throws. The reducer and `runCheck` run against that table through `vi.doMock` and
 *   must give the same final state as with the real table.
 * - the table is exactly the four entries.
 *
 * - binding-valid check (PR #64 review round 1, blocking 1): a hand-built workbook holds every cell
 *   the four specs name (Tracker!B19:B21 and M21, Deals!B13 and Statement!C8), so each bundled rule
 *   passes `validateBinding` and its Check sends requests. Every `expectedStatus` getter read is
 *   counted, so a read whose exception is caught still fails the property.
 *
 * - coverage (PR #64 review round 2, should fix 6): each binding-valid property carries one fixed
 *   example per bundled sample id, so all four are run on every seed, not only by chance.
 * - a pay drop (round 2, closed blocking 1 limit): the generated sheet functions name only Sheet1
 *   and Sheet2, so they never answer on Deals!B13. A port double in this file answers Statement!C8
 *   with a pay that falls as Deals!B13 rises, so both planted rules reach Broken, bundled and
 *   ordinary alike and with the poisoned table.
 *
 * Limits: the generated-index cases still mostly end Not_Run; the binding-valid cases use one
 * hand-built workbook and function or port doubles, not the real sample sheets. Running
 * `validateBinding` against the real sample sheets is task 27.3 and is not covered here.
 */
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { SAMPLE_WORKBOOKS, type SampleId } from '../../samples/manifest';
import { arbRule, arbSheetFunction } from '../../testing/arbRules';
import { FakeScenarioPort, type SheetFunction } from '../../testing/fakeScenarioPort';
import { validateBinding } from '../binding/validate';
import { buildCellIndex, type CellIndex } from '../cellIndex';
import type { CheckDeps, CheckEvent, PortResult, ScenarioPort } from '../check/context';
import { runCheck } from '../check/runCheck';
import {
  initialRulesState,
  rulesReducer,
  type RulesEvent,
  type RulesState,
} from '../state/rulesState';
import { defaultCheckConfig, type Rule, type RuleSpec } from '../types';
import { BUNDLED_RULES, PRESET_RULES, type BundledRuleEntry } from './bundledRules';

const RUNS = { numRuns: 100 } as const;
const SAMPLE_IDS: SampleId[] = SAMPLE_WORKBOOKS.map((s) => s.id);

const EXPECTED_TABLE: ReadonlyArray<readonly [SampleId, string]> = [
  ['commission-ai-built', 'broken'],
  ['commission-correct', 'holds'],
  ['planted-more-sales-less-pay', 'broken'],
  ['planted-clean', 'holds'],
];

const POOL: object[] = [{}, {}, {}];

// A workbook that holds every cell the bundled specs name, so each passes binding validation and
// its Check reaches the engine port (PR #64 review round 1, blocking 1).
const num = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});
const formula = (address: string, text: string): CellModel => ({ address, kind: 'formula', formula: text });
const VALID_MODEL: WorkbookModel = {
  fileName: 'bundled-valid.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Tracker',
      visibility: 'visible',
      cells: [num('B19', 15_000_000), num('B20', 0), num('B21', 0), formula('M21', 'SUM(B19:B21)*0.1')],
    },
    { name: 'Deals', visibility: 'visible', cells: [num('B13', 1000)] },
    { name: 'Statement', visibility: 'visible', cells: [formula('C8', 'Deals!B13*0.1')] },
  ],
  names: [],
  externalLinks: [],
};
const VALID_INDEX: CellIndex = buildCellIndex(VALID_MODEL);
const BUNDLED_SAMPLE_IDS: SampleId[] = BUNDLED_RULES.map((b) => b.sampleId);
const PLANTED_SAMPLE_IDS: SampleId[] = ['planted-more-sales-less-pay', 'planted-clean'];

// One fixed example per bundled sample id, so every id runs on every seed (PR #64 review round 2,
// should fix 6).
const CONSTANT_FN: SheetFunction = { rows: [], otherwise: [{ kind: 'value', value: 1 }] };
const SPREAD_RUNS = {
  ...RUNS,
  examples: BUNDLED_SAMPLE_IDS.map((id): [SheetFunction, SampleId] => [CONSTANT_FN, id]),
};

/**
 * A port double whose pay at Statement!C8 falls as Deals!B13 rises; every other output is 0. The
 * generated sheet functions cannot answer on Deals!B13 (PR #64 review round 2, closed blocking 1).
 */
class PayDropPort implements ScenarioPort {
  readonly log: ScenarioRequest[] = [];

  run(request: ScenarioRequest): Promise<PortResult> {
    this.log.push(structuredClone(request));
    const assigned = request.inputs.find((a) => a.sheet === 'Deals' && a.address === 'B13')?.value;
    const deal = typeof assigned === 'number' ? assigned : 1000;
    const results = request.outputs.map(
      (o): CellResult => ({
        kind: 'value',
        value: o.sheet === 'Statement' && o.address === 'C8' ? 1_000_000 - deal : 0,
      }),
    );
    return Promise.resolve({ kind: 'outcome', outcome: { results, runDurationMs: 0 } });
  }
}

const arbWorkbookEvent: fc.Arbitrary<RulesEvent> = fc.oneof(
  fc.record({
    type: fc.constant('workbookChanged' as const),
    key: fc.constantFrom(...POOL),
    sampleId: fc.constantFrom(...SAMPLE_IDS),
  }),
  fc.record({ type: fc.constant('workbookChanged' as const), key: fc.constantFrom(...POOL) }),
  fc.record({ type: fc.constant('workbookChanged' as const), key: fc.constant(null) }),
);

function specsOf(state: RulesState): RuleSpec[] {
  return state.rules.map((e) => e.rule.spec);
}

function tableSpecsFor(sampleId: SampleId | undefined): RuleSpec[] {
  if (sampleId === undefined) return [];
  return PRESET_RULES.filter((b) => b.sampleId === sampleId).map((b) => b.spec);
}

describe('Property 32: bundled rules validate and carry their status', () => {
  it('adds entries only for a newly loaded sample, in bundled order, never for a file', () => {
    fc.assert(
      fc.property(fc.array(arbWorkbookEvent, { minLength: 1, maxLength: 12 }), (events) => {
        let state = initialRulesState;
        let key: object | null = null;
        let expected: RuleSpec[] = [];
        let lastId = 0;
        for (const event of events) {
          state = rulesReducer(state, event);
          if (event.type === 'workbookChanged' && event.key !== key) {
            key = event.key;
            expected = event.key === null ? [] : tableSpecsFor(event.sampleId);
            // A file (no sample id) adds nothing, even when the same bytes were a sample before.
            if (event.sampleId === undefined) expect(state.rules).toEqual([]);
            for (const entry of state.rules) {
              expect(entry.result).toBeNull();
              expect(entry.rule.revision).toBe(0);
              expect(entry.rule.id).toBeGreaterThan(lastId);
              lastId = entry.rule.id;
            }
          }
          expect(specsOf(state)).toEqual(expected);
          expect(state.workbookKey).toBe(key);
        }
      }),
      RUNS,
    );
  });

  it('a repeated key keeps the rules and adds no second set of bundled rules', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SAMPLE_IDS), fc.constantFrom(...SAMPLE_IDS), (first, second) => {
        const key = {};
        const once = rulesReducer(initialRulesState, { type: 'workbookChanged', key, sampleId: first });
        const again = rulesReducer(once, { type: 'workbookChanged', key, sampleId: second });
        expect(again).toBe(once);
      }),
      RUNS,
    );
  });

  it('the table is exactly the four entries with their ids and Expected_Statuses', () => {
    fc.assert(
      fc.property(fc.constantFrom(...EXPECTED_TABLE), ([id, status]) => {
        expect(BUNDLED_RULES).toHaveLength(4);
        expect(BUNDLED_RULES.map((b) => [b.sampleId, b.expectedStatus])).toEqual(EXPECTED_TABLE);
        const matches = BUNDLED_RULES.filter((b) => b.sampleId === id);
        expect(matches).toHaveLength(1);
        expect(matches[0]?.expectedStatus).toBe(status);
      }),
      RUNS,
    );
  });

  it('every bundled spec passes binding validation on the hand-built workbook', () => {
    for (const entry of BUNDLED_RULES) {
      const result = validateBinding(entry.spec, VALID_INDEX);
      expect(result.ok ? 'ok' : result.issues).toBe('ok');
    }
  });

  it('a binding-valid bundled rule is checked like an ordinary rule with its own equal spec', async () => {
    const seen = new Set<SampleId>();
    await fc.assert(
      fc.asyncProperty(arbSheetFunction, fc.constantFrom(...BUNDLED_SAMPLE_IDS), async (fn, sampleId) => {
        seen.add(sampleId);
        const bundled = rulesReducer(initialRulesState, { type: 'workbookChanged', key: {}, sampleId });
        const entry = bundled.rules[0];
        if (entry === undefined) throw new Error('no bundled rule');
        // The ordinary rule gets its own copy, so a check keyed on the spec object cannot match both.
        let ordinary = rulesReducer(initialRulesState, { type: 'workbookChanged', key: {} });
        ordinary = rulesReducer(ordinary, { type: 'ruleAdded', spec: structuredClone(entry.rule.spec) });
        const ordinaryRule = ordinary.rules[0]?.rule;
        if (ordinaryRule === undefined) throw new Error('no ordinary rule');
        expect(ordinaryRule.spec).not.toBe(entry.rule.spec);
        expect(ordinaryRule).toEqual(entry.rule);

        const a = await checkRun(VALID_INDEX, fn, [entry.rule]);
        const b = await checkRun(VALID_INDEX, fn, [ordinaryRule]);
        // The binding is valid, so the Check reached the engine port.
        expect(a.requests.length).toBeGreaterThan(0);
        expect(b.requests).toEqual(a.requests);
        expect(b.events).toEqual(a.events);
        const checked = a.events.find((e) => e.type === 'ruleChecked');
        if (checked?.type !== 'ruleChecked') throw new Error('no ruleChecked event');
        expect(checked.result.notRun?.issues).toBeUndefined();
      }),
      SPREAD_RUNS,
    );
    expect([...seen].sort()).toEqual([...BUNDLED_SAMPLE_IDS].sort());

    // A pay that falls as the deal rises: each planted rule is Broken, bundled and ordinary alike.
    for (const sampleId of PLANTED_SAMPLE_IDS) {
      const bundled = rulesReducer(initialRulesState, { type: 'workbookChanged', key: {}, sampleId });
      const entry = bundled.rules[0];
      if (entry === undefined) throw new Error('no bundled rule');
      let ordinary = rulesReducer(initialRulesState, { type: 'workbookChanged', key: {} });
      ordinary = rulesReducer(ordinary, { type: 'ruleAdded', spec: structuredClone(entry.rule.spec) });
      const ordinaryRule = ordinary.rules[0]?.rule;
      if (ordinaryRule === undefined) throw new Error('no ordinary rule');
      const a = await checkRun(VALID_INDEX, CONSTANT_FN, [entry.rule], new PayDropPort());
      const b = await checkRun(VALID_INDEX, CONSTANT_FN, [ordinaryRule], new PayDropPort());
      expect(b.requests).toEqual(a.requests);
      expect(b.events).toEqual(a.events);
      const checked = a.events.find((e) => e.type === 'ruleChecked');
      if (checked?.type !== 'ruleChecked') throw new Error('no ruleChecked event');
      expect(checked.result.status).toBe('broken');
    }
  });

  it('a bundled rule is checked like an ordinary rule with the same spec', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbSheetFunction,
        fc.constantFrom(...BUNDLED_RULES.map((b) => b.sampleId)),
        async (generated, fn, sampleId) => {
          const key = {};
          const bundled = rulesReducer(initialRulesState, {
            type: 'workbookChanged',
            key,
            sampleId,
          });
          const entry = bundled.rules[0];
          if (entry === undefined) throw new Error('no bundled rule');
          let ordinary = rulesReducer(initialRulesState, { type: 'workbookChanged', key });
          ordinary = rulesReducer(ordinary, { type: 'ruleAdded', spec: entry.rule.spec });
          const ordinaryRule = ordinary.rules[0]?.rule;
          if (ordinaryRule === undefined) throw new Error('no ordinary rule');
          expect(ordinaryRule).toEqual(entry.rule);

          const a = await checkEvents(generated.index, fn, [entry.rule]);
          const b = await checkEvents(generated.index, fn, [ordinaryRule]);
          expect(b).toEqual(a);
        },
      ),
      RUNS,
    );
  });
});

describe('Property 32: nothing on the check path reads expectedStatus', () => {
  afterEach(() => {
    vi.doUnmock('./bundledRules');
    vi.resetModules();
  });

  it('a frozen table with throwing expectedStatus getters gives identical results', async () => {
    // Every read is counted, so a read inside a try block still fails (PR #64 review round 1,
    // blocking 1).
    let reads = 0;
    const poisoned: readonly BundledRuleEntry[] = Object.freeze(
      BUNDLED_RULES.map((entry) => {
        const copy = {
          sampleId: entry.sampleId,
          spec: deepFreeze(structuredClone(entry.spec)),
        };
        Object.defineProperty(copy, 'expectedStatus', {
          enumerable: true,
          get: (): never => {
            reads += 1;
            throw new Error('expectedStatus was read on the check path');
          },
        });
        return Object.freeze(copy) as BundledRuleEntry;
      }),
    );

    vi.resetModules();
    vi.doMock('./bundledRules', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./bundledRules')>();
      return { ...actual, BUNDLED_RULES: poisoned };
    });
    const poisonedState = await import('../state/rulesState');
    const poisonedCheck = await import('../check/runCheck');
    // A fresh module instance, so the reducer under test reads the poisoned table.
    expect(poisonedState.rulesReducer).not.toBe(rulesReducer);
    const poisonedBundled = await import('./bundledRules');
    expect(() => poisonedBundled.BUNDLED_RULES[0]?.expectedStatus).toThrow();
    expect(reads).toBe(1);
    reads = 0;

    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbSheetFunction,
        fc.constantFrom(...SAMPLE_IDS),
        async (generated, fn, sampleId) => {
          const real = await wholeFlow(rulesReducer, runCheck, generated.index, fn, sampleId);
          const frozen = await wholeFlow(
            poisonedState.rulesReducer,
            poisonedCheck.runCheck,
            generated.index,
            fn,
            sampleId,
          );
          expect(frozen).toEqual(real);
        },
      ),
      RUNS,
    );
    expect(reads).toBe(0);

    // The same comparison on the binding-valid workbook, where every bundled rule reaches the
    // engine port, so a read after a successful validation is on the path (blocking 1).
    const seen = new Set<SampleId>();
    await fc.assert(
      fc.asyncProperty(arbSheetFunction, fc.constantFrom(...BUNDLED_SAMPLE_IDS), async (fn, sampleId) => {
        seen.add(sampleId);
        const real = await wholeFlow(rulesReducer, runCheck, VALID_INDEX, fn, sampleId);
        const frozen = await wholeFlow(
          poisonedState.rulesReducer,
          poisonedCheck.runCheck,
          VALID_INDEX,
          fn,
          sampleId,
        );
        expect(real.requests).toBeGreaterThan(0);
        expect(frozen).toEqual(real);
        for (const result of frozen.results) {
          expect(result).not.toBeNull();
          expect((result as { notRun?: { issues?: unknown } }).notRun?.issues).toBeUndefined();
        }
      }),
      SPREAD_RUNS,
    );
    expect(reads).toBe(0);
    expect([...seen].sort()).toEqual([...BUNDLED_SAMPLE_IDS].sort());

    // A pay that falls as the deal rises: each planted rule is Broken with both tables.
    for (const sampleId of PLANTED_SAMPLE_IDS) {
      const real = await wholeFlow(rulesReducer, runCheck, VALID_INDEX, CONSTANT_FN, sampleId, new PayDropPort());
      const frozen = await wholeFlow(
        poisonedState.rulesReducer,
        poisonedCheck.runCheck,
        VALID_INDEX,
        CONSTANT_FN,
        sampleId,
        new PayDropPort(),
      );
      expect(frozen).toEqual(real);
      expect((frozen.results[0] as { status?: string } | undefined)?.status).toBe('broken');
    }
    expect(reads).toBe(0);
  });
});

function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (typeof child === 'object' && child !== null) deepFreeze(child);
  }
  return Object.freeze(value);
}

function depsFor(
  index: CellIndex,
  fn: SheetFunction,
  report: (event: CheckEvent) => void,
  checkId: number,
  port: ScenarioPort = new FakeScenarioPort({ fn }),
): CheckDeps {
  return {
    port,
    index,
    config: { ...defaultCheckConfig, probeBudget: 20, narrowingCap: 20 },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report,
    checkId,
  };
}

async function checkEvents(
  index: CellIndex,
  fn: SheetFunction,
  rules: readonly Rule[],
): Promise<CheckEvent[]> {
  return (await checkRun(index, fn, rules)).events;
}

/** A Check with its events and every request its port received. */
async function checkRun(
  index: CellIndex,
  fn: SheetFunction,
  rules: readonly Rule[],
  port: ScenarioPort & { readonly log: unknown[] } = new FakeScenarioPort({ fn }),
): Promise<{ events: CheckEvent[]; requests: unknown[] }> {
  const events: CheckEvent[] = [];
  const deps = depsFor(index, fn, (e) => events.push(e), 1, port);
  await runCheck(deps, rules);
  return { events, requests: port.log };
}

interface Flow {
  specs: RuleSpec[];
  results: Array<unknown>;
  events: CheckEvent[];
  /** How many requests the port received. */
  requests: number;
}

/** Loads a sample into the state, starts a Check, runs it and feeds its events back to the state. */
async function wholeFlow(
  reducer: (state: RulesState, event: RulesEvent) => RulesState,
  check: (deps: CheckDeps, rules: readonly Rule[]) => Promise<unknown>,
  index: CellIndex,
  fn: SheetFunction,
  sampleId: SampleId,
  port: ScenarioPort & { readonly log: unknown[] } = new FakeScenarioPort({ fn }),
): Promise<Flow> {
  let state = reducer(initialRulesState, { type: 'workbookChanged', key: {}, sampleId });
  state = reducer(state, { type: 'checkStarted' });
  const checkId = state.check?.id ?? 0;
  const events: CheckEvent[] = [];
  const rules = state.rules.map((e) => e.rule);
  const deps = depsFor(
    index,
    fn,
    (e) => {
      events.push(e);
      state = reducer(state, e);
    },
    checkId,
    port,
  );
  await check(deps, rules);
  return {
    specs: specsOf(state),
    results: state.rules.map((e) => e.result),
    events,
    requests: port.log.length,
  };
}
