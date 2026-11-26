// PR #60 review round 1. Limit: the answers come from a table in a fake port, not from the real
// formula engine.
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { buildCellIndex } from '../cellIndex';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'Sheet1', address });
const value = (n: number): CellResult => ({ kind: 'value', value: n });

const model: WorkbookModel = {
  fileName: 'test.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('A1', 0), num('B1', 0), num('C1', 0), { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' }],
    },
  ],
  names: [],
  externalLinks: [],
};

/** A request as X,refund,rebooking, or 'none' for the Baseline_Run. */
function shape(request: ScenarioRequest): string {
  if (request.inputs.length === 0) return 'none';
  const get = (address: string): unknown => request.inputs.find((a) => a.address === address)?.value;
  return `${String(get('A1'))},${String(get('B1'))},${String(get('C1'))}`;
}

describe('PR #60 review round 1, blocking 1: narrowing never sends a Reference it cannot pair', () => {
  it('stops with capRanOut instead of spending the last narrowing run on a Reference', async () => {
    // Base grid 0 to 6 (load 0), refund amount 1 only, no Load_Derived_Amount, budget and cap 5.
    // Only the changed run at X = 6 breaks. Narrowing tries X = 3 and X = 4 at two runs each,
    // so one run is left: a Reference at X = 5 would have no changed run after it, against
    // Requirement 7, criterion 9 ("immediately before the first changed run at that X").
    const spec: RuleSpec = {
      kind: 'unchanged',
      pattern: 'offsettingPair',
      watched: cell('D1'),
      base: { cell: cell('A1'), probe: { min: 0, max: 6, resolution: 1 } },
      refund: cell('B1'),
      rebooking: cell('C1'),
      refundAmount: { min: 1, max: 1, resolution: 1 },
    };
    const fn: SheetFunction = {
      rows: [
        {
          when: [
            { sheet: 'Sheet1', address: 'A1', value: 6 },
            { sheet: 'Sheet1', address: 'B1', value: -1 },
          ],
          then: [value(1)],
        },
      ],
      otherwise: [value(0)],
    };
    const port = new FakeScenarioPort({ fn });
    const rule: Rule = { id: 1, revision: 1, spec };
    const result = await checkRule(
      {
        port,
        index: buildCellIndex(model),
        config: { ...defaultCheckConfig, probeBudget: 5, narrowingCap: 5 },
        clock: () => 0,
        yieldToPage: () => Promise.resolve(),
        untilNotLoading: () => Promise.resolve(),
        isLoading: () => false,
        isCurrent: () => true,
        isCheckCurrent: () => true,
        report: () => undefined,
        checkId: 1,
      },
      rule,
    );
    expect(port.log.map(shape)).toEqual([
      'none',
      '0,0,0',
      '0,-1,1',
      '6,0,0',
      '6,-1,1',
      '3,0,0',
      '3,-1,1',
      '4,0,0',
      '4,-1,1',
    ]);
    if (result === 'stale' || result === 'engineFailed') throw new Error(`expected a result, got ${result}`);
    expect(result.status).toBe('broken');
    if (result.status !== 'broken') return;
    expect(result.broken?.note).toBe('capRanOut');
    expect(result.broken?.inputs.map((i) => i.value)).toEqual([6, -1, 1]);
  });
});
