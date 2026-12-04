// The check of one rule: validation, the Baseline_Run and the statuses (task 16.3; design, "Check of
// one rule", steps 1 to 3 and 5).
//
// This task covers the binding check, the Baseline_Run, a rejection, an engine failure, a cannot-test
// result in the baseline, a break in the baseline (Direction, Bounds and Totals) and a stale rule.
// The Direction path (task 16.4), the Bounds and Totals paths (task 16.5), the Resort path (task
// 16.6) and the Offsetting path (task 16.7) are built. An exception is not caught here (task 18.2).

import type { ScenarioRejection } from '../../model/rejections';
import type { CellResult, OutputCell, ScenarioRequest } from '../../model/results';
import { validateBinding } from '../binding/validate';
import { cannotTestCells, toObserved } from '../compare/observed';
import type { Observed } from '../compare/observed';
import { judgeBounds, judgeDirectionOutput, judgeTotals, judgeUnchanged } from '../compare/judge';
import type { Judgement } from '../compare/judge';
import { findBreakingPair, narrowPair } from '../narrow/direction';
import type { ProbePoint } from '../narrow/direction';
import { shrinkOffsetting, shrinkScenario } from '../narrow/shrink';
import type { BrokenJudgement, ScenarioJudge } from '../narrow/shrink';
import { buildGrid } from '../probe/grid';
import { probeStream, toRequest } from '../probe/plan';
import type { Probe } from '../probe/plan';
import type {
  BrokenDetail,
  CantTestDetail,
  ResolvedBinding,
  ResolvedCell,
  ResolvedInput,
  Rule,
  RuleId,
  RuleResult,
  Scenario,
  Slot,
} from '../types';
import { CheckContext } from './context';
import type { CheckDeps, RunCounts } from './context';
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

/**
 * The check of one rule. `observe`, when given, receives the rule's live run counts as soon as its
 * CheckContext exists, so `runCheck` can still report Scenarios_Tried when an exception ends the
 * rule (PR #49 review round 1, blocking 1). A result is returned only when the rule is still
 * current after the last `await` (should fix 1).
 */
export async function checkRule(
  deps: CheckDeps,
  rule: Rule,
  observe?: (counts: Readonly<RunCounts>) => void,
): Promise<RuleResult | 'stale' | 'engineFailed'> {
  const result = await checkRuleSteps(deps, rule, observe);
  if (typeof result === 'object' && !(deps.isCheckCurrent() && deps.isCurrent(rule.id, rule.revision))) return 'stale';
  return result;
}

async function checkRuleSteps(
  deps: CheckDeps,
  rule: Rule,
  observe: ((counts: Readonly<RunCounts>) => void) | undefined,
): Promise<RuleResult | 'stale' | 'engineFailed'> {
  // The Check itself first, so a failed binding of an ended Check is stale too (round 2, should fix 4).
  if (!deps.isCheckCurrent() || !deps.isCurrent(rule.id, rule.revision)) return 'stale';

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
  observe?.(ctx.counts);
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

  // Step 4: the probes. Direction (task 16.4) and Bounds and Totals (task 16.5) exist so far;
  // tasks 16.6 and 16.7 add the others, which use the same `runProbes` loop.
  if (binding.kind === 'direction') {
    return directionPath({ ctx, base, tried }, binding, results);
  }
  if (binding.kind === 'bounds' || binding.kind === 'totals') {
    return boundsTotalsPath({ ctx, base, tried }, binding);
  }

  if (binding.kind === 'resort') {
    return resortPath({ ctx, base, tried }, binding, observedAt(results, 0));
  }

  return offsettingPath({ ctx, base, tried }, binding);
}

type Early = RuleResult | 'stale' | 'engineFailed';

/** What a check path needs to build its result. */
interface PathEnv {
  readonly ctx: CheckContext;
  readonly base: { ruleId: RuleId; revision: number };
  /** Scenarios_Tried so far: Baseline_Run, probes and Reference runs, never narrowing runs. */
  readonly tried: () => number;
}

/** A run that ends the check of a rule without a break: shared by every probe path. */
type Halt =
  | { kind: 'stale' }
  | { kind: 'engineFailed' }
  | { kind: 'rejected'; rejection: ScenarioRejection }
  | { kind: 'cannotTest'; cells: CantTestDetail['cells'] };

function haltResult(env: PathEnv, halt: Halt): Early {
  switch (halt.kind) {
    case 'stale':
      return 'stale';
    case 'engineFailed':
      return 'engineFailed';
    case 'rejected':
      return {
        ...env.base,
        status: resolveStatus({ bindingFailed: false, rejected: true, cantTest: false, broken: false }),
        scenariosTried: env.tried(),
        notRun: { rejection: halt.rejection },
      };
    case 'cannotTest':
      return {
        ...env.base,
        status: resolveStatus({ bindingFailed: false, rejected: false, cantTest: true, broken: false }),
        scenariosTried: env.tried(),
        cantTest: { cells: halt.cells },
      };
  }
}

