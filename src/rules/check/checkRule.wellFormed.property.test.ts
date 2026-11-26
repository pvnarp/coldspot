/**
 * Feature: rules-check, Property 14: Every run is a well-formed Scenario_Run
 * Validates: Requirements 8.1, 8.2, 8.3
 *
 * The oracle is the request log of a port written in this file. The port answers each run from a
 * generated list of results (numbers, error values, text, cannot-test), cycling by run number, so
 * the checks cover rules that hold, rules that break and go on to narrowing, rules that cannot be
 * tested and rules that end on a rejection. The oracle for the watched cells is written here from
 * the resolved binding (the Watched_Cell, or the Total_Cell then every Row_Cell).
 *
 * Checks, for every request of one rule:
 * - the first request has an empty assignment list and the watched cells as outputs;
 * - every request has the watched cells, in that order, as outputs;
 * - every request has at most one assignment per cell (sheet and address);
 * - every number assigned is finite, and for every kind except the Resort_Pattern every assigned
 *   value is a number;
 * - the controller reaches the engine through `ScenarioPort.run` only (`CheckDeps` offers nothing
 *   else, and the test gives it nothing else).
 *
 * Limits: the test runs `checkRule` through a double port, not the real engine. "Uses
 * ScenarioPort.run only" is held by the shape of `CheckDeps`, not by a scan of the source.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../../model/findings';
import type { CellResult, ScenarioRequest } from '../../model/results';
import { arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, ResolvedBinding, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;

/** A port that logs every request and answers from a list, cycling by run number. */
class ListPort implements ScenarioPort {
  readonly log: ScenarioRequest[] = [];
  private readonly answers: readonly CellResult[];

  constructor(answers: readonly CellResult[]) {
    this.answers = answers;
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    this.log.push(structuredClone(request));
    const run = this.log.length - 1;
    const results = request.outputs.map((_o, i): CellResult => {
      const answer = this.answers[(run + i) % this.answers.length];
      return answer === undefined ? { kind: 'value', value: 0 } : structuredClone(answer);
    });
    return Promise.resolve({ kind: 'outcome', outcome: { results, runDurationMs: 0 } });
  }
}

function depsFor(port: ScenarioPort, index: CellIndex, config: CheckConfig): CheckDeps {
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

/** The watched cells, written here from the resolved binding. */
function expectedOutputs(binding: ResolvedBinding): { sheet: string; address: string }[] {
  const cells = binding.kind === 'totals' ? [binding.total, ...binding.rows] : [binding.watched];
  return cells.map((c) => ({ sheet: c.sheet, address: c.address }));
}

const arbErrorCode: fc.Arbitrary<ErrorCode> = fc.constantFrom<ErrorCode>('#DIV/0!', '#VALUE!', '#N/A');

const arbAnswer: fc.Arbitrary<CellResult> = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: -50, max: 50 }).map((value): CellResult => ({ kind: 'value', value })) },
  { weight: 1, arbitrary: arbErrorCode.map((code): CellResult => ({ kind: 'error', code })) },
  { weight: 1, arbitrary: fc.constant<CellResult>({ kind: 'value', value: 'text' }) },
  { weight: 1, arbitrary: fc.constant<CellResult>({ kind: 'value', value: null }) },
  {
    weight: 1,
    arbitrary: fc.constant<CellResult>({ kind: 'cannotTest', reasons: [{ type: 'unparsable' }] }),
  },
);

const arbAnswers = fc.array(arbAnswer, { minLength: 1, maxLength: 8 });
const arbBudget = fc.integer({ min: 0, max: 30 });

describe('Property 14: Every run is a well-formed Scenario_Run', () => {
  it('the first run is empty over the watched cells, and every run has one assignment per cell with finite numbers', async () => {
    await fc.assert(
      fc.asyncProperty(arbRule, arbAnswers, arbBudget, arbBudget, async ({ index, spec }, answers, budget, cap) => {
        const validated = validateBinding(spec, index);
        if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
        const binding = validated.binding;
        const port = new ListPort(answers);
        const result = await checkRule(depsFor(port, index, { probeBudget: budget, narrowingCap: cap }), ruleOf(spec));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

        const log = port.log;
        expect(log.length).toBeGreaterThanOrEqual(1);

        const outputs = expectedOutputs(binding);
        expect(log[0]?.inputs).toEqual([]);
        expect(log[0]?.outputs).toEqual(outputs);

        log.forEach((request) => {
          expect(request.outputs).toEqual(outputs);

          const cells = request.inputs.map((a) => `${a.sheet}\u0000${a.address}`);
          expect(new Set(cells).size).toBe(cells.length);

          for (const a of request.inputs) {
            if (typeof a.value === 'number') expect(Number.isFinite(a.value)).toBe(true);
            if (binding.kind !== 'resort') expect(typeof a.value).toBe('number');
          }
        });
      }),
      { numRuns: RUNS },
    );
  });
});
