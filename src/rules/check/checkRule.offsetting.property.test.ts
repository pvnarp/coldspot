/**
 * Feature: rules-check, Property 12: Offsetting pair runs
 * Validates: Requirements 7.9, 8.2, 8.5, 14.2
 *
 * The oracle is the request log of the fake port. In the first property the port answers a number
 * that depends on X only, different for each X, so the rule holds only when each changed run is
 * compared with the Reference of its own X (PR #60 review round 1, should fix 2). The second
 * property plants a break at the higher X values, so narrowing runs, and checks the Reference
 * pairing over the whole log, narrowing included (blocking 1). The required
 * order is written in this file from the rule's numbers (it does not import `required.ts`,
 * `plan.ts` or `space.ts`).
 *
 * Checks, for every generated rule and budget:
 * - the Baseline_Run comes first and assigns nothing;
 * - a Reference run (X, 0, 0) is sent exactly once for each X that has a changed run, and before
 *   the first changed run at that X;
 * - every changed run assigns X, -R and +R, with R above 0, R a member of the refund grid and X
 *   a member of the Base_Cell grid (this covers the drawn pairs too);
 * - when the Load_Derived_Amount exists, the first changed run uses it as R;
 * - the required pairs come first in the order of Requirement 7, criterion 9, and every drawn pair
 *   comes after every required pair (when the budget allows all of them) and repeats none;
 * - no request repeats, probe and Reference runs are at most the budget, and `scenariosTried`
 *   equals the runs sent (a Reference reused for several R counts once).
 *
 * Limits: grid members are listed here from the ranges (series, max, load value and 0 for the
 * Base_Cell; series without 0, max and the derived amount for the refund amount), not read from
 * `buildGrid` (should fix 2). The test runs `checkRule` through a fake port, not the real engine.
 * The generator uses small ranges whose steps are exact in binary (0.5, 1, 2), so the
 * comparisons of numbers are exact.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import type { CheckConfig, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps } from './context';

const RUNS = 200;

interface Case {
  readonly baseLoad: number;
  readonly baseMin: number;
  readonly baseResolution: number;
  readonly baseSteps: number;
  readonly refundMin: number;
  readonly refundResolution: number;
  readonly refundSteps: number;
  readonly refundLoad: number;
  readonly rebookingLoad: number;
  readonly budget: number;
}

const arbLoads = fc.oneof(
  // The load values offset each other: a Load_Derived_Amount exists.
  fc.integer({ min: 1, max: 5 }).map((c) => ({ refundLoad: 0 - c, rebookingLoad: c })),
  // Any load values (a derived amount may still exist by chance).
  fc.record({ refundLoad: fc.integer({ min: -3, max: 3 }), rebookingLoad: fc.integer({ min: -3, max: 3 }) }),
);

const arbCase: fc.Arbitrary<Case> = fc
  .record({
    baseLoad: fc.integer({ min: -5, max: 8 }),
    baseMin: fc.integer({ min: -3, max: 3 }),
    baseResolution: fc.constantFrom(0.5, 1, 2),
    baseSteps: fc.integer({ min: 0, max: 6 }),
    refundMin: fc.constantFrom(0, 1, 2),
    refundResolution: fc.constantFrom(0.5, 1),
    refundSteps: fc.integer({ min: 1, max: 6 }),
    loads: arbLoads,
    budget: fc.oneof(fc.integer({ min: 0, max: 30 }), fc.integer({ min: 31, max: 250 })),
  })
  .map(({ loads, ...rest }) => ({ ...rest, ...loads }));

const num = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});

function modelOf(c: Case): WorkbookModel {
  return {
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          num('A1', c.baseLoad),
          num('B1', c.refundLoad),
          num('C1', c.rebookingLoad),
          { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
}

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });

const baseMax = (c: Case): number => c.baseMin + c.baseSteps * c.baseResolution;
const refundMax = (c: Case): number => c.refundMin + c.refundSteps * c.refundResolution;

function specOf(c: Case): RuleSpec {
  return {
    kind: 'unchanged',
    pattern: 'offsettingPair',
    watched: cell('D1'),
    base: { cell: cell('A1'), probe: { min: c.baseMin, max: baseMax(c), resolution: c.baseResolution } },
    refund: cell('B1'),
    rebooking: cell('C1'),
    refundAmount: { min: c.refundMin, max: refundMax(c), resolution: c.refundResolution },
  };
}

function depsFor(port: FakeScenarioPort, c: Case, config: CheckConfig): CheckDeps {
  return {
    port,
    index: buildCellIndex(modelOf(c)),
    config,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
}

interface Run {
  readonly x: number;
  readonly refund: number;
  readonly rebooking: number;
}

function runOf(request: ScenarioRequest): Run {
  const get = (address: string): number => {
    const found = request.inputs.find((a) => a.address === address);
    if (found === undefined || typeof found.value !== 'number') throw new Error(`no number at ${address}`);
    return found.value;
  };
  return { x: get('A1'), refund: get('B1'), rebooking: get('C1') };
}

const isReference = (r: Run): boolean => r.refund === 0 && r.rebooking === 0;

function distinct(values: readonly number[]): number[] {
  const out: number[] = [];
  for (const v of values) if (!out.includes(v)) out.push(v);
  return out;
}

/** The Load_Derived_Amount, by the glossary: the rebooking load when the two loads offset and are above 0. */
function derivedOf(c: Case): number | undefined {
  return c.rebookingLoad > 0 && c.refundLoad === 0 - c.rebookingLoad ? c.rebookingLoad : undefined;
}

