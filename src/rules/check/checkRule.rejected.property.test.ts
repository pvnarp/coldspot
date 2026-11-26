/**
 * Feature: rules-check, Property 8: A rejected binding sends nothing
 * Validates: Requirements 4.17, 4.18, 4.19, 12.12, 12.14
 *
 * The oracle is the port's own request log. A rule whose binding fails sends no run at all, so the
 * log is empty (validation comes before the Baseline_Run). A valid rule whose port rejects the run
 * numbered k stops at once: the log holds exactly k requests, the status is Not_Run with that
 * rejection, and there is no break and no Holds.
 *
 * Limits: the port is a fake that answers every cell with the number 1, so the rule can reach a
 * rejection only at a run that a rule over that answer actually sends. When the chosen run is
 * beyond the last run the rule sends, no rejection fires and the test checks only that the result
 * is not a Not_Run with a rejection. The rules and the model come from the generators of
 * `src/testing/arbRules.ts`, with small budgets so each case stays fast. That answer rarely makes a
 * rule narrow, so a third property plants a Bounds break and rejects a narrowing run after it: the
 * rule must be Not_Run, not the Broken result found before (PR #60 review round 1, should fix 1).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { arbFaultyRule, arbRule } from '../../testing/arbRules';
import { buildCellIndex } from '../cellIndex';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps } from './context';

const RUNS = 200;
const one: CellResult = { kind: 'value', value: 1 };
const fn: SheetFunction = { rows: [], otherwise: [one] };

const arbConfig: fc.Arbitrary<CheckConfig> = fc.record({
  probeBudget: fc.integer({ min: 0, max: 30 }),
  narrowingCap: fc.integer({ min: 0, max: 20 }),
});

function depsFor(port: FakeScenarioPort, index: CellIndex, config: CheckConfig): CheckDeps {
  return {
    port,
    index,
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

const ruleOf = (spec: RuleSpec): Rule => ({ id: 1, revision: 1, spec });

describe('Property 8: A rejected binding sends nothing', () => {
  it('a rule with a failed binding gives Not_Run with issues and sends no run', async () => {
    await fc.assert(
      fc.asyncProperty(arbFaultyRule, arbConfig, async ({ index, faulty, faults }, config) => {
        expect(faults.length).toBeGreaterThan(0);
        const port = new FakeScenarioPort({ fn });
        const result = await checkRule(depsFor(port, index, config), ruleOf(faulty));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
        expect(port.log).toHaveLength(0);
        expect(result.status).toBe('notRun');
        expect(result.scenariosTried).toBe(0);
        expect(result.notRun?.issues?.length).toBeGreaterThan(0);
        expect(result.broken).toBeUndefined();
        expect(result.cantTest).toBeUndefined();
      }),
      { numRuns: RUNS },
    );
  });

  it('a rejection at any run gives Not_Run, stops the rule at that run, and never gives a break or Holds', async () => {
    await fc.assert(
      fc.asyncProperty(arbRule, arbConfig, fc.integer({ min: 1, max: 40 }), async ({ index, spec }, config, runNo) => {
        const rejection = { code: 'no_workbook' } as const;
        const port = new FakeScenarioPort({ fn, rejectAt: { run: runNo, rejection } });
        const result = await checkRule(depsFor(port, index, config), ruleOf(spec));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

        // Validation comes before the Baseline_Run: the first request is the baseline.
        expect(port.log.length).toBeGreaterThan(0);
        expect(port.log[0]?.inputs).toEqual([]);

        if (port.log.length >= runNo) {
          expect(port.log).toHaveLength(runNo);
          expect(result.status).toBe('notRun');
          expect(result.notRun?.rejection).toEqual(rejection);
          expect(result.broken).toBeUndefined();
          expect(result.cantTest).toBeUndefined();
        } else {
          expect(result.notRun?.rejection).toBeUndefined();
        }
      }),
      { numRuns: RUNS },
    );
  });

  // A Bounds rule [0, 1] on B1 over A1, grid 0 to 8 (load 0). B1 answers 0.5, or 2 once A1 is at
  // least t, so a probe breaks the rule and narrowing starts toward the load value.
  const boundsModel: WorkbookModel = {
    fileName: 'bounds.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 0 } },
          { address: 'B1', kind: 'formula', formula: 'A1*1' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
  const boundsSpec: RuleSpec = {
    kind: 'bounds',
    watched: { sheet: 'Sheet1', address: 'B1' },
    lower: 0,
    upper: 1,
    inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe: { min: 0, max: 8, resolution: 1 } }],
  };
  const boundsIndex = buildCellIndex(boundsModel);
  const plantedAt = (threshold: number): SheetFunction => ({
    rows: Array.from({ length: 9 - threshold }, (_unused, i) => ({
      when: [{ sheet: 'Sheet1', address: 'A1', value: threshold + i }],
      then: [{ kind: 'value', value: 2 }] as [CellResult],
    })),
    otherwise: [{ kind: 'value', value: 0.5 }],
  });
  const a1Of = (request: { inputs: readonly { address: string; value: unknown }[] }): unknown =>
    request.inputs.find((a) => a.address === 'A1')?.value;
  const rejection = { code: 'no_workbook' } as const;

  it('a rejection at a narrowing run after a break gives Not_Run, not the earlier Broken', async () => {
    let reached = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 8 }),
        fc.integer({ min: 2, max: 20 }),
        fc.integer({ min: 1, max: 10 }),
        fc.nat(),
        async (threshold, budget, cap, pick) => {
          const config = { probeBudget: budget, narrowingCap: cap };
          // First with no rejection, to find the breaking probe and the narrowing runs after it.
          const clean = new FakeScenarioPort({ fn: plantedAt(threshold) });
          const plain = await checkRule(depsFor(clean, boundsIndex, config), ruleOf(boundsSpec));
          if (plain === 'stale' || plain === 'engineFailed') throw new Error(`unexpected ${plain}`);
          expect(plain.status).toBe('broken');
          const breakAt = clean.log.findIndex((r) => {
            const a1 = a1Of(r);
            return typeof a1 === 'number' && a1 >= threshold;
          });
          expect(breakAt).toBeGreaterThan(0);
          // Bounds stops probing at the first break, so every later run is a narrowing run.
          const narrowingRuns = clean.log.length - (breakAt + 1);
          if (narrowingRuns === 0) return;
          reached += 1;
          const k = breakAt + 2 + (pick % narrowingRuns);

          const port = new FakeScenarioPort({ fn: plantedAt(threshold), rejectAt: { run: k, rejection } });
          const result = await checkRule(depsFor(port, boundsIndex, config), ruleOf(boundsSpec));
          if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
          expect(port.log).toHaveLength(k);
          expect(result.status).toBe('notRun');
          expect(result.notRun?.rejection).toEqual(rejection);
          expect(result.broken).toBeUndefined();
          expect(result.cantTest).toBeUndefined();
        },
      ),
      { numRuns: RUNS },
    );
    expect(reached).toBeGreaterThan(RUNS / 2);
  });

  it('rejecting the first narrowing request, at A1 = 4, gives Not_Run', async () => {
    // Only A1 = 8 breaks. The probe at the max finds it, and narrowing first tries the middle, 4.
    const config = { probeBudget: 5, narrowingCap: 5 };
    const clean = new FakeScenarioPort({ fn: plantedAt(8) });
    await checkRule(depsFor(clean, boundsIndex, config), ruleOf(boundsSpec));
    const breakAt = clean.log.findIndex((r) => a1Of(r) === 8);
    expect(a1Of(clean.log[breakAt + 1] ?? { inputs: [] })).toBe(4);

    const port = new FakeScenarioPort({ fn: plantedAt(8), rejectAt: { run: breakAt + 2, rejection } });
    const result = await checkRule(depsFor(port, boundsIndex, config), ruleOf(boundsSpec));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(port.log).toHaveLength(breakAt + 2);
    expect(result.status).toBe('notRun');
    expect(result.notRun?.rejection).toEqual(rejection);
    expect(result.broken).toBeUndefined();
  });
});
