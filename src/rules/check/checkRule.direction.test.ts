/**
 * Unit tests for the Direction path of the check of one rule (task 16.4).
 * Requirements 7.6, 9.5, 9.9, 9.10, 10.1, 10.4, 10.6, 10.7, 10.8, 10.10, 10.11, 12.5, 13.5 and 13.6.
 *
 * Limit: the answers come from a table in a fake port, not from the real formula engine, so these
 * tests show the controller's behaviour, not that a real sheet gives these numbers.
 */
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { CellResult } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { FakeScenarioPortOptions, SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { defaultCheckConfig } from '../types';
import type { CheckConfig, Rule, RuleResult, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps } from './context';

const num = (address: string, value: number): CellModel => ({
  address,
  kind: 'constant',
  value: { type: 'number', value },
});

const model = (load: number): WorkbookModel => ({
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('A1', load), { address: 'B1', kind: 'formula', formula: 'A1*2' }],
    },
  ],
  names: [],
  externalLinks: [],
});

const value = (n: number): CellResult => ({ kind: 'value', value: n });
const at = (n: number): { sheet: string; address: string; value: number } => ({
  sheet: 'Sheet1',
  address: 'A1',
  value: n,
});
const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });

function specOf(min: number, max: number, resolution: number): RuleSpec {
  return {
    kind: 'direction',
    input: { cell: cell('A1'), probe: { min, max, resolution } },
    watched: cell('B1'),
  };
}

function depsFor(
  port: FakeScenarioPort,
  load: number,
  options: { current?: () => boolean; config?: CheckConfig } = {},
): CheckDeps {
  return {
    port,
    index: buildCellIndex(model(load)),
    config: options.config ?? defaultCheckConfig,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: options.current ?? (() => true),
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
}

const ruleOf = (spec: RuleSpec): Rule => ({ id: 1, revision: 1, spec });

async function run(
  fn: SheetFunction,
  load: number,
  spec: RuleSpec,
  options: { current?: () => boolean; config?: CheckConfig; port?: Partial<FakeScenarioPortOptions> } = {},
): Promise<{ result: RuleResult | 'stale' | 'engineFailed'; port: FakeScenarioPort }> {
  const port = new FakeScenarioPort({ fn, ...options.port });
  const result = await checkRule(depsFor(port, load, options), ruleOf(spec));
  return { result, port };
}

async function resultOf(
  fn: SheetFunction,
  load: number,
  spec: RuleSpec,
  options: Parameters<typeof run>[3] = {},
): Promise<RuleResult> {
  const { result } = await run(fn, load, spec, options);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`expected a result, got ${result}`);
  return result;
}

/** Output 1 up to and including `lastHigh`, 0 above it. Range 10 to 110, load 60. */
const dropAfter = (lastHigh: number): SheetFunction => ({
  rows: Array.from({ length: 101 }, (_unused, i) => 10 + i)
    .filter((v) => v !== 60)
    .map((v) => ({ when: [at(v)], then: [value(v <= lastHigh ? 1 : 0)] })),
  otherwise: [value(1)],
});

const flat: SheetFunction = { rows: [], otherwise: [value(1)] };

