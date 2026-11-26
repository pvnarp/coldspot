/**
 * Unit tests for the Unchanged path of the Offsetting_Pair_Pattern in the check of one rule
 * (task 16.7). Requirements 7.9, 8.2, 8.5, 9.8, 11.5 and 14.2.
 *
 * Limit: the answers come from a table in a fake port, not from the real formula engine, so these
 * tests show the controller's behaviour, not that a real sheet gives these numbers.
 */
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import type { CellResult, ScenarioRequest } from '../../model/results';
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

function modelWith(refundLoad: number, rebookingLoad: number): WorkbookModel {
  return {
    fileName: 'test.xlsx',
    date1904: false,
    sheets: [
      {
        name: 'Sheet1',
        visibility: 'visible',
        cells: [
          num('A1', 1),
          num('B1', refundLoad),
          num('C1', rebookingLoad),
          { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' },
        ],
      },
    ],
    names: [],
    externalLinks: [],
  };
}

const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const at = (address: string, value: number): { sheet: string; address: string; value: number } => ({
  sheet: 'Sheet1',
  address,
  value,
});
const value = (n: number): CellResult => ({ kind: 'value', value: n });

// The Base_Cell grid is 0, 1, 2 (load 1). The refund amounts are 1 and 2. The required X order is
// 1 (load), 0 (min), 2 (max); the required R order is 1, 2.
const spec: RuleSpec = {
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched: cell('D1'),
  base: { cell: cell('A1'), probe: { min: 0, max: 2, resolution: 1 } },
  refund: cell('B1'),
  rebooking: cell('C1'),
  refundAmount: { min: 1, max: 2, resolution: 1 },
};

function depsFor(port: FakeScenarioPort, model: WorkbookModel, config: CheckConfig): CheckDeps {
  return {
    port,
    index: buildCellIndex(model),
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
  options: { config?: CheckConfig; model?: WorkbookModel } = {},
): Promise<{ result: RuleResult; port: FakeScenarioPort }> {
  const port = new FakeScenarioPort({ fn });
  const rule: Rule = { id: 1, revision: 1, spec };
  const result = await checkRule(
    depsFor(port, options.model ?? modelWith(0, 0), options.config ?? defaultCheckConfig),
    rule,
  );
  if (result === 'stale' || result === 'engineFailed') throw new Error(`expected a result, got ${result}`);
  return { result, port };
}

/** A request as (X, refund, rebooking), or 'none' for the Baseline_Run. */
function shape(request: ScenarioRequest): string {
  if (request.inputs.length === 0) return 'none';
  const get = (address: string): unknown => request.inputs.find((a) => a.address === address)?.value;
  return `${String(get('A1'))},${String(get('B1'))},${String(get('C1'))}`;
}

const clean: SheetFunction = { rows: [], otherwise: [value(100)] };

describe('checkRule: Offsetting probes (task 16.7)', () => {
  it('sends the Baseline_Run, then each Reference just before the first changed run at its X', async () => {
    const { result, port } = await run(clean);
    expect(port.log.map(shape)).toEqual([
      'none',
      '1,0,0',
      '1,-1,1',
      '1,-2,2',
      '0,0,0',
      '0,-1,1',
      '0,-2,2',
      '2,0,0',
      '2,-1,1',
      '2,-2,2',
    ]);
    expect(result.status).toBe('holds');
    expect(port.log[0]?.outputs).toEqual([cell('D1')]);
  });

  it('puts loadDerived first when the load values offset each other', async () => {
    const { port } = await run(clean, { model: modelWith(-3, 3) });
    const shapes = port.log.map(shape);
    expect(shapes[1]).toBe('1,0,0');
    expect(shapes[2]).toBe('1,-3,3');
  });

  it('never sends a Reference twice and never sends R equal to 0 in a changed run', async () => {
    const { port } = await run(clean);
    const shapes = port.log.map(shape);
    expect(new Set(shapes).size).toBe(shapes.length);
    const references = shapes.filter((s) => s.endsWith(',0,0'));
    expect(references).toHaveLength(3);
    for (const request of port.log.slice(1)) {
      const rebooking = request.inputs.find((a) => a.address === 'C1')?.value;
      const isReference = shape(request).endsWith(',0,0');
      if (!isReference) expect(rebooking).not.toBe(0);
    }
  });

  it('counts each Reference once in scenariosTried when it serves several R', async () => {
    const { result } = await run(clean);
    // 1 Baseline_Run, 3 Reference runs and 6 changed runs.
    expect(result.scenariosTried).toBe(10);
    expect(isPlainData(result)).toBe(true);
  });

  it('a break at the first changed run needs no narrowing and reports the three cell values', async () => {
    const fn: SheetFunction = {
      rows: [{ when: [at('A1', 1), at('B1', -1), at('C1', 1)], then: [value(999)] }],
      otherwise: [value(100)],
    };
    const { result, port } = await run(fn);
    expect(port.log.map(shape)).toEqual(['none', '1,0,0', '1,-1,1']);
    expect(result.status).toBe('broken');
    expect(result.broken?.cell).toEqual(cell('D1'));
    expect(result.broken?.inputs).toEqual([
      { cell: cell('A1'), value: 1 },
      { cell: cell('B1'), value: -1 },
      { cell: cell('C1'), value: 1 },
    ]);
    expect(result.broken?.expected).toEqual({ kind: 'observed', value: { kind: 'number', value: 100 } });
    expect(result.broken?.actual).toEqual({ kind: 'number', value: 999 });
    expect(result.broken?.note).toBeUndefined();
    expect(result.scenariosTried).toBe(3);
  });

  it('a break at a later X is judged against that X own Reference', async () => {
    // The Reference at X = 0 answers 50, and so does the changed run at X = 0, so it holds there.
    const fn: SheetFunction = {
      rows: [
        { when: [at('A1', 0), at('B1', 0), at('C1', 0)], then: [value(50)] },
        { when: [at('A1', 0)], then: [value(50)] },
        { when: [at('A1', 2), at('B1', -2), at('C1', 2)], then: [value(7)] },
      ],
      otherwise: [value(100)],
    };
    const { result } = await run(fn);
    expect(result.status).toBe('broken');
    expect(result.broken?.inputs[0]?.value).toBe(2);
    expect(result.broken?.expected).toEqual({ kind: 'observed', value: { kind: 'number', value: 100 } });
  });

  it('stops before a Reference when fewer than two runs of budget remain', async () => {
    // Budget 4: Reference at X = 1 and two changed runs use 3. X = 0 needs 2 and only 1 is left.
    const { result, port } = await run(clean, { config: { probeBudget: 4, narrowingCap: 2000 } });
    expect(port.log.map(shape)).toEqual(['none', '1,0,0', '1,-1,1', '1,-2,2']);
    expect(result.status).toBe('holds');
    expect(result.scenariosTried).toBe(4);
  });

  it('a budget of 0 sends only the Baseline_Run', async () => {
    const { result, port } = await run(clean, { config: { probeBudget: 0, narrowingCap: 2000 } });
    expect(port.log.map(shape)).toEqual(['none']);
    expect(result.scenariosTried).toBe(1);
  });

  it('reuses the cached Reference when narrowing, so it is never sent twice', async () => {
    // Breaks at X = 1 for R = 2 only, and for R = 1 not. Narrowing reduces nothing below R = 2.
    const fn: SheetFunction = {
      rows: [{ when: [at('A1', 1), at('B1', -2), at('C1', 2)], then: [value(999)] }],
      otherwise: [value(100)],
    };
    const { result, port } = await run(fn);
    expect(result.status).toBe('broken');
    const shapes = port.log.map(shape);
    expect(new Set(shapes).size).toBe(shapes.length);
    expect(shapes.filter((s) => s === '1,0,0')).toHaveLength(1);
  });
});
