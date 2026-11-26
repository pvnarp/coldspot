/**
 * Feature: rules-check, Property 25: A Check is deterministic
 * Validates: Requirements 7.10, 19.1
 *
 * Generator: a list of 1 to 5 rules (`arbRule`, with the first rule's workbook as the workbook of
 * the Check and that rule's spec added again at the end, so some rules bind and most of the rest
 * may end Not_Run), a sheet function over the request slots (`arbSheetFunction`), a probe budget of
 * 0 to 30, a narrowing cap of 0 to 30, and an optional cannot-test run. Two more cases (PR #64 review
 * round 1, should fix 2):
 *  - an empty Check and a Check of one rule;
 *  - a Check of two to four distinct rules that all bind to one workbook (rules drawn for other
 *    generated workbooks are moved onto its sheets and kept only when they bind), a probe budget of
 *    1 to 30, number default answers, and a sheet function whose rows are keyed on the inputs of
 *    requests the Check really sends. When the pilot sent a request with inputs, the first row
 *    always matches a sent request and answers it with a value that is not the default, checked in
 *    each such case. A rule that ends at its Baseline_Run sends no request with inputs, so a case
 *    whose rules all do so has no input-keyed answer (PR #64 review round 2, should fix 6).
 *
 * Oracle: run the same Check twice on fresh doubles with the same fixed clock. The two runs must
 * give equal events (so equal Rule_Results, with statuses, Scenarios_Tried, Breaking_Inputs,
 * expected and actual values) and the same ordered request log, and the same end value. A third run
 * under another Check id must give the same, with only the events' Check id changed (should fix 2).
 *
 * Limits: answers come from a function in a double port, not the real engine. The clock is fixed,
 * so timing-dependent behavior (the 100 ms yield) is not varied here.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbIndexedModel, arbRule, arbSheetFunction } from '../../testing/arbRules';
import type { RuleCase } from '../../testing/arbRules';
import { evalSheetFunction, FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction, SheetFunctionRow } from '../../testing/fakeScenarioPort';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { CellResult, ScenarioRequest } from '../../model/results';
import type { Rule, RuleSpec } from '../types';
import { defaultCheckConfig } from '../types';
import type { CheckDeps, CheckEvent } from './context';
import { runCheck } from './runCheck';

const RUNS = 200;

interface Run {
  end: string;
  events: CheckEvent[];
  log: ScenarioRequest[];
}

interface CheckCase {
  rules: Rule[];
  index: CellIndex;
  fn: SheetFunction;
  budget: number;
  cap: number;
  cannotTestAt: number | undefined;
}

async function runWith(c: CheckCase, checkId: number): Promise<Run> {
  const events: CheckEvent[] = [];
  const port = new FakeScenarioPort({ fn: c.fn, cannotTestAt: c.cannotTestAt });
  const deps: CheckDeps = {
    port,
    index: c.index,
    config: { ...defaultCheckConfig, probeBudget: c.budget, narrowingCap: c.cap },
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: (e) => events.push(e),
    checkId,
  };
  const end = await runCheck(deps, c.rules);
  return { end, events, log: port.log };
}

// The events with the Check id taken out: the only field that may differ between two ids.
function withoutCheckId(events: readonly CheckEvent[]): unknown[] {
  return events.map((e) => {
    const { checkId, ...rest } = e;
    void checkId;
    return rest;
  });
}

// Both runs on one Check id, as before, and a third on another id (PR #64 review round 1, should
// fix 2).
async function expectDeterministic(c: CheckCase, otherId: number): Promise<Run> {
  const a = await runWith(c, 1);
  const b = await runWith(c, 1);
  expect(b.end).toBe(a.end);
  expect(b.events).toEqual(a.events);
  expect(b.log).toEqual(a.log);

  const other = await runWith(c, otherId);
  expect(other.end).toBe(a.end);
  expect(other.log).toEqual(a.log);
  expect(withoutCheckId(other.events)).toEqual(withoutCheckId(a.events));
  expect(other.events.every((e) => e.checkId === otherId)).toBe(true);
  return a;
}

// Moves a rule built for another generated workbook onto the given sheet names. Every generated
// sheet has the same layout, so the moved rule often binds.
function moveSpec(spec: RuleSpec, from: readonly string[], to: readonly string[]): RuleSpec {
  const rename = (name: string): string => {
    const i = Math.max(0, from.indexOf(name));
    return to[i % to.length] ?? name;
  };
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value)) {
        out[key] = key === 'sheet' && typeof inner === 'string' ? rename(inner) : walk(inner);
      }
      return out;
    }
    return value;
  };
  return walk(spec) as RuleSpec;
}

// Two to four distinct rules that all bind to the first case's workbook.
const arbBoundRules: fc.Arbitrary<{ index: CellIndex; specs: RuleSpec[] }> = fc
  .tuple(arbRule, fc.array(arbRule, { minLength: 3, maxLength: 6 }))
  .map(([main, others]) => {
    const names = main.model.sheets.map((s) => s.name);
    const specs: RuleSpec[] = [main.spec];
    const seen = new Set<string>([JSON.stringify(main.spec)]);
    for (const o of others as RuleCase[]) {
      const moved = moveSpec(o.spec, o.model.sheets.map((s) => s.name), names);
      const key = JSON.stringify(moved);
      if (seen.has(key) || !validateBinding(moved, main.index).ok) continue;
      seen.add(key);
      specs.push(moved);
      if (specs.length === 4) break;
    }
    return { index: main.index, specs };
  })
  .filter((c) => c.specs.length >= 2);

const arbAnswers: fc.Arbitrary<CellResult[]> = fc.array(
  fc.oneof(
    fc.integer({ min: -50, max: 50 }).map((value): CellResult => ({ kind: 'value', value })),
    fc.constant<CellResult>({ kind: 'error', code: '#N/A' }),
  ),
  { minLength: 1, maxLength: 3 },
);

// Number answers only, so a Baseline_Run never ends a bound rule before its first probe.
const arbNumberAnswers: fc.Arbitrary<CellResult[]> = fc.array(
  fc.integer({ min: -50, max: 50 }).map((value): CellResult => ({ kind: 'value', value })),
  { minLength: 1, maxLength: 3 },
);

// The answers of `otherwise`, each moved by 1000, so a row that answers with them differs from the
// default answer on every output (PR #64 review round 2, should fix 6).
function shifted(otherwise: readonly CellResult[]): CellResult[] {
  return otherwise.map((a): CellResult =>
    a.kind === 'value' && typeof a.value === 'number' ? { kind: 'value', value: a.value + 1000 } : { kind: 'value', value: 1000 },
  );
}

/**
 * A sheet function keyed on the inputs of requests a pilot really sent. Row 0 is keyed on the first
 * request with inputs and answers with `shifted(otherwise)`. Every request before it has no inputs,
 * so no row matches them, the Check takes the pilot's path up to that request, sends it, and row 0
 * answers it with a value that is not the default (PR #64 review round 2, should fix 6).
 */
