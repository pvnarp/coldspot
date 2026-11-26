/**
 * Unit tests for the check of one rule: validation, the Baseline_Run and the statuses (task 16.3).
 * Requirements 4.17, 4.18, 4.19, 8.1, 12.2, 12.3, 12.4, 12.12, 12.14 and 13.11.
 *
 * Limit: the Direction probe loop exists since task 16.4 (see checkRule.direction.test.ts); the
 * other probe loops (tasks 16.5 to 16.7) do not exist yet, so no test here covers them.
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
const formula = (address: string, text: string): CellModel => ({ address, kind: 'formula', formula: text });

const model: WorkbookModel = {
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('A1', 5), num('A2', 7), formula('B1', 'A1*2'), formula('B2', 'A2*2'), formula('B3', 'B1+B2')],
    },
  ],
  names: [],
  externalLinks: [],
};
const index = buildCellIndex(model);
const probe = { min: 0, max: 10, resolution: 1 };
const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const value = (n: number): CellResult => ({ kind: 'value', value: n });

const directionSpec: RuleSpec = {
  kind: 'direction',
  input: { cell: cell('A1'), probe },
  watched: cell('B1'),
};
const boundsSpec: RuleSpec = {
  kind: 'bounds',
  watched: cell('B1'),
  lower: 0,
  upper: 100,
  inputs: [{ target: { sheet: 'Sheet1', range: 'A1:A2' }, probe }],
};
const totalsSpec: RuleSpec = {
  kind: 'totals',
  total: cell('B3'),
  rows: [{ sheet: 'Sheet1', range: 'B1:B2' }],
  inputs: [{ target: { sheet: 'Sheet1', range: 'A1' }, probe }],
};

const ruleOf = (spec: RuleSpec): Rule => ({ id: 7, revision: 3, spec });
const constantFn = (...answers: CellResult[]): SheetFunction => ({
  rows: [],
  otherwise: answers.length > 0 ? answers : [value(0)],
});

function depsFor(
  port: FakeScenarioPort,
  options: { current?: () => boolean; config?: CheckConfig } = {},
): CheckDeps {
  return {
    port,
    index,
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

async function resultOf(
  port: FakeScenarioPort,
  spec: RuleSpec,
  options: Parameters<typeof depsFor>[1] = {},
): Promise<RuleResult> {
  const result = await checkRule(depsFor(port, options), ruleOf(spec));
  if (result === 'stale' || result === 'engineFailed') throw new Error(`expected a result, got ${result}`);
  return result;
}

const portOf = (fn: SheetFunction, rest: Partial<FakeScenarioPortOptions> = {}): FakeScenarioPort =>
  new FakeScenarioPort({ fn, ...rest });

describe('checkRule: validation (Requirements 4.17, 4.19, 12.12)', () => {
  it('a failed binding gives Not_Run with the issues and sends no run', async () => {
    const port = portOf(constantFn(value(1)));
    const spec: RuleSpec = { ...directionSpec, watched: { sheet: 'Nope', address: 'B1' } } as RuleSpec;
    const result = await resultOf(port, spec);
    expect(result.status).toBe('notRun');
    expect(result.notRun?.issues?.length).toBeGreaterThan(0);
    expect(result.scenariosTried).toBe(0);
    expect(port.log).toHaveLength(0);
    expect(result.ruleId).toBe(7);
    expect(result.revision).toBe(3);
  });
});

describe('checkRule: the Baseline_Run (Requirement 8.1)', () => {
  it('sends empty assignments with the Watched_Cell as output', async () => {
    const port = portOf(constantFn(value(10)));
    await resultOf(port, directionSpec);
    expect(port.log[0]).toEqual({ inputs: [], outputs: [cell('B1')] });
  });

  it('lists the Total_Cell then every Row_Cell for Totals', async () => {
    const port = portOf(constantFn(value(15), value(5), value(7)));
    await resultOf(port, totalsSpec);
    expect(port.log[0]?.outputs).toEqual([cell('B3'), cell('B1'), cell('B2')]);
    expect(port.log[0]?.inputs).toEqual([]);
  });

  it('a clean baseline counts one scenario and the result is plain data', async () => {
    const port = portOf(constantFn(value(10)));
    const result = await resultOf(port, directionSpec, { config: { probeBudget: 0, narrowingCap: 0 } });
    expect(result.scenariosTried).toBe(1);
    expect(result.status).toBe('holds');
    expect(isPlainData(result)).toBe(true);
  });
});

describe('checkRule: rejection, engine failure and stale (Requirements 4.18, 12.14)', () => {
  it('a rejected baseline gives Not_Run with the rejection and no break', async () => {
    const port = portOf(constantFn(value(1)), { rejectAt: { run: 1, rejection: { code: 'no_workbook' } } });
    const result = await resultOf(port, directionSpec);
    expect(result.status).toBe('notRun');
    expect(result.notRun?.rejection).toEqual({ code: 'no_workbook' });
    expect(result.broken).toBeUndefined();
    expect(result.scenariosTried).toBe(1);
  });

  it('an engine failure returns engineFailed', async () => {
    const port = portOf(constantFn(value(1)), { engineFailAt: 1 });
    expect(await checkRule(depsFor(port), ruleOf(directionSpec))).toBe('engineFailed');
  });

  it('a stale revision before the start sends nothing', async () => {
    const port = portOf(constantFn(value(1)));
    const result = await checkRule(depsFor(port, { current: () => false }), ruleOf(directionSpec));
    expect(result).toBe('stale');
    expect(port.log).toHaveLength(0);
  });

  it('a revision that changes during the Baseline_Run gives stale', async () => {
    const port = portOf(constantFn(value(1)));
    let calls = 0;
    const current = (): boolean => {
      calls += 1;
      return calls <= 2;
    };
    const result = await checkRule(depsFor(port, { current }), ruleOf(directionSpec));
    expect(result).toBe('stale');
  });
});

describe('checkRule: cannot test in the baseline (Requirements 12.3, 12.4)', () => {
  it('a cannot-test Watched_Cell gives Can\'t_Test and sends one run only', async () => {
    const port = portOf(constantFn(value(1)), { cannotTestAt: 1 });
    const result = await resultOf(port, directionSpec);
    expect(result.status).toBe('cantTest');
    expect(result.cantTest?.cells).toEqual([{ cell: cell('B1'), reasons: [{ type: 'unparsable' }] }]);
    expect(port.log).toHaveLength(1);
  });

  it('lists only the cannot-test cells, in the order Total_Cell then Row_Cells', async () => {
    const cannot: CellResult = { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] };
    const port = portOf(constantFn(value(15), cannot, cannot));
    const result = await resultOf(port, totalsSpec);
    expect(result.status).toBe('cantTest');
    expect(result.cantTest?.cells.map((c) => c.cell.address)).toEqual(['B1', 'B2']);
    expect(result.broken).toBeUndefined();
    expect(port.log).toHaveLength(1);
  });

  it('a cannot-test Row_Cell alone is listed with the Total_Cell clean', async () => {
    const cannot: CellResult = { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] };
    const port = portOf(constantFn(value(15), value(5), cannot));
    const result = await resultOf(port, totalsSpec);
    expect(result.cantTest?.cells.map((c) => c.cell.address)).toEqual(['B2']);
  });
});

describe('checkRule: a break in the Baseline_Run (Requirement 13.11)', () => {
  it('Direction: a text output breaks, with the load value as the Breaking_Input', async () => {
    const port = portOf(constantFn({ kind: 'value', value: 'oops' }));
    const result = await resultOf(port, directionSpec);
    expect(result.status).toBe('broken');
    expect(result.broken).toEqual({
      cell: cell('B1'),
      inputs: [{ cell: cell('A1'), value: 5 }],
      expected: { kind: 'aNumber' },
      actual: { kind: 'text', value: 'oops' },
    });
    expect(result.broken?.pair).toBeUndefined();
    expect(port.log).toHaveLength(1);
    expect(isPlainData(result)).toBe(true);
  });

  it('Bounds: lists every Input_Cell load value, with no note when the budget is above 0', async () => {
    const port = portOf(constantFn(value(500)));
    const result = await resultOf(port, boundsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.inputs).toEqual([
      { cell: cell('A1'), value: 5 },
      { cell: cell('A2'), value: 7 },
    ]);
    expect(result.broken?.expected).toEqual({ kind: 'between', lower: 0, upper: 100 });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 500 });
    expect(result.broken && 'note' in result.broken).toBe(false);
    expect(port.log).toHaveLength(1);
  });

  it('Bounds: a budget of 0 gives the noNarrowing note', async () => {
    const port = portOf(constantFn(value(500)));
    const result = await resultOf(port, boundsSpec, {
      config: { probeBudget: 0, narrowingCap: 0 },
    });
    expect(result.broken?.note).toBe('noNarrowing');
  });

  it('Bounds: a value at the limit holds', async () => {
    const port = portOf(constantFn(value(100)));
    expect((await resultOf(port, boundsSpec)).status).toBe('holds');
  });

  it('Totals: a Total_Cell that differs from the sum breaks, and the sum is expected', async () => {
    const port = portOf(constantFn(value(99), value(5), value(7)));
    const result = await resultOf(port, totalsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.cell).toEqual(cell('B3'));
    expect(result.broken?.expected).toEqual({ kind: 'sum', value: 12 });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 99 });
    expect(result.broken?.inputs).toEqual([{ cell: cell('A1'), value: 5 }]);
  });

  it('Totals: a Total_Cell that matches the sum holds', async () => {
    const port = portOf(constantFn(value(12), value(5), value(7)));
    expect((await resultOf(port, totalsSpec)).status).toBe('holds');
  });

  it('Totals: an error Row_Cell is named as not calculable', async () => {
    const error: CellResult = { kind: 'error', code: '#DIV/0!' };
    const port = portOf(constantFn(value(12), value(5), error));
    const result = await resultOf(port, totalsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.expected).toEqual({
      kind: 'notCalculable',
      cell: cell('B2'),
      got: { kind: 'error', code: '#DIV/0!' },
    });
  });
});
