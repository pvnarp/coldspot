/**
 * `plannedRuns` (spec cold-read-design, Requirement 33, J1): the runs a whole-budget check plans.
 * Limit: the count of the plan, checked against the runs the real check sends through a fake port
 * for a rule that holds (so the check sends its whole plan); not timed.
 */
import { describe, expect, it } from 'vitest';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import { checkRule } from '../check/checkRule';
import type { CheckDeps } from '../check/context';
import type { CheckConfig, RuleSpec } from '../types';
import { plannedRuns } from './plannedRuns';

const num = (address: string, value: number): CellModel => ({ address, kind: 'constant', value: { type: 'number', value } });
const MODEL: WorkbookModel = {
  fileName: 't.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'S',
      visibility: 'visible',
      cells: [num('A1', 1), num('B1', 0), num('C1', 0), { address: 'D1', kind: 'formula', formula: 'A1+B1+C1' }],
    },
  ],
  names: [],
  externalLinks: [],
};
const cell = (address: string): { sheet: string; address: string } => ({ sheet: 'S', address });

const OFFSET: RuleSpec = {
  kind: 'unchanged',
  pattern: 'offsettingPair',
  watched: cell('D1'),
  base: { cell: cell('A1'), probe: { min: 0, max: 10, resolution: 1 } },
  refund: cell('B1'),
  rebooking: cell('C1'),
  refundAmount: { min: 1, max: 6, resolution: 1 },
};
const DIRECTION: RuleSpec = { kind: 'direction', input: { cell: cell('A1'), probe: { min: 0, max: 30, resolution: 1 } }, watched: cell('D1') };

async function sentRuns(spec: RuleSpec, config: CheckConfig): Promise<number> {
  const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [{ kind: 'value', value: 5 }] } });
  const deps: CheckDeps = {
    port,
    index: buildCellIndex(MODEL),
    config,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
    exhaustBudget: true,
  };
  await checkRule(deps, { id: 1, revision: 1, spec });
  return port.log.length;
}

function plan(spec: RuleSpec, budget: number): number {
  const bound = validateBinding(spec, buildCellIndex(MODEL));
  if (!bound.ok) throw new Error('the test rule does not bind');
  return plannedRuns(bound.binding, budget);
}

describe('plannedRuns (J1)', () => {
  it('counts the Baseline_Run, the probes and one Reference for each base of an Offsetting rule', async () => {
    const config = { probeBudget: 2000, narrowingCap: 2000 };
    // 11 bases and 6 refund amounts: 66 changed runs and 11 Reference runs.
    expect(plan(OFFSET, 2000)).toBe(1 + 66 + 11);
    expect(plan(OFFSET, 2000)).toBe(await sentRuns(OFFSET, config));
  });

  it('caps the probe and Reference runs at the budget', async () => {
    expect(plan(OFFSET, 20)).toBe(21);
    expect(plan(OFFSET, 20)).toBe(await sentRuns(OFFSET, { probeBudget: 20, narrowingCap: 20 }));
  });

  it('counts the probes of a Direction rule', async () => {
    const config = { probeBudget: 2000, narrowingCap: 2000 };
    expect(plan(DIRECTION, 2000)).toBe(await sentRuns(DIRECTION, config));
  });
});