describe('Direction path: the Breaking_Pair (Requirements 9.5, 10.1, 10.4, 13.5)', () => {
  it('finds the pair 100,001 from 100,000 when every neighbour is probed', async () => {
    const rows = Array.from({ length: 21 }, (_unused, i) => 99990 + i)
      .filter((v) => v !== 100000)
      .map((v) => ({ when: [at(v)], then: [value(v < 100000 ? v : 0)] }));
    const fn: SheetFunction = { rows, otherwise: [value(100000)] };
    const result = await resultOf(fn, 100000, specOf(99990, 100010, 1));
    expect(result.status).toBe('broken');
    expect(result.broken?.pair).toEqual({ from: 100000, raised: 100001 });
    expect(result.broken?.inputs).toEqual([{ cell: cell('A1'), value: 100001 }]);
    expect(result.broken?.expected).toEqual({ kind: 'notBelow', value: 100000 });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 0 });
    expect(result.broken?.cell).toEqual(cell('B1'));
    expect(result.broken && 'note' in result.broken).toBe(false);
    expect(result.scenariosTried).toBe(21);
    expect(isPlainData(result)).toBe(true);
  });

  it('narrows a pair between two probed values and counts only baseline and probes', async () => {
    const { result, port } = await run(dropAfter(79), 60, specOf(10, 110, 1), {
      config: { probeBudget: 2, narrowingCap: 2000 },
    });
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.status).toBe('broken');
    expect(result.broken?.pair).toEqual({ from: 79, raised: 80 });
    expect(result.broken?.expected).toEqual({ kind: 'notBelow', value: 1 });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 0 });
    expect(result.broken && 'note' in result.broken).toBe(false);
    expect(result.scenariosTried).toBe(3);
    expect(port.log.length).toBeGreaterThan(3);
  });

  it('a cap of 0 sends no narrowing run and reports the probed pair with noNarrowing', async () => {
    const { result, port } = await run(dropAfter(79), 60, specOf(10, 110, 1), {
      config: { probeBudget: 2, narrowingCap: 0 },
    });
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.broken?.pair).toEqual({ from: 60, raised: 110 });
    expect(result.broken?.note).toBe('noNarrowing');
    expect(port.log).toHaveLength(3);
  });

  it('a cap that runs out reports the pair known then with capRanOut', async () => {
    const { result, port } = await run(dropAfter(79), 60, specOf(10, 110, 1), {
      config: { probeBudget: 2, narrowingCap: 2 },
    });
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.broken?.note).toBe('capRanOut');
    // The two narrowing runs are the midpoints 85 (drops) and 72 (does not), so the pair known when
    // the cap runs out is (72, 85) (PR #49 review round 1, should fix 5).
    expect(result.broken?.pair).toEqual({ from: 72, raised: 85 });
    expect(port.log).toHaveLength(5);
    expect(result.scenariosTried).toBe(3);
  });

  it('a stuck pair carries the pairNotNarrowed note', async () => {
    // Output 1 at 60, 1 - 0.9e-6 at 85 and 1 - 1.8e-6 at 110: the pair breaks (1.8e-6 is above the
    // tolerance), but neither half does (0.9e-6 is not), so narrowing stops at the middle.
    const fn: SheetFunction = {
      rows: [
        { when: [at(110)], then: [value(1 - 1.8e-6)] },
        { when: [at(85)], then: [value(1 - 0.9e-6)] },
      ],
      otherwise: [value(1)],
    };
    const result = await resultOf(fn, 60, specOf(10, 110, 1), { config: { probeBudget: 2, narrowingCap: 2000 } });
    expect(result.status).toBe('broken');
    expect(result.broken?.note).toBe('pairNotNarrowed');
    expect(result.broken?.pair).toEqual({ from: 60, raised: 110 });
  });

  it('a middle output that is not a number stops narrowing with pairNotNarrowed', async () => {
    const fn: SheetFunction = {
      rows: [
        { when: [at(110)], then: [value(0)] },
        { when: [at(85)], then: [{ kind: 'value', value: 'x' }] },
      ],
      otherwise: [value(1)],
    };
    const result = await resultOf(fn, 60, specOf(10, 110, 1), { config: { probeBudget: 2, narrowingCap: 2000 } });
    expect(result.broken?.note).toBe('pairNotNarrowed');
    expect(result.broken?.pair).toEqual({ from: 60, raised: 110 });
  });
});

describe('Direction path: a break only in a drawn probe (Requirement 7.6)', () => {
  it('finds a drop that no required probe shows', async () => {
    // Required probes are 10, 110 (zero is outside the range). The drop is at 70 only.
    const fn: SheetFunction = { rows: [{ when: [at(70)], then: [value(0)] }], otherwise: [value(1)] };
    const result = await resultOf(fn, 60, specOf(10, 110, 1));
    expect(result.status).toBe('broken');
    expect(result.broken?.pair).toEqual({ from: 69, raised: 70 });
  });
});