function brokenResult(env: PathEnv, broken: BrokenDetail): RuleResult {
  return {
    ...env.base,
    status: resolveStatus({ bindingFailed: false, rejected: false, cantTest: false, broken: true }),
    scenariosTried: env.tried(),
    broken,
  };
}

function holdsResult(env: PathEnv): RuleResult {
  return {
    ...env.base,
    status: resolveStatus({ bindingFailed: false, rejected: false, cantTest: false, broken: false }),
    scenariosTried: env.tried(),
  };
}

/**
 * The shared probe loop. Sends each probe of the stream as a 'probe' run and hands the answer to
 * `onProbe`, which says whether to go on. A stale rule, an engine failure, a rejection or a
 * cannot-test cell in any answer stops the loop and is returned as a `Halt`; the caller then
 * discards any break it had found so far (Requirement 12, criterion 4).
 */
async function runProbes(
  ctx: CheckContext,
  binding: ResolvedBinding,
  outputs: OutputCell[],
  onProbe: (probe: Probe, results: readonly CellResult[]) => 'continue' | 'stop',
): Promise<Halt | undefined> {
  let found = false;
  for (const probe of probeStream(binding, ctx.deps.config.probeBudget)) {
    const sent = await ctx.send(toRequest(binding, probe, outputs), 'probe');
    if (sent.kind === 'stale' || sent.kind === 'engineFailed') return { kind: sent.kind };
    // After the first break, an exhaustive run only sends the rest of the budget, so the count is real.
    if (found) continue;
    if (sent.kind === 'rejected') return { kind: 'rejected', rejection: sent.rejection };
    const cells = cannotTestCells(outputs, sent.outcome.results);
    if (cells.length > 0) return { kind: 'cannotTest', cells };
    if (onProbe(probe, sent.outcome.results) === 'stop') {
      if (!ctx.deps.exhaustBudget) return undefined;
      found = true;
    }
  }
  return undefined;
}

/**
 * Unchanged, Offsetting_Pair_Pattern (task 16.7; design Decision R7 "Counting", step 4 and N3).
 * For each X the Reference run (X, 0, 0) is sent once, immediately before the first changed run at
 * that X, and only when two runs of budget remain (the Reference and one changed run). It counts as
 * a 'reference' run and is cached, so narrowing reuses it. A changed run (X, -R, +R) is judged with
 * `judgeUnchanged` against the Reference of its X. The first break is shrunk by `shrinkOffsetting`.
 * The stream is lazy, and the budget is checked before each send: the probe and Reference runs
 * together never exceed the Probe_Budget.
 */
async function offsettingPath(
  env: PathEnv,
  binding: Extract<ResolvedBinding, { kind: 'offsetting' }>,
): Promise<Early> {
  const { ctx } = env;
  const budget = ctx.deps.config.probeBudget;
  const outputs: OutputCell[] = [{ sheet: binding.watched.sheet, address: binding.watched.address }];
  const references = new Map<number, Observed>();
  const used = (): number => ctx.counts.probe + ctx.counts.reference;
  let found: { x: number; r: number; judgement: BrokenJudgement } | undefined;

  for (const probe of probeStream(binding, budget)) {
    if ('slots' in probe) throw new Error('internal: an offsetting rule got a scenario of slots');
    let reference = references.get(probe.x);
    if (reference === undefined) {
      // A new X needs the Reference and one changed run.
      if (budget - used() < 2) break;
      const sentRef = await ctx.send(toRequest(binding, { x: probe.x, r: 0 }, outputs), 'reference');
      if (sentRef.kind !== 'outcome') {
        if (found !== undefined && sentRef.kind !== 'stale' && sentRef.kind !== 'engineFailed') break;
        return haltResult(env, sentRef);
      }
      if (cannotTestCells(outputs, sentRef.outcome.results).length > 0) {
        if (found !== undefined) break;
        return haltResult(env, { kind: 'cannotTest', cells: cannotTestCells(outputs, sentRef.outcome.results) });
      }
      reference = observedAt(sentRef.outcome.results, 0);
      references.set(probe.x, reference);
    } else if (budget - used() < 1) {
      break;
    }

    const sent = await ctx.send(toRequest(binding, probe, outputs), 'probe');
    if (sent.kind !== 'outcome') {
      if (found !== undefined && sent.kind !== 'stale' && sent.kind !== 'engineFailed') break;
      return haltResult(env, sent);
    }
    const cells = cannotTestCells(outputs, sent.outcome.results);
    if (cells.length > 0) {
      if (found !== undefined) break;
      return haltResult(env, { kind: 'cannotTest', cells });
    }
    if (found !== undefined) continue;
    const judgement = judgeUnchanged(observedAt(sent.outcome.results, 0), reference);
    if (judgement.broken && found === undefined) {
      found = { x: probe.x, r: probe.r, judgement };
      // An exhaustive run keeps sending the rest of the budget; the first break is the one reported.
      if (!ctx.deps.exhaustBudget) break;
    }
  }
  if (found === undefined) return holdsResult(env);

  const shrunk = await shrinkOffsetting(ctx, binding, found);
  if (shrunk.kind !== 'shrunk') return haltResult(env, shrunk);
  return brokenResult(env, {
    cell: binding.watched,
    inputs: [
      { cell: binding.base.cell, value: shrunk.base },
      { cell: binding.refund, value: shrunk.refund },
      { cell: binding.rebooking, value: shrunk.rebooking },
    ],
    expected: shrunk.judgement.expected,
    actual: shrunk.judgement.actual,
    ...(shrunk.note === undefined ? {} : { note: shrunk.note }),
  });
}

