// The check of one rule: validation, the Baseline_Run and the statuses (task 16.3; design, "Check of
// one rule", steps 1 to 3 and 5).
//
// This task covers the binding check, the Baseline_Run, a rejection, an engine failure, a cannot-test
// result in the baseline, a break in the baseline (Direction, Bounds and Totals) and a stale rule.
// The probe loops of tasks 16.4 to 16.7 are not here yet: until they are added, a rule whose
// Baseline_Run is clean ends as Holds with `scenariosTried` 1, which is not a claim that any probe
// ran. An exception is not caught here (task 18.2).

import type { CellResult, OutputCell, ScenarioRequest } from '../../model/results';
import { validateBinding } from '../binding/validate';
import { cannotTestCells, toObserved } from '../compare/observed';
import type { Observed } from '../compare/observed';
import { judgeBounds, judgeDirectionOutput, judgeTotals } from '../compare/judge';
import type { Judgement } from '../compare/judge';
import type { ResolvedBinding, ResolvedCell, ResolvedInput, Rule, RuleResult } from '../types';
import { CheckContext } from './context';
import type { CheckDeps } from './context';
import { resolveStatus } from './status';

/** The watched cells of the Baseline_Run: the Watched_Cell, or the Total_Cell then every Row_Cell. */
function watchedCells(binding: ResolvedBinding): ResolvedCell[] {
  return binding.kind === 'totals' ? [binding.total, ...binding.rows] : [binding.watched];
}

/** The Input_Cells of a rule in Rule_Cell_Order. A Resort or Offsetting rule has none to report. */
function inputCells(binding: ResolvedBinding): readonly ResolvedInput[] {
  switch (binding.kind) {
    case 'direction':
      return [binding.input];
    case 'bounds':
    case 'totals':
      return binding.inputs;
    case 'resort':
    case 'offsetting':
      return [];
  }
}

function observedAt(results: readonly CellResult[], i: number): Observed {
  const result = results[i];
  if (result === undefined) throw new Error('internal: the engine answered fewer cells than asked');
  const observed = toObserved(result);
  if (observed === 'cannotTest') throw new Error('internal: a cannot-test result reached a judgement');
  return observed;
}

/** Judges the Baseline_Run. Resort and Offsetting never break at load (design, step 3). */
function judgeBaseline(binding: ResolvedBinding, results: readonly CellResult[]): Judgement {
  switch (binding.kind) {
    case 'direction':
      return judgeDirectionOutput(observedAt(results, 0));
    case 'bounds':
      return judgeBounds(observedAt(results, 0), binding.lower, binding.upper);
    case 'totals':
      return judgeTotals(
        binding.rows.map((cell, i) => ({ cell, value: observedAt(results, i + 1) })),
        observedAt(results, 0),
      );
    case 'resort':
    case 'offsetting':
      return { broken: false };
  }
}

export async function checkRule(
  deps: CheckDeps,
  rule: Rule,
): Promise<RuleResult | 'stale' | 'engineFailed'> {
  if (!deps.isCurrent(rule.id, rule.revision)) return 'stale';

  const base = { ruleId: rule.id, revision: rule.revision };

  // Step 1: validate before any run.
  const validated = validateBinding(rule.spec, deps.index);
  if (!validated.ok) {
    return {
      ...base,
      status: resolveStatus({ bindingFailed: true, rejected: false, cantTest: false, broken: false }),
      scenariosTried: 0,
      notRun: { issues: validated.issues },
    };
  }
  const binding = validated.binding;

  // Step 2: the Baseline_Run, with no assignments and the watched cells as outputs.
  const ctx = new CheckContext(deps, rule.id, rule.revision);
  const outputs: OutputCell[] = watchedCells(binding).map((c) => ({ sheet: c.sheet, address: c.address }));
  const request: ScenarioRequest = { inputs: [], outputs };
  const sent = await ctx.send(request, 'baseline');
  if (sent.kind === 'stale') return 'stale';
  if (sent.kind === 'engineFailed') return 'engineFailed';

  const tried = (): number => ctx.counts.baseline + ctx.counts.probe + ctx.counts.reference;

  if (sent.kind === 'rejected') {
    return {
      ...base,
      status: resolveStatus({ bindingFailed: false, rejected: true, cantTest: false, broken: false }),
      scenariosTried: tried(),
      notRun: { rejection: sent.rejection },
    };
  }

  const results = sent.outcome.results;
  const cells = cannotTestCells(outputs, results);
  if (cells.length > 0) {
    return {
      ...base,
      status: resolveStatus({ bindingFailed: false, rejected: false, cantTest: true, broken: false }),
      scenariosTried: tried(),
      cantTest: { cells },
    };
  }

  // Step 3: a break at load. No probe is sent, and there is nothing to narrow.
  const judged = judgeBaseline(binding, results);
  if (judged.broken) {
    const cell = watchedCells(binding)[0];
    if (cell === undefined) throw new Error('internal: a rule with no watched cell');
    return {
      ...base,
      status: resolveStatus({ bindingFailed: false, rejected: false, cantTest: false, broken: true }),
      scenariosTried: tried(),
      broken: {
        cell,
        inputs: inputCells(binding).map((input) => ({ cell: input.cell, value: input.load })),
        expected: judged.expected,
        actual: judged.actual,
        ...(deps.config.probeBudget === 0 ? { note: 'noNarrowing' as const } : {}),
      },
    };
  }

  // Tasks 16.4 to 16.7 add the probe loops here.
  return {
    ...base,
    status: resolveStatus({ bindingFailed: false, rejected: false, cantTest: false, broken: false }),
    scenariosTried: tried(),
  };
}