describe('Direction path: an output that is not a number (Requirements 9.9, 9.10, 10.6, 10.7)', () => {
  it('an error output stops the probes and breaks with that error and no pair', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at(10)], then: [{ kind: 'error', code: '#DIV/0!' }] }],
      otherwise: [value(1)],
    };
    const { result, port } = await run(fn, 60, specOf(10, 110, 1));
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.status).toBe('broken');
    expect(result.broken?.expected).toEqual({ kind: 'aNumber' });
    expect(result.broken?.actual).toEqual({ kind: 'error', code: '#DIV/0!' });
    expect(result.broken?.inputs).toEqual([{ cell: cell('A1'), value: 10 }]);
    expect(result.broken?.pair).toBeUndefined();
    expect(result.scenariosTried).toBe(2);
    expect(port.log[1]?.inputs).toEqual([at(10)]);
  });

  it('a text output breaks the same way', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at(10)], then: [{ kind: 'value', value: 'oops' }] }],
      otherwise: [value(1)],
    };
    const result = await resultOf(fn, 60, specOf(10, 110, 1));
    expect(result.broken?.actual).toEqual({ kind: 'text', value: 'oops' });
    expect(result.broken?.expected).toEqual({ kind: 'aNumber' });
  });

  it('a cap of 0 gives the noNarrowing note and sends nothing after the break', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at(10)], then: [{ kind: 'value', value: 'oops' }] }],
      otherwise: [value(1)],
    };
    const { result, port } = await run(fn, 60, specOf(10, 110, 1), {
      config: { probeBudget: 2000, narrowingCap: 0 },
    });
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.broken?.note).toBe('noNarrowing');
    expect(port.log).toHaveLength(2);
  });
});

describe('Direction path: Holds (Requirement 12.5)', () => {
  it('no break gives Holds with Scenarios_Tried of the baseline and every probe', async () => {
    const { result, port } = await run(flat, 60, specOf(10, 110, 1));
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.status).toBe('holds');
    expect(result.scenariosTried).toBe(101);
    expect(port.log).toHaveLength(101);
  });

  it('stops at the probe budget', async () => {
    const result = await resultOf(flat, 60, specOf(10, 110, 1), { config: { probeBudget: 5, narrowingCap: 5 } });
    expect(result.status).toBe('holds');
    expect(result.scenariosTried).toBe(6);
  });
});

describe('Direction path: a later cannot-test response (Requirements 12.3, 12.4)', () => {
  it('a probe that cannot be tested gives Can\'t_Test with the cell and reasons', async () => {
    const { result, port } = await run(flat, 60, specOf(10, 110, 1), { port: { cannotTestAt: 2 } });
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.status).toBe('cantTest');
    expect(result.cantTest?.cells).toEqual([{ cell: cell('B1'), reasons: [{ type: 'unparsable' }] }]);
    expect(result.broken).toBeUndefined();
    expect(port.log).toHaveLength(2);
  });

  it('a narrowing run that cannot be tested discards the break found earlier', async () => {
    const { result } = await run(dropAfter(79), 60, specOf(10, 110, 1), {
      config: { probeBudget: 2, narrowingCap: 2000 },
      port: { cannotTestAt: 4 },
    });
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.status).toBe('cantTest');
    expect(result.broken).toBeUndefined();
    expect(result.cantTest?.cells.map((c) => c.cell.address)).toEqual(['B1']);
  });

  it('a probe that cannot be tested after a Breaking_Pair was seen gives Can\'t_Test', async () => {
    // Probes run 10, 110, then drawn ones. Run 2 is 10, run 3 is 110 (drops), run 4 cannot be tested.
    const { result } = await run(dropAfter(79), 60, specOf(10, 110, 1), { port: { cannotTestAt: 4 } });
    if (result === 'stale' || result === 'engineFailed') throw new Error(result);
    expect(result.status).toBe('cantTest');
    expect(result.broken).toBeUndefined();
    // Run 4 is a probe, not a narrowing run, so it counts: the Baseline_Run and three probes (PR #49
    // review round 1, should fix 5).
    expect(result.scenariosTried).toBe(4);
  });
});

describe('Direction path: rejection, engine failure and stale (Requirements 12.2, 12.14)', () => {
  it('a rejected probe gives Not_Run with the rejection', async () => {
    const result = await resultOf(flat, 60, specOf(10, 110, 1), {
      port: { rejectAt: { run: 2, rejection: { code: 'no_workbook' } } },
    });
    expect(result.status).toBe('notRun');
    expect(result.notRun?.rejection).toEqual({ code: 'no_workbook' });
    expect(result.scenariosTried).toBe(2);
  });

  it('an engine failure in a probe returns engineFailed', async () => {
    const { result } = await run(flat, 60, specOf(10, 110, 1), { port: { engineFailAt: 2 } });
    expect(result).toBe('engineFailed');
  });

  it('a rule that turns stale during the probes returns stale', async () => {
    const port = new FakeScenarioPort({ fn: flat });
    const current = (): boolean => port.log.length < 2;
    const result = await checkRule(depsFor(port, 60, { current }), ruleOf(specOf(10, 110, 1)));
    expect(result).toBe('stale');
  });
});
