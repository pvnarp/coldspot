/**
 * Unit tests for the Bounds and Totals paths of the check of one rule (task 16.5).
 * Requirements 7.7, 9.6, 9.7, 11.1, 13.7 and 13.8.
 *
 * Limit: the answers come from a table in a fake port, not from the real formula engine, so these
 * tests show the controller's behaviour, not that a real sheet gives these numbers.
 */
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { CellResult } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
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
const at = (address: string, value: number): { sheet: string; address: string; value: number } => ({
  sheet: 'Sheet1',
  address,
  value,
});
const value = (n: number): CellResult => ({ kind: 'value', value: n });
const empty: CellResult = { kind: 'value', value: null };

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

function depsFor(port: FakeScenarioPort, config: CheckConfig): CheckDeps {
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

async function run(
  fn: SheetFunction,
  spec: RuleSpec,
  config: CheckConfig = defaultCheckConfig,
): Promise<{ result: RuleResult; port: FakeScenarioPort }> {
  const port = new FakeScenarioPort({ fn });
  const rule: Rule = { id: 1, revision: 1, spec };
  const result = await checkRule(depsFor(port, config), rule);
  if (result === 'stale' || result === 'engineFailed') throw new Error(`expected a result, got ${result}`);
  return { result, port };
}

describe('checkRule: Bounds probes (task 16.5)', () => {
  it('a break at one cell stops at the first break and reports the Breaking_Input', async () => {
    const fn: SheetFunction = { rows: [{ when: [at('A2', 10)], then: [value(500)] }], otherwise: [value(10)] };
    const { result, port } = await run(fn, boundsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.cell).toEqual(cell('B1'));
    expect(result.broken?.inputs).toEqual([
      { cell: cell('A1'), value: 5 },
      { cell: cell('A2'), value: 10 },
    ]);
    expect(result.broken?.expected).toEqual({ kind: 'between', lower: 0, upper: 100 });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 500 });
    // Baseline_Run, then A1 min, A1 max, A2 min and A2 max: the break is the fifth run. Narrowing
    // runs are not counted.
    expect(result.scenariosTried).toBe(5);
    expect(port.log.length).toBeGreaterThanOrEqual(5);
    expect(isPlainData(result)).toBe(true);
  });

  it('a break that only a drawn probe finds is reduced to the one cell that matters', async () => {
    const fn: SheetFunction = { rows: [{ when: [at('A2', 4)], then: [value(500)] }], otherwise: [value(10)] };
    const { result } = await run(fn, boundsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.inputs).toEqual([
      { cell: cell('A1'), value: 5 },
      { cell: cell('A2'), value: 4 },
    ]);
  });

  it('a budget with narrowing off keeps the first break and gives the noNarrowing note', async () => {
    const fn: SheetFunction = { rows: [{ when: [at('A2', 10)], then: [value(500)] }], otherwise: [value(10)] };
    const { result, port } = await run(fn, boundsSpec, { probeBudget: 2000, narrowingCap: 0 });
    expect(result.broken?.note).toBe('noNarrowing');
    expect(port.log).toHaveLength(5);
  });

  it('no break gives Holds, and every run sent is counted', async () => {
    const { result, port } = await run({ rows: [], otherwise: [value(10)] }, boundsSpec);
    expect(result.status).toBe('holds');
    expect(result.broken).toBeUndefined();
    expect(result.scenariosTried).toBe(port.log.length);
    expect(result.scenariosTried).toBeGreaterThan(1);
  });

  it('an output that is not a number breaks the rule', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at('A1', 10)], then: [{ kind: 'error', code: '#DIV/0!' }] }],
      otherwise: [value(10)],
    };
    const { result } = await run(fn, boundsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.actual).toEqual({ kind: 'error', code: '#DIV/0!' });
  });
});

describe('checkRule: Totals probes (task 16.5)', () => {
  const baseline = [value(12), value(5), value(7)];

  it('a Total_Cell that differs from the sum of the Row_Cells breaks', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at('A1', 10)], then: [value(99), value(20), value(14)] }],
      otherwise: baseline,
    };
    const { result } = await run(fn, totalsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.cell).toEqual(cell('B3'));
    expect(result.broken?.inputs).toEqual([{ cell: cell('A1'), value: 10 }]);
    expect(result.broken?.expected).toEqual({ kind: 'sum', value: 34 });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 99 });
  });

  it('an empty Row_Cell counts as 0', async () => {
    const holds: SheetFunction = {
      rows: [{ when: [at('A1', 10)], then: [value(5), value(5), empty] }],
      otherwise: baseline,
    };
    expect((await run(holds, totalsSpec)).result.status).toBe('holds');

    const breaks: SheetFunction = {
      rows: [{ when: [at('A1', 10)], then: [value(6), value(5), empty] }],
      otherwise: baseline,
    };
    const { result } = await run(breaks, totalsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.expected).toEqual({ kind: 'sum', value: 5 });
  });

  it('an error Row_Cell is named as not calculable', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at('A1', 10)], then: [value(12), value(5), { kind: 'error', code: '#N/A' }] }],
      otherwise: baseline,
    };
    const { result } = await run(fn, totalsSpec);
    expect(result.status).toBe('broken');
    expect(result.broken?.expected).toEqual({
      kind: 'notCalculable',
      cell: cell('B2'),
      got: { kind: 'error', code: '#N/A' },
    });
  });

  it('no break gives Holds', async () => {
    expect((await run({ rows: [], otherwise: baseline }, totalsSpec)).result.status).toBe('holds');
  });

  it('a cannot-test answer while narrowing gives Can\'t_Test and discards the break', async () => {
    const cannot: CellResult = { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] };
    const fn: SheetFunction = {
      rows: [
        { when: [at('A1', 0)], then: [value(99), value(5), value(7)] },
        // Narrowing from 0 toward the load value 5 tries index 3 first.
        { when: [at('A1', 3)], then: [value(12), cannot, value(7)] },
      ],
      otherwise: baseline,
    };
    const { result } = await run(fn, totalsSpec);
    expect(result.status).toBe('cantTest');
    expect(result.cantTest?.cells.map((c) => c.cell.address)).toEqual(['B1']);
    expect(result.broken).toBeUndefined();
  });
});
