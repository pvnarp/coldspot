/**
 * The whole-budget run of the sample check (spec cold-read-design, Requirement 33, J1). With
 * `exhaustBudget` a rule that breaks still sends the rest of its Probe_Budget, so the count on the
 * Checking screen is real, and the break it reports is the same as without it.
 *
 * Limit: the answers come from a table in a fake port, not from the real formula engine.
 */
import { describe, expect, it } from 'vitest';
import type { CellResult } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import type { CheckConfig, Rule, RuleResult, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps } from './context';

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });

const MODEL: WorkbookModel = {
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('A1', 1), num('B1', 0), num('C1', 0), { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' }],
    },
  ],
  names: [],
  externalLinks: [],
};

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const at = (address: string, value: number): { sheet: string; address: string; value: number } => ({ sheet: 'Sheet1', address, value });
const value = (n: number): CellResult => ({ kind: 'value', value: n });

const OFFSET: RuleSpec = {
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched: cell('D1'),
  base: { cell: cell('A1'), probe: { min: 0, max: 20, resolution: 1 } },
  refund: cell('B1'),
  rebooking: cell('C1'),
  refundAmount: { min: 1, max: 5, resolution: 1 },
};

const BOUNDS: RuleSpec = {
  kind: 'bounds',
  watched: cell('D1'),
  lower: 0,
  upper: 100,
  inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe: { min: 0, max: 50, resolution: 1 } }],
};

const CONFIG: CheckConfig = { probeBudget: 40, narrowingCap: 40 };

async function run(spec: RuleSpec, fn: SheetFunction, exhaustBudget: boolean): Promise<{ result: RuleResult; port: FakeScenarioPort }> {
  const port = new FakeScenarioPort({ fn });
  const deps: CheckDeps = {
    port,
    index: buildCellIndex(MODEL),
    config: CONFIG,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
    ...(exhaustBudget ? { exhaustBudget: true } : {}),
  };
  const rule: Rule = { id: 1, revision: 1, spec };
  const result = await checkRule(deps, rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`expected a result, got ${result}`);
  return { result, port };
}

function withoutCount(result: RuleResult): Omit<RuleResult, 'scenariosTried'> {
  const rest: Partial<RuleResult> = { ...result };
  delete rest.scenariosTried;
  return rest as Omit<RuleResult, 'scenariosTried'>;
}

describe('checkRule with exhaustBudget (J1)', () => {
  it('an Offsetting rule that breaks early sends its whole budget and reports the same break', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at('B1', -1), at('C1', 1)], then: [value(999)] }],
      otherwise: [value(100)],
    };
    const quick = await run(OFFSET, fn, false);
    const whole = await run(OFFSET, fn, true);
    expect(quick.result.status).toBe('broken');
    expect(withoutCount(whole.result)).toEqual(withoutCount(quick.result));
    expect(quick.result.scenariosTried).toBeLessThan(CONFIG.probeBudget);
    // The Baseline_Run, then the whole budget of probe and Reference runs, then any narrowing.
    expect(whole.result.scenariosTried).toBe(1 + CONFIG.probeBudget);
    expect(whole.port.log.length).toBeGreaterThanOrEqual(1 + CONFIG.probeBudget);
  });

  it('a Bounds rule that breaks early sends its whole budget and reports the same break', async () => {
    const fn: SheetFunction = { rows: [{ when: [at('A1', 0)], then: [value(-5)] }], otherwise: [value(10)] };
    const quick = await run(BOUNDS, fn, false);
    const whole = await run(BOUNDS, fn, true);
    expect(quick.result.status).toBe('broken');
    expect(withoutCount(whole.result)).toEqual(withoutCount(quick.result));
    expect(whole.result.scenariosTried).toBeGreaterThan(quick.result.scenariosTried);
  });

  it('a rule that holds gives the same result either way', async () => {
    const fn: SheetFunction = { rows: [], otherwise: [value(10)] };
    const quick = await run(BOUNDS, fn, false);
    const whole = await run(BOUNDS, fn, true);
    expect(whole.result).toEqual(quick.result);
    expect(whole.port.log.length).toBe(quick.port.log.length);
  });

  it('a second bad answer in the rest of the budget does not change the reported break', async () => {
    const fn: SheetFunction = {
      rows: [
        { when: [at('A1', 0)], then: [value(-5)] },
        { when: [at('A1', 50)], then: [{ kind: 'error', code: '#VALUE!' } as CellResult] },
      ],
      otherwise: [value(10)],
    };
    const quick = await run(BOUNDS, fn, false);
    const whole = await run(BOUNDS, fn, true);
    expect(quick.result.status).toBe('broken');
    expect(withoutCount(whole.result)).toEqual(withoutCount(quick.result));
  });
});
