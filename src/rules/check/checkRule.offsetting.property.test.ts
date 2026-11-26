/**
 * Feature: rules-check, Property 12: Offsetting pair runs
 * Validates: Requirements 7.9, 8.2, 8.5, 14.2
 *
 * The oracle is the request log of the fake port. The port answers one constant number for every
 * run, so the rule always holds, no break is found and no narrowing run is sent. The required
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
 * Limits: the grid membership checks use `buildGrid` and `buildRefundGrid`, whose contents are
 * checked by Property 9. The test runs `checkRule` through a fake port, not the real engine.
 * The generator uses small ranges whose steps are exact in binary (0.5, 1, 2), so the
 * comparisons of numbers are exact.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { buildGrid, buildRefundGrid } from '../probe/grid';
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

describe('Property 12: Offsetting pair runs', () => {
  it('sends one Reference per X before its first changed run, never R of 0, the derived amount first, required pairs before drawn ones', async () => {
    await fc.assert(
      fc.asyncProperty(arbCase, async (c) => {
        const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [{ kind: 'value', value: 100 } satisfies CellResult] } });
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
        const baseGrid = buildGrid({ min: c.baseMin, max: baseMax(c), resolution: c.baseResolution }, c.baseLoad);
        const refundGrid = buildRefundGrid(
          { min: c.refundMin, max: refundMax(c), resolution: c.refundResolution },
          derivedOf(c),
        );
        for (const [i, run] of runs.entries()) {
          expect(probes[i]?.inputs).toHaveLength(3);
          expect(baseGrid.indexOf(run.x)).toBeDefined();
          if (isReference(run)) continue;
          expect(run.rebooking).toBeGreaterThan(0);
          expect(run.refund).toBe(0 - run.rebooking);
          expect(refundGrid.indexOf(run.rebooking)).toBeDefined();
        }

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
});
