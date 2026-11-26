/**
 * Feature: rules-check, Property 23: Can't test sends no probes and lists cells in order
 * Validates: Requirements 9.4, 12.4, 12.5, 12.7, 12.8, 12.9
 *
 * Generator: a rule of every kind and pattern (`arbRule`), a probe budget of 0 to 30, a narrowing
 * cap of 0 to 30, a run number (1 is the Baseline_Run, later numbers are probe or Reference runs),
 * a non-empty choice of which output cells answer cannot-test in that run (so a Row_Cell of a
 * Totals rule can be the only one), and a reason for each such cell. Every other run answers with a
 * clean value, so no scenario breaks the rule before the cannot-test result appears.
 *
 * Oracle, written here and not taken from the code under test: the port's request log and the
 * outputs of the request at the chosen run. When the chosen run was sent, the rule must be Can't
 * test, nothing may be sent after it, no break may be shown, and the cells must be exactly the
 * masked outputs of that request in output order (Total_Cell or Watched_Cell first, then the
 * Row_Cells in rule order) with the reasons the Cell_Results gave. A cannot-test Baseline_Run means
 * exactly one request was sent. When the chosen run is beyond the runs the rule needs, the rule
 * holds.
 *
 * Limits: answers come from a double port, not the real engine, and the clean answers are chosen
 * from the resolved binding so that nothing breaks. Shrinks to the earliest run and fewest cells.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CannotTestReason } from '../../model/findings';
import type { CellResult, ScenarioRequest } from '../../model/results';
import { arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, ResolvedBinding, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;

const REASONS: readonly CannotTestReason[] = [
  { type: 'unparsable' },
  { type: 'arrayFormula' },
  { type: 'matchEmptyText' },
  { type: 'oneCellLookup' },
  { type: 'volatile', functions: ['NOW'] },
  { type: 'unusableName', name: 'Rate' },
];

interface Plan {
  /** The run (counted from 1) that answers cannot-test. */
  readonly run: number;
  /** One entry per possible output (up to 9). Used modulo the output count. */
  readonly mask: readonly boolean[];
  /** The reason index of each output. */
  readonly reasons: readonly number[];
}

const arbPlan: fc.Arbitrary<Plan> = fc.record({
  run: fc.integer({ min: 1, max: 12 }),
  mask: fc.array(fc.boolean(), { minLength: 9, maxLength: 9 }),
  reasons: fc.array(fc.integer({ min: 0, max: REASONS.length - 1 }), { minLength: 9, maxLength: 9 }),
});

/** The clean answer for every output of a request, by kind. */
function cleanAnswer(binding: ResolvedBinding, count: number): CellResult[] {
  if (binding.kind === 'bounds') return [{ kind: 'value', value: binding.lower }];
  if (binding.kind === 'totals') {
    return Array.from({ length: count }, (): CellResult => ({ kind: 'value', value: 0 }));
  }
  return [{ kind: 'value', value: 1 }];
}

/** The outputs that answer cannot-test in a request of `count` outputs: at least one. */
function maskedIndexes(plan: Plan, count: number): number[] {
  const picked: number[] = [];
  for (let i = 0; i < count; i += 1) if (plan.mask[i % plan.mask.length] === true) picked.push(i);
  return picked.length > 0 ? picked : [0];
}

function reasonAt(plan: Plan, i: number): CannotTestReason {
  const n = plan.reasons[i % plan.reasons.length] ?? 0;
  return REASONS[n] ?? { type: 'unparsable' };
}

class LateCannotTestPort implements ScenarioPort {
  readonly log: ScenarioRequest[] = [];
  private readonly binding: ResolvedBinding;
  private readonly plan: Plan;

  constructor(binding: ResolvedBinding, plan: Plan) {
    this.binding = binding;
    this.plan = plan;
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    this.log.push(structuredClone(request));
    const count = request.outputs.length;
    let results: CellResult[];
    if (this.log.length === this.plan.run) {
      const masked = maskedIndexes(this.plan, count);
      results = request.outputs.map((_o, i): CellResult => {
        if (!masked.includes(i)) return { kind: 'value', value: 0 };
        return { kind: 'cannotTest', reasons: [structuredClone(reasonAt(this.plan, i))] };
      });
    } else {
      results = cleanAnswer(this.binding, count);
    }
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

describe("Property 23: Can't test sends no probes and lists cells in order", () => {
  it('a cannot-test result at any run gives Can\'t test with the cells in output order', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbPlan,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ({ index, spec }, plan, budget, cap) => {
          const validated = validateBinding(spec, index);
          if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
          const port = new LateCannotTestPort(validated.binding, plan);
          const result = await checkRule(
            depsFor(port, index, { probeBudget: budget, narrowingCap: cap }),
            ruleOf(spec),
          );
          if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

          const first = port.log[0];
          if (first === undefined) throw new Error('no Baseline_Run was sent');
          expect(first.inputs).toEqual([]);

          if (port.log.length < plan.run) {
            // The chosen run was never needed: nothing answered cannot-test, so the rule holds.
            expect(result.status).toBe('holds');
            expect(result.cantTest).toBeUndefined();
            return;
          }

          // The chosen run was sent and was the last one: no probe follows a cannot-test result.
          expect(port.log.length).toBe(plan.run);
          if (plan.run === 1) expect(port.log.length).toBe(1);

          expect(result.status).toBe('cantTest');
          expect(result.broken).toBeUndefined();
          expect(result.notRun).toBeUndefined();

          const request = port.log[plan.run - 1];
          if (request === undefined) throw new Error('missing request');
          const expected = maskedIndexes(plan, request.outputs.length).map((i) => {
            const output = request.outputs[i];
            if (output === undefined) throw new Error('missing output');
            return {
              cell: { sheet: output.sheet, address: output.address },
              reasons: [reasonAt(plan, i)],
            };
          });
          expect(result.cantTest?.cells).toEqual(expected);

          // Total_Cell or Watched_Cell comes first in the request, then the Row_Cells in rule order.
          const binding = validated.binding;
          const watched = binding.kind === 'totals' ? [binding.total, ...binding.rows] : [binding.watched];
          expect(request.outputs.map((o) => `${o.sheet}!${o.address}`)).toEqual(
            watched.map((c) => `${c.sheet}!${c.address}`),
          );
        },
      ),
      { numRuns: RUNS },
    );
  });
});