/**
 * Unchanged, Resort_Pattern (task 16.6; design, "Check of one rule" step 4 and N2). The Baseline_Run
 * is the Reference. Each arrangement of the Sort_Block is a probe, judged with `judgeUnchanged`
 * against the Reference. The first break is shrunk by the reset and swap passes. The expected value
 * is the Reference and the actual value is the changed output. A block whose rows are all equal has
 * one arrangement, so the stream is empty and the rule holds with no probe.
 */
async function resortPath(
  env: PathEnv,
  binding: Extract<ResolvedBinding, { kind: 'resort' }>,
  reference: Observed,
): Promise<Early> {
  const { ctx } = env;
  const outputs: OutputCell[] = [{ sheet: binding.watched.sheet, address: binding.watched.address }];
  const judgeOne = (answer: readonly CellResult[]): Judgement | 'cannotTest' => {
    if (cannotTestCells(outputs, answer).length > 0) return 'cannotTest';
    return judgeUnchanged(observedAt(answer, 0), reference);
  };
  const found: { scenario?: Scenario; judgement?: BrokenJudgement } = {};

  const halt = await runProbes(ctx, binding, outputs, (probe, answer) => {
    if (!('slots' in probe)) throw new Error('internal: a resort rule got a pair');
    const judgement = judgeUnchanged(observedAt(answer, 0), reference);
    if (!judgement.broken) return 'continue';
    found.scenario = probe;
    found.judgement = judgement;
    return 'stop';
  });
  if (halt !== undefined) return haltResult(env, halt);
  if (found.scenario === undefined || found.judgement === undefined) return holdsResult(env);

  const shrunk = await shrinkScenario(ctx, binding, found.scenario, { outputs, judge: judgeOne }, found.judgement);
  if (shrunk.kind !== 'shrunk') return haltResult(env, shrunk);

  return brokenResult(env, {
    cell: binding.watched,
    inputs: binding.block.cells.map((cell, i) => ({
      cell,
      value: shrunk.scenario.slots[i] as Slot,
    })),
    expected: shrunk.judgement.expected,
    actual: shrunk.judgement.actual,
    ...(shrunk.note === undefined ? {} : { note: shrunk.note }),
  });
}

/**
 * Bounds and Totals (task 16.5; design, "Check of one rule" step 4 and N2). Sends the probes and
 * stops at the first break, then shrinks it. The expected value is `between` for Bounds, and for
 * Totals the sum of the Row_Cells in the breaking scenario or `notCalculable` naming the first
 * Row_Cell that is an error, text or a boolean (both come from the judging functions).
 */
