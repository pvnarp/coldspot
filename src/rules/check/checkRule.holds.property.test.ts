/**
 * Feature: rules-check, Property 22: Holds is clean
 * Validates: Requirements 12.2, 12.11, 14.4, 19.4, 19.5
 *
 * Generator: a rule of every kind and pattern (`arbRule`) with a probe budget of 0 to 30 and a
 * narrowing cap of 0 to 30, and a "clean" sheet function chosen from the resolved binding so that
 * no scenario can break the rule:
 * - Direction, Resort and Offsetting: the Watched_Cell answers one generated whole number whatever
 *   the inputs (never lower at a higher value, never different from the Reference);
 * - Bounds: the Watched_Cell answers the lower bound, the upper bound or their midpoint;
 * - Totals: each Row_Cell answers a generated whole number or an empty value, and the Total_Cell
 *   answers their sum.
 *
 * Oracle, written here and not taken from the code under test: the port records every request with
 * its answers, and a separate judge in this file evaluates each recorded scenario (no cannot-test,
 * no error, bounds respected, total equal to the sum of the rows, one value everywhere for the
 * Unchanged kinds).
 *
 * Checks: the oracle finds every scenario sent clean; the result is Holds with no broken, can't
 * test or not-run detail; `scenariosTried` equals the runs sent; the Baseline_Run was sent; the
 * probe and Reference runs sent stay within the budget, and a budget of 0 sends only the
 * Baseline_Run. Because every scenario is clean, no rule is Broken, Can't test or Not_Run.
 *
 * Limits: answers come from a table in a double port, not the real engine. "Every budgeted probe
 * run" is checked as an upper bound (a small probe space may use fewer runs than the budget); the
 * exact count is covered by Property 11.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../../model/results';
import { arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, ResolvedBinding, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;

interface Clean {
  /** One whole number for the single-output kinds. */
  readonly constant: number;
  /** Pick 0, 1 or 2 for the Bounds answer. */
  readonly boundsPick: number;
  /** Row answers for Totals: a whole number, or null for an empty cell. */
  readonly rowAnswers: readonly (number | null)[];
}

const arbClean: fc.Arbitrary<Clean> = fc.record({
  constant: fc.integer({ min: -1000, max: 1000 }),
  boundsPick: fc.integer({ min: 0, max: 2 }),
  rowAnswers: fc.array(fc.option(fc.integer({ min: -100, max: 100 }), { nil: null }), {
    minLength: 1,
    maxLength: 8,
  }),
});

function answerFor(binding: ResolvedBinding, clean: Clean): CellResult[] {
  switch (binding.kind) {
    case 'bounds': {
      const values = [binding.lower, binding.upper, (binding.lower + binding.upper) / 2];
      const value = values[clean.boundsPick] ?? binding.lower;
      return [{ kind: 'value', value }];
    }
    case 'totals': {
      const rows = binding.rows.map((_cell, i): number | null => clean.rowAnswers[i % clean.rowAnswers.length] ?? 0);
      const sum = rows.reduce<number>((acc, v) => acc + (v ?? 0), 0);
      return [
        { kind: 'value', value: sum },
        ...rows.map((value): CellResult => ({ kind: 'value', value })),
      ];
    }
    default:
      return [{ kind: 'value', value: clean.constant }];
  }
}

interface Sent {
  readonly request: ScenarioRequest;
  readonly results: readonly CellResult[];
}

class CleanPort implements ScenarioPort {
  readonly sent: Sent[] = [];
  private readonly results: readonly CellResult[];

  constructor(results: readonly CellResult[]) {
    this.results = results;
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    const results = structuredClone([...this.results]);
    this.sent.push({ request: structuredClone(request), results: structuredClone(results) });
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

/** The independent judge: true when the scenario is clean for the binding. */
function cleanByOracle(binding: ResolvedBinding, sent: Sent, first: Sent): boolean {
  const values: number[] = [];
  for (const r of sent.results) {
    if (r.kind === 'cannotTest' || r.kind === 'error') return false;
    if (r.value !== null && typeof r.value !== 'number') return false;
    values.push(r.value ?? 0);
  }
  if (binding.kind === 'bounds') {
    const v = values[0];
    return v !== undefined && v >= binding.lower - 0.000001 && v <= binding.upper + 0.000001;
  }
  if (binding.kind === 'totals') {
    const [total, ...rows] = values;
    if (total === undefined) return false;
    return Math.abs(total - rows.reduce((a, b) => a + b, 0)) <= 0.000001;
  }
  // Direction, Resort and Offsetting: the output never differs from the first run's output.
  const a = values[0];
  const b = first.results[0];
  return a !== undefined && b !== undefined && b.kind === 'value' && a === (b.value ?? 0);
}

describe('Property 22: Holds is clean', () => {
  it('a rule over a function that never breaks is Holds, with every scenario clean', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbRule,
        arbClean,
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 0, max: 30 }),
        async ({ index, spec }, clean, budget, cap) => {
          const validated = validateBinding(spec, index);
          if (!validated.ok) throw new Error('arbRule gave a rule that does not validate');
          const binding = validated.binding;
          const port = new CleanPort(answerFor(binding, clean));
          const result = await checkRule(depsFor(port, index, { probeBudget: budget, narrowingCap: cap }), ruleOf(spec));
          if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

          const first = port.sent[0];
          if (first === undefined) throw new Error('no Baseline_Run was sent');
          // The Baseline_Run changes nothing.
          expect(first.request.inputs).toEqual([]);

          // The independent oracle finds every scenario sent clean.
          for (const sent of port.sent) expect(cleanByOracle(binding, sent, first)).toBe(true);

          // So the rule Holds, and carries no other detail.
          expect(result.status).toBe('holds');
          expect(result.broken).toBeUndefined();
          expect(result.cantTest).toBeUndefined();
          expect(result.notRun).toBeUndefined();

          // The runs counted are the runs sent, and the probes stay inside the budget.
          expect(result.scenariosTried).toBe(port.sent.length);
          expect(port.sent.length - 1).toBeLessThanOrEqual(budget);
          if (budget === 0) expect(port.sent.length).toBe(1);

          // Nothing was narrowed: a clean rule has no break to narrow.
          expect(port.sent.length).toBe(result.scenariosTried);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('a Direction rule over a constant function holds with the Baseline_Run and its probes', async () => {
    const spec: RuleSpec = {
      kind: 'direction',
      input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 10, resolution: 1 } },
      watched: { sheet: 'Sheet1', address: 'B1' },
    };
    const index: CellIndex = (
      await import('../cellIndex')
    ).buildCellIndex({
      fileName: 'test.xlsx',
      date1904: false,
      sheets: [
        {
          name: 'Sheet1',
          visibility: 'visible',
          cells: [
            { address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } },
            { address: 'B1', kind: 'formula', formula: 'A1*2' },
          ],
        },
      ],
      names: [],
      externalLinks: [],
    });
    const port = new CleanPort([{ kind: 'value', value: 7 }]);
    const result = await checkRule(depsFor(port, index, { probeBudget: 5, narrowingCap: 5 }), ruleOf(spec));
    if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);
    expect(result.status).toBe('holds');
    expect(result.scenariosTried).toBe(6);
    expect(port.sent.length).toBe(6);
  });
});