/** The required pairs in order (X outer, R inner, no repeat), as the oracle sees them. */
function requiredPairs(c: Case): { x: number; r: number }[] {
  const lo = c.baseMin;
  const hi = baseMax(c);
  const xs = distinct([c.baseLoad, lo, hi, ...(lo <= 0 && hi >= 0 ? [0] : [])]);
  const derived = derivedOf(c);
  const rs = distinct([...(derived === undefined ? [] : [derived]), ...(c.refundMin > 0 ? [c.refundMin] : []), refundMax(c)]);
  const pairs: { x: number; r: number }[] = [];
  for (const x of xs) for (const r of rs) if (r !== 0) pairs.push({ x, r });
  return pairs;
}

/** The runs the required part sends under a budget: each new X costs a Reference run and a changed run. */
function requiredRuns(c: Case, budget: number): { runs: Run[]; complete: boolean } {
  const runs: Run[] = [];
  const seenX = new Set<number>();
  let used = 0;
  for (const pair of requiredPairs(c)) {
    const need = seenX.has(pair.x) ? 1 : 2;
    if (budget - used < need) return { runs, complete: false };
    if (!seenX.has(pair.x)) {
      seenX.add(pair.x);
      runs.push({ x: pair.x, refund: 0, rebooking: 0 });
    }
    runs.push({ x: pair.x, refund: 0 - pair.r, rebooking: pair.r });
    used += need;
  }
  return { runs, complete: true };
}

/** Base_Cell grid members, listed from the range: the series, the load value, and 0 when in range. */
function baseMembers(c: Case): number[] {
  const out: number[] = [];
  for (let i = 0; i <= c.baseSteps; i += 1) out.push(c.baseMin + i * c.baseResolution);
  out.push(c.baseLoad);
  if (c.baseMin <= 0 && baseMax(c) >= 0) out.push(0);
  return distinct(out);
}

/** Refund grid members, listed from the range: the series without 0, and the derived amount. */
function refundMembers(c: Case): number[] {
  const out: number[] = [];
  for (let i = 0; i <= c.refundSteps; i += 1) out.push(c.refundMin + i * c.refundResolution);
  const derived = derivedOf(c);
  if (derived !== undefined) out.push(derived);
  return distinct(out.filter((r) => r !== 0));
}

/** The answer at X: a number for each X, so Reference values differ between X values. */
const answerAt = (x: number): number => 1000 + 7 * x;

/**
 * A sheet function whose output depends on X only, plus a planted break: a changed run at an X at
 * or above `breakFrom` answers one more than its Reference.
 */
function functionOf(c: Case, breakFrom: number | undefined): SheetFunction {
  const rows: SheetFunction['rows'][number][] = [];
  for (const x of baseMembers(c)) {
    if (breakFrom !== undefined && x >= breakFrom) {
      for (const r of refundMembers(c)) {
        rows.push({ when: [{ sheet: 'Sheet1', address: 'A1', value: x }, { sheet: 'Sheet1', address: 'B1', value: 0 - r }], then: [{ kind: 'value', value: answerAt(x) + 1 }] });
      }
    }
    rows.push({ when: [{ sheet: 'Sheet1', address: 'A1', value: x }], then: [{ kind: 'value', value: answerAt(x) }] });
  }
  return { rows, otherwise: [{ kind: 'value', value: answerAt(c.baseLoad) }] };
}

/**
 * Over a list of runs after the Baseline_Run: each X has at most one Reference, every Reference
 * is immediately followed by a changed run at the same X (Requirement 7, criterion 9), and every
 * changed run comes after the Reference of its X (PR #60 review round 2, should fix 4).
 */
function expectPaired(runs: readonly Run[]): void {
  const referenceXs = runs.filter(isReference).map((r) => r.x);
  expect(referenceXs).toHaveLength(new Set(referenceXs).size);
  const referenced = new Set<number>();
  for (const [i, run] of runs.entries()) {
    if (!isReference(run)) {
      expect(referenced.has(run.x)).toBe(true);
      continue;
    }
    referenced.add(run.x);
    const next = runs[i + 1];
    expect(next).toBeDefined();
    expect(next !== undefined && !isReference(next) && next.x === run.x).toBe(true);
  }
}