function inputKeyed(
  sent: readonly ScenarioRequest[],
  picks: readonly (readonly [number, number, CellResult[]])[],
  otherwise: CellResult[],
): SheetFunction {
  const head = sent[0];
  if (head === undefined) return { rows: [], otherwise };
  const rows: SheetFunctionRow[] = [{ when: head.inputs.slice(0, 1), then: shifted(otherwise) }];
  for (const [k, extra, then] of picks) {
    const request = sent[k % sent.length];
    if (request !== undefined) rows.push({ when: request.inputs.slice(0, 1 + extra), then });
  }
  return { rows, otherwise };
}

describe('Property 25: A Check is deterministic', () => {
  it('running the same Check twice gives equal events and the same ordered request log', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbRule, { minLength: 1, maxLength: 5 }),
        arbSheetFunction,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.option(fc.integer({ min: 1, max: 40 }), { nil: undefined }),
        fc.integer({ min: 2, max: 50 }),
        async (cases, fn, budget, cap, cannotTestAt, otherId) => {
          const first = cases[0];
          if (first === undefined) throw new Error('no rule case');
          const specs = [...cases.map((c) => c.spec), first.spec];
          const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: 1, spec }));
          await expectDeterministic({ rules, index: first.index, fn, budget, cap, cannotTestAt }, otherId);
        },
      ),
      { numRuns: RUNS },
    );
  });

  // PR #64 review round 1, should fix 2: lists of zero and one rule.
  it('an empty Check and a Check of one rule are deterministic too', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          arbIndexedModel.map(({ index }) => ({ index, specs: [] as RuleSpec[] })),
          arbRule.map((c) => ({ index: c.index, specs: [c.spec] })),
        ),
        arbSheetFunction,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 2, max: 50 }),
        async ({ index, specs }, fn, budget, cap, otherId) => {
          const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: 1, spec }));
          const a = await expectDeterministic({ rules, index, fn, budget, cap, cannotTestAt: undefined }, otherId);
          expect(a.end).toBe('finished');
          if (rules.length === 0) {
            expect(a.log).toEqual([]);
            expect(a.events).toEqual([{ type: 'checkEnded', checkId: 1 }]);
          }
        },
      ),
      { numRuns: RUNS },
    );
  });

  // PR #64 review round 1, should fix 2: several distinct rules that bind, with answers that
  // depend on the inputs the Check sends. Round 2, should fix 6: every case has a request whose
  // answer came from an input-keyed row, checked in the case itself rather than by a floor.
  it('a Check of several distinct bound rules with input-dependent answers is deterministic', async () => {
    let keyed = 0;
    await fc.assert(
      fc.asyncProperty(
        arbBoundRules,
        fc.array(fc.tuple(fc.nat(), fc.nat({ max: 1 }), arbAnswers), { maxLength: 5 }),
        arbNumberAnswers,
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 2, max: 50 }),
        async ({ index, specs }, rowPicks, otherwise, budget, cap, otherId) => {
          const rules: Rule[] = specs.map((spec, i) => ({ id: i + 1, revision: 1, spec }));
          // A pilot with constant answers gives requests the Check really sends.
          const fallback: SheetFunction = { rows: [], otherwise };
          const pilot = await runWith({ rules, index, fn: fallback, budget, cap, cannotTestAt: undefined }, 1);
          const sent = pilot.log.filter((r) => r.inputs.length > 0);
          const fn = inputKeyed(sent, rowPicks, otherwise);
          const a = await expectDeterministic({ rules, index, fn, budget, cap, cannotTestAt: undefined }, otherId);
          // A rule can end at its Baseline_Run (which has no inputs), so a pilot may send no request
          // with inputs. When it sent one, this case had a request whose answer is not the default.
          if (sent.length > 0) {
            keyed += 1;
            expect(
              a.log.some((r) => JSON.stringify(evalSheetFunction(fn, r)) !== JSON.stringify(evalSheetFunction(fallback, r))),
            ).toBe(true);
          }
        },
      ),
      { numRuns: RUNS },
    );
    // Some case sent a request with inputs; the measured rate is in the PR #64 round 2 notes.
    expect(keyed).toBeGreaterThan(0);
  });
});
