/**
 * Unit tests for the Unchanged path of the Resort_Pattern in the check of one rule (task 16.6).
 * Requirements 7.8, 8.6, 9.8, 11.1 and 13.4.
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

// A1:A3 hold 5, 3, 8 (six arrangements). A5:A8 hold 1, 2, 3, 4 (24 arrangements, the load one is
// ascending). A10:A12 hold 7, 7, 7 (one arrangement). B1 is the watched formula cell.
const model: WorkbookModel = {
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('A1', 5),
        num('A2', 3),
        num('A3', 8),
        num('A5', 1),
        num('A6', 2),
        num('A7', 3),
        num('A8', 4),
        num('A10', 7),
        num('A11', 7),
        num('A12', 7),
        { address: 'B1', kind: 'formula', formula: 'SUM(A1:A3)' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};
const index = buildCellIndex(model);
const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const at = (address: string, value: number): { sheet: string; address: string; value: number } => ({
  sheet: 'Sheet1',
  address,
  value,
});
const value = (n: number): CellResult => ({ kind: 'value', value: n });

const resortSpec = (range: string): RuleSpec => ({
  kind: 'unchanged',
  pattern: 'resort',
  watched: cell('B1'),
  sortBlock: { sheet: 'Sheet1', range },
});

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

describe('checkRule: Resort probes (task 16.6)', () => {
  it('a break on one arrangement stops at the first break and reports the arrangement', async () => {
    // The ascending arrangement 3, 5, 8 is the third run: Baseline_Run, reversed, ascending.
    const fn: SheetFunction = { rows: [{ when: [at('A1', 3)], then: [value(999)] }], otherwise: [value(100)] };
    const { result, port } = await run(fn, resortSpec('A1:A3'));
    expect(result.status).toBe('broken');
    expect(result.broken?.cell).toEqual(cell('B1'));
    expect(result.broken?.inputs).toEqual([
      { cell: cell('A1'), value: 3 },
      { cell: cell('A2'), value: 5 },
      { cell: cell('A3'), value: 8 },
    ]);
    expect(result.broken?.expected).toEqual({ kind: 'observed', value: { kind: 'number', value: 100 } });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 999 });
    expect(result.broken?.note).toBeUndefined();
    expect(result.scenariosTried).toBe(3);
    // The swap pass finds no smaller arrangement that still breaks, and sends nothing for the load one.
    expect(port.log).toHaveLength(3);
    expect(isPlainData(result)).toBe(true);
  });

  it('the Baseline_Run is the Reference: the first request has no assignment', async () => {
    const { port } = await run({ rows: [], otherwise: [value(100)] }, resortSpec('A1:A3'));
    expect(port.log[0]?.inputs).toEqual([]);
    expect(port.log[0]?.outputs).toEqual([cell('B1')]);
  });

  it('a block with all rows equal has one arrangement and sends no probe', async () => {
    const { result, port } = await run({ rows: [], otherwise: [value(100)] }, resortSpec('A10:A12'));
    expect(result.status).toBe('holds');
    expect(result.scenariosTried).toBe(1);
    expect(port.log).toHaveLength(1);
  });

  it('a space smaller than the budget is tried once each', async () => {
    const { result, port } = await run({ rows: [], otherwise: [value(100)] }, resortSpec('A1:A3'));
    expect(result.status).toBe('holds');
    // Six arrangements of three different rows: five probes and the Baseline_Run.
    expect(result.scenariosTried).toBe(6);
    expect(port.log).toHaveLength(6);
    const keys = port.log.map((r) => JSON.stringify(r.inputs));
    expect(new Set(keys).size).toBe(6);
  });

  it('a break is reduced by swaps to fewer moved rows', async () => {
    // Reversed 4, 3, 2, 1 breaks (A5 is 4). The swap pass puts rows 2 and 3 back and keeps it.
    const fn: SheetFunction = { rows: [{ when: [at('A5', 4)], then: [value(999)] }], otherwise: [value(100)] };
    const { result, port } = await run(fn, resortSpec('A5:A8'));
    expect(result.status).toBe('broken');
    expect(result.broken?.inputs).toEqual([
      { cell: cell('A5'), value: 4 },
      { cell: cell('A6'), value: 2 },
      { cell: cell('A7'), value: 3 },
      { cell: cell('A8'), value: 1 },
    ]);
    // Baseline_Run, the reversed probe, and two narrowing runs. Narrowing is not counted.
    expect(result.scenariosTried).toBe(2);
    expect(port.log).toHaveLength(4);
  });

  it('with narrowing off the first break is kept and the noNarrowing note is given', async () => {
    const fn: SheetFunction = { rows: [{ when: [at('A5', 4)], then: [value(999)] }], otherwise: [value(100)] };
    const { result, port } = await run(fn, resortSpec('A5:A8'), { probeBudget: 2000, narrowingCap: 0 });
    expect(result.broken?.note).toBe('noNarrowing');
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([4, 3, 2, 1]);
    expect(port.log).toHaveLength(2);
  });

  it('an error output that differs from the Reference breaks', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at('A1', 8)], then: [{ kind: 'error', code: '#N/A' }] }],
      otherwise: [value(100)],
    };
    const { result } = await run(fn, resortSpec('A1:A3'));
    expect(result.status).toBe('broken');
    expect(result.broken?.actual).toEqual({ kind: 'error', code: '#N/A' });
  });

  it("a cannot-test answer during narrowing gives Can't_Test and discards the break", async () => {
    const cannot: CellResult = { kind: 'cannotTest', reasons: [{ type: 'unparsable' }] };
    const fn: SheetFunction = {
      rows: [
        { when: [at('A5', 4), at('A8', 1), at('A6', 3)], then: [value(999)] },
        { when: [at('A5', 4), at('A8', 1)], then: [cannot] },
      ],
      otherwise: [value(100)],
    };
    const { result } = await run(fn, resortSpec('A5:A8'));
    expect(result.status).toBe('cantTest');
    expect(result.broken).toBeUndefined();
  });
});