describe('Property 12: Offsetting pair runs', () => {
  it('sends one Reference per X before its first changed run, never R of 0, the derived amount first, required pairs before drawn ones', async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async (c) => {
        const port = new FakeScenarioPort({ fn: functionOf(c, undefined) });
        const config: CheckConfig = { probeBudget: c.budget, narrowingCap: c.budget };
        const rule: Rule = { id: 1, revision: 1, spec: specOf(c) };
        const result = await checkRule(depsFor(port, c, config), rule);
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
        expect(result.status).toBe('holds');

        const log = port.log;
        expect(log[0]?.inputs).toEqual([]);
        const probes = log.slice(1);
        const runs = probes.map(runOf);

        // No request repeats; the budget holds; scenariosTried counts the runs sent.
        const keys = log.map((r) => JSON.stringify(r));
        expect(new Set(keys).size).toBe(keys.length);
        expect(probes.length).toBeLessThanOrEqual(c.budget);
        expect(result.scenariosTried).toBe(log.length);

        // Every changed run assigns X, -R and +R with R above 0; R and X are grid members.
        const xs = baseMembers(c);
        const rs = refundMembers(c);
        for (const [i, run] of runs.entries()) {
          expect(probes[i]?.inputs).toHaveLength(3);
          expect(xs).toContain(run.x);
          if (isReference(run)) continue;
          expect(run.rebooking).toBeGreaterThan(0);
          expect(run.refund).toBe(0 - run.rebooking);
          expect(rs).toContain(run.rebooking);
        }
        // Each Reference is immediately followed by a changed run at its X (should fix 2).
        expectPaired(runs);

        // One Reference per X, sent before the first changed run at that X, and none without a changed run.
        const changedXs = distinct(runs.filter((r) => !isReference(r)).map((r) => r.x));
        const referenceXs = runs.filter(isReference).map((r) => r.x);
        expect(referenceXs).toHaveLength(new Set(referenceXs).size);
        expect(new Set(referenceXs)).toEqual(new Set(changedXs));
        for (const x of changedXs) {
          const referenceAt = runs.findIndex((r) => isReference(r) && r.x === x);
          const firstChangedAt = runs.findIndex((r) => !isReference(r) && r.x === x);
          expect(referenceAt).toBeGreaterThanOrEqual(0);
          expect(referenceAt).toBeLessThan(firstChangedAt);
        }
        expect(result.scenariosTried).toBe(1 + referenceXs.length + runs.filter((r) => !isReference(r)).length);

        // The derived amount comes first among the changed runs.
        const derived = derivedOf(c);
        const firstChanged = runs.find((r) => !isReference(r));
        if (derived !== undefined && firstChanged !== undefined && c.baseLoad === runs[0]?.x) {
          expect(firstChanged.rebooking).toBe(derived);
        }

        // Required runs come first in order; drawn runs follow only when every required pair fit.
        const required = requiredRuns(c, c.budget);
        expect(runs.slice(0, required.runs.length)).toEqual(required.runs);
        if (required.complete) {
          const requiredKeys = new Set(
            requiredPairs(c).map((p) => `${String(p.x)}|${String(p.r)}`),
          );
          const drawn = runs.slice(required.runs.length).filter((r) => !isReference(r));
          for (const run of drawn) expect(requiredKeys.has(`${String(run.x)}|${String(run.rebooking)}`)).toBe(false);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('pairs every Reference with a changed run at its X over the whole log, narrowing included', async () => {
    // Budget and cap are small, so narrowing often runs out with one run left: a Reference must
    // then not be sent (PR #60 review round 1, blocking 1).
    await fc.assert(
      fc.asyncProperty(arbCase, fc.integer({ min: 1, max: 12 }), fc.nat({ max: 6 }), async (c, budget, k) => {
        const xs = [...baseMembers(c)].sort((a, b) => a - b);
        const breakFrom = xs[Math.min(k, xs.length - 1)] as number;
        const port = new FakeScenarioPort({ fn: functionOf(c, breakFrom) });
        const config: CheckConfig = { probeBudget: budget, narrowingCap: budget };
        const rule: Rule = { id: 1, revision: 1, spec: specOf(c) };
        const result = await checkRule(depsFor(port, c, config), rule);
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
        const runs = port.log.slice(1).map(runOf);
        expectPaired(runs);
        // A reported break is a changed run at or above the planted X.
        if (result.status === 'broken') {
          const x = result.broken?.inputs[0]?.value;
          expect(typeof x === 'number' && x >= breakFrom).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it('stops narrowing before a Reference it could not pair (fixed case)', async () => {
    // Base grid 0 to 6, refund amount 1, budget and cap 5, break only at X = 6 (blocking 1).
    const c: Case = { baseLoad: 0, baseMin: 0, baseResolution: 1, baseSteps: 6, refundMin: 1, refundResolution: 1, refundSteps: 0, refundLoad: 0, rebookingLoad: 0, budget: 5 };
    const port = new FakeScenarioPort({ fn: functionOf(c, 6) });
    const result = await checkRule(depsFor(port, c, { probeBudget: 5, narrowingCap: 5 }), { id: 1, revision: 1, spec: specOf(c) });
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    const runs = port.log.slice(1).map(runOf);
    expectPaired(runs);
    expect(runs.at(-1)).toEqual({ x: 4, refund: -1, rebooking: 1 });
  });
});