async function boundsTotalsPath(
  env: PathEnv,
  binding: Extract<ResolvedBinding, { kind: 'bounds' | 'totals' }>,
): Promise<Early> {
  const { ctx } = env;
  const outputs: OutputCell[] = watchedCells(binding).map((c) => ({ sheet: c.sheet, address: c.address }));
  const found: { scenario?: Scenario; judgement?: BrokenJudgement } = {};

  const halt = await runProbes(ctx, binding, outputs, (probe, answer) => {
    if (!('slots' in probe)) throw new Error('internal: a bounds or totals rule got a pair');
    const judgement = judgeBaseline(binding, answer);
    if (!judgement.broken) return 'continue';
    found.scenario = probe;
    found.judgement = judgement;
    return 'stop';
  });
  if (halt !== undefined) return haltResult(env, halt);
  if (found.scenario === undefined || found.judgement === undefined) return holdsResult(env);

  const judge: ScenarioJudge = {
    outputs,
    judge: (answer) => (cannotTestCells(outputs, answer).length > 0 ? 'cannotTest' : judgeBaseline(binding, answer)),
  };
  const shrunk = await shrinkScenario(ctx, binding, found.scenario, judge, found.judgement);
  if (shrunk.kind !== 'shrunk') return haltResult(env, shrunk);

  const watched = watchedCells(binding)[0];
  if (watched === undefined) throw new Error('internal: a rule with no watched cell');
  return brokenResult(env, {
    cell: watched,
    inputs: binding.inputs.map((input, i) => ({
      cell: input.cell,
      value: shrunk.scenario.slots[i] ?? input.load,
    })),
    expected: shrunk.judgement.expected,
    actual: shrunk.judgement.actual,
    ...(shrunk.note === undefined ? {} : { note: shrunk.note }),
  });
}

/**
 * Direction (task 16.4; design, "Check of one rule" step 4 and N1). Judges each probe output on its
 * own first. An output that is not a number stops the probes and goes to `shrinkScenario`. Otherwise
 * the probes run to the end, the lowest-higher-value Breaking_Pair is found and narrowed.
 */
async function directionPath(
  env: PathEnv,
  binding: Extract<ResolvedBinding, { kind: 'direction' }>,
  baselineResults: readonly CellResult[],
): Promise<Early> {
  const { ctx } = env;
  const outputs: OutputCell[] = [{ sheet: binding.watched.sheet, address: binding.watched.address }];

  // The load value is a probed point too: the Baseline_Run answered it, and it was a number.
  const atLoad = observedAt(baselineResults, 0);
  if (atLoad.kind !== 'number') throw new Error('internal: a non-number baseline reached the pair scan');
  const points: ProbePoint[] = [{ value: binding.input.load, out: atLoad.value }];
  const brokenProbe: { found?: { scenario: Scenario; judgement: BrokenJudgement } } = {};

  const halt = await runProbes(ctx, binding, outputs, (probe, answer) => {
    if (!('slots' in probe)) throw new Error('internal: a direction rule got a pair');
    const value = probe.slots[0];
    if (typeof value !== 'number') throw new Error('internal: a direction probe is not a number');
    const observed = observedAt(answer, 0);
    const judgement = judgeDirectionOutput(observed);
    if (judgement.broken) {
      brokenProbe.found = { scenario: probe, judgement };
      return 'stop';
    }
    if (observed.kind !== 'number') throw new Error('internal: a number was expected');
    points.push({ value, out: observed.value });
    return 'continue';
  });
  if (halt !== undefined) return haltResult(env, halt);

  const cell = binding.watched;
  const input = binding.input.cell;

  if (brokenProbe.found !== undefined) {
    const found = brokenProbe.found;
    const judge: ScenarioJudge = {
      outputs,
      judge: (answer) => {
        const first = answer[0];
        if (first === undefined) throw new Error('internal: the engine answered fewer cells than asked');
        const observed = toObserved(first);
        return observed === 'cannotTest' ? 'cannotTest' : judgeDirectionOutput(observed);
      },
    };
    const shrunk = await shrinkScenario(ctx, binding, found.scenario, judge, found.judgement);
    if (shrunk.kind !== 'shrunk') return haltResult(env, shrunk);
    return brokenResult(env, {
      cell,
      inputs: [{ cell: input, value: shrunk.scenario.slots[0] as Slot }],
      expected: shrunk.judgement.expected,
      actual: shrunk.judgement.actual,
      ...(shrunk.note === undefined ? {} : { note: shrunk.note }),
    });
  }

  const pair = findBreakingPair(points);
  if (pair === undefined) return holdsResult(env);

  const grid = buildGrid(binding.input.probe, binding.input.load);
  const a = grid.indexOf(pair.lower.value);
  const b = grid.indexOf(pair.higher.value);
  if (a === undefined || b === undefined) throw new Error('internal: a probed value is not a grid member');
  const narrowed = await narrowPair(ctx, grid, a, b, { binding, points });
  if (narrowed.kind !== 'pair') return haltResult(env, narrowed);
  return brokenResult(env, {
    cell,
    inputs: [{ cell: input, value: narrowed.raised }],
    pair: { from: narrowed.from, raised: narrowed.raised },
    expected: { kind: 'notBelow', value: narrowed.outFrom },
    actual: { kind: 'number', value: narrowed.outRaised },
    ...(narrowed.note === undefined ? {} : { note: narrowed.note }),
  });
}
