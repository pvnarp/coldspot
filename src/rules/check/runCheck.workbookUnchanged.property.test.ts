/**
 * Feature: rules-check, Property 27: The workbook is unchanged by a Check
 * Validates: Requirements 8.4, 19.6
 *
 * Generator: a small generated workbook with a rule that binds to it (`arbRule`), a probe budget of
 * 0 to 40, a narrowing cap of 0 to 40, and a way to end the Check: it runs to the end, it goes
 * stale after a number of rule-currency reads, or the port rejects every run from a chosen run on.
 * The Check runs through spec 1's real `FormulaEngine` behind the in-process port of task 16.2.
 *
 * Oracle: a full read of every cell of the model (an empty-assignment run with every cell as an
 * output) before and after the Check. The two reads must give equal results. The run time is not
 * compared.
 *
 * Limits: this rests on spec 1's restore after each run. A generated workbook that does not load in
 * full is skipped, and the test asserts that some generated workbooks did load. It does not prove
 * how a browser Worker behaves.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { OutputCell } from '../../model/results';
import type { ScenarioOutcome } from '../../model/results';
import { arbRule } from '../../testing/arbRules';
import { createInProcessEnginePort } from '../../testing/inProcessEnginePort';
import type { InProcessEnginePort } from '../../testing/inProcessEnginePort';
import type { WorkbookModel } from '../../model/workbook';
import { defaultCheckConfig } from '../types';
import type { Rule } from '../types';
import type { CheckDeps, PortResult, ScenarioPort } from './context';
import { runCheck } from './runCheck';

const RUNS = 100;

type Ending =
  | { kind: 'full' }
  | { kind: 'stale'; afterReads: number }
  | { kind: 'reject'; fromRun: number };

const arbEnding: fc.Arbitrary<Ending> = fc.oneof(
  fc.constant<Ending>({ kind: 'full' }),
  fc.integer({ min: 0, max: 30 }).map((afterReads): Ending => ({ kind: 'stale', afterReads })),
  fc.integer({ min: 1, max: 30 }).map((fromRun): Ending => ({ kind: 'reject', fromRun })),
);

function allCells(model: WorkbookModel): OutputCell[] {
  const cells: OutputCell[] = [];
  for (const sheet of model.sheets) {
    for (const cell of sheet.cells) cells.push({ sheet: sheet.name, address: cell.address });
  }
  return cells;
}

async function readAll(enginePort: InProcessEnginePort, outputs: OutputCell[]): Promise<ScenarioOutcome['results']> {
  const answer = await enginePort.port.run({ inputs: [], outputs });
  if (answer.kind !== 'outcome') throw new Error('internal: the full read was not answered');
  return answer.outcome.results;
}

describe('Property 27: The workbook is unchanged by a Check', () => {
  it('a full read of every cell is equal before and after a Check, also when it is cut short', async () => {
    let loaded = 0;
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: 0, max: 40 }),
        arbEnding,
        async ({ model, index, spec }, budget, cap, ending) => {
          let enginePort: InProcessEnginePort;
          try {
            enginePort = await createInProcessEnginePort(model);
          } catch {
            return; // The workbook does not load in full: nothing to check here.
          }
          loaded += 1;
          try {
            const outputs = allCells(model);
            const before = await readAll(enginePort, outputs);

            let runs = 0;
            const port: ScenarioPort = {
              run: async (request): Promise<PortResult> => {
                runs += 1;
                if (ending.kind === 'reject' && runs >= ending.fromRun) {
                  return { kind: 'rejected', rejection: { code: 'no_workbook' } };
                }
                return enginePort.port.run(request);
              },
            };
            let reads = 0;
            const deps: CheckDeps = {
              port,
              index,
              config: { ...defaultCheckConfig, probeBudget: budget, narrowingCap: cap },
              clock: () => 0,
              yieldToPage: () => Promise.resolve(),
              untilNotLoading: () => Promise.resolve(),
              isLoading: () => false,
              isCurrent: () => {
                reads += 1;
                return ending.kind !== 'stale' || reads <= ending.afterReads;
              },
              isCheckCurrent: () => true,
              report: () => undefined,
              checkId: 1,
            };
            const rules: Rule[] = [{ id: 1, revision: 1, spec }];
            await runCheck(deps, rules);

            const after = await readAll(enginePort, outputs);
            expect(after).toEqual(before);
          } finally {
            enginePort.close();
          }
        },
      ),
      { numRuns: RUNS },
    );
    expect(loaded).toBeGreaterThan(0);
  });
});
