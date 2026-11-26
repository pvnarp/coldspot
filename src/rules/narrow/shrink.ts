// Shrinking for Bounds, Totals, Resort and a Direction break by a value that is not a number
// (task 14.5; design N2; Requirement 10, criterion 6; Requirement 11, criteria 1, 2, 4, 6, 9, 10
// and 11).
//
// The search tries scenarios nearer the load values: a reset pass, for the Resort pattern a swap
// pass, then a distance pass. It never assumes the break is monotone. Every breaking scenario seen
// is offered to a `Best` holder ordered by the Smallness_Order, and the holder's scenario is the
// one reported.

import type { ScenarioRejection } from '../../model/rejections';
import type { CellResult, OutputCell } from '../../model/results';
import type { CheckContext, SendResult } from '../check/context';
import { judgeUnchanged } from '../compare/judge';
import type { Judgement } from '../compare/judge';
import { absExact, exactOf } from '../compare/exact';
import { cannotTestCells, toObserved } from '../compare/observed';
import { buildGrid, buildRefundGrid } from '../probe/grid';
import { toRequest } from '../probe/plan';
import type {
  CantTestDetail,
  NotNarrowedNote,
  Observed,
  ResolvedBinding,
  ResolvedInput,
  Scenario,
  Slot,
} from '../types';
import { Best, compareOffsetSmallness, compareSmallness } from './smallness';
import type { OffsetSize, ScenarioSize } from './smallness';

/** A rule kind that this module shrinks. The Offsetting_Pair_Pattern has its own search (N3). */
export type ShrinkBinding = Exclude<ResolvedBinding, { kind: 'offsetting' }>;

export type BrokenJudgement = Extract<Judgement, { broken: true }>;

/**
 * How one scenario is judged. `outputs` are the cells asked for in each run. `judge` takes the
 * results in that order and says whether the scenario breaks the rule, or 'cannotTest' when a
 * result cannot be tested.
 */
export interface ScenarioJudge {
  readonly outputs: OutputCell[];
  readonly judge: (results: readonly CellResult[]) => Judgement | 'cannotTest';
}

export type ShrunkScenario =
  | { kind: 'shrunk'; scenario: Scenario; judgement: BrokenJudgement; note?: NotNarrowedNote }
  | { kind: 'rejected'; rejection: ScenarioRejection }
  | { kind: 'cannotTest'; cells: CantTestDetail['cells'] }
  | { kind: 'engineFailed' }
  | { kind: 'stale' };

type Halt = Exclude<ShrunkScenario, { kind: 'shrunk' }> | { kind: 'cap' };

class Stop extends Error {
  constructor(readonly halt: Halt) {
    super('shrink stopped');
  }
}

type Seen = { broken: true; judgement: BrokenJudgement; order: number } | { broken: false };

function sizeOf(slots: readonly Slot[], ref: readonly Slot[], tryOrder: number): ScenarioSize {
  const changedIndexes: number[] = [];
  let totalDistance = 0;
  // The exact distance orders sizes whose plain sums overflow or round alike (PR #48 review round
  // 2, blocking 2). A text or boolean slot adds 1.
  let totalDistanceExact = 0n;
  slots.forEach((value, i) => {
    const load = ref[i];
    if (value === load) return;
    changedIndexes.push(i);
    if (typeof value === 'number' && typeof load === 'number') {
      totalDistance += Math.abs(value - load);
      totalDistanceExact += absExact(exactOf(value) - exactOf(load));
    } else {
      totalDistance += 1;
      totalDistanceExact += exactOf(1);
    }
  });
  return { changedCount: changedIndexes.length, totalDistance, totalDistanceExact, changedIndexes, tryOrder };
}

function inputsOf(binding: ShrinkBinding): readonly ResolvedInput[] {
  switch (binding.kind) {
    case 'direction':
      return [binding.input];
    case 'bounds':
    case 'totals':
      return binding.inputs;
    case 'resort':
      return [];
  }
}

function sameSlots(a: readonly Slot[], b: readonly Slot[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Shrinks the breaking `scenario` (which broke with `startJudgement`) by N2. A run counts against
 * the Narrowing_Cap when it is sent. The search stops with `capRanOut` when it needs a run after
 * the cap is used, and sends nothing with `noNarrowing` when the cap is 0. A scenario this search
 * already ran is not run again. The load scenario is the Baseline_Run, which does not break, so
 * it is never run here. A rejection, a cannot-test result, an engine failure or a stale check
 * ends the search with that outcome.
 */
export async function shrinkScenario(
  ctx: CheckContext,
  binding: ShrinkBinding,
  scenario: Scenario,
  judge: ScenarioJudge,
  startJudgement: BrokenJudgement,
): Promise<ShrunkScenario> {
  const cap = ctx.deps.config.narrowingCap;
  if (cap === 0) {
    return { kind: 'shrunk', scenario, judgement: startJudgement, note: 'noNarrowing' };
  }

  const ref = scenario.ref;
  const best = new Best<{ slots: Slot[]; judgement: BrokenJudgement }, ScenarioSize>(
    compareSmallness,
  );
  const seen = new Map<string, Seen>();
  let nextOrder = 1;
  const startSlots = [...scenario.slots];
  seen.set(JSON.stringify(startSlots), { broken: true, judgement: startJudgement, order: 0 });
  best.offer({ slots: startSlots, judgement: startJudgement }, sizeOf(startSlots, ref, 0));

  const isLoad = (slots: readonly Slot[]): boolean => sameSlots(slots, ref);

  /** Runs one scenario. Returns true when it breaks. Throws `Stop` when the search must end. */
  const breaks = async (slots: Slot[]): Promise<boolean> => {
    const key = JSON.stringify(slots);
    const known = seen.get(key);
    if (known !== undefined) return known.broken;
    const request = toRequest(binding, { slots, ref }, judge.outputs);
    // A cache hit costs nothing, even when the cap is used (PR #48 review round 1, blocking 5).
    if (!ctx.isCached(request) && ctx.counts.narrowing >= cap) throw new Stop({ kind: 'cap' });
    const sent: SendResult = await ctx.send(request, 'narrowing');
    switch (sent.kind) {
      case 'stale':
        throw new Stop({ kind: 'stale' });
      case 'engineFailed':
        throw new Stop({ kind: 'engineFailed' });
      case 'rejected':
        throw new Stop({ kind: 'rejected', rejection: sent.rejection });
      case 'outcome':
        break;
    }
    const verdict = judge.judge(sent.outcome.results);
    if (verdict === 'cannotTest') {
      throw new Stop({ kind: 'cannotTest', cells: cannotTestCells(judge.outputs, sent.outcome.results) });
    }
    const order = nextOrder;
    nextOrder += 1;
    if (!verdict.broken) {
      seen.set(key, { broken: false });
      return false;
    }
    seen.set(key, { broken: true, judgement: verdict, order });
    best.offer({ slots, judgement: verdict }, sizeOf(slots, ref, order));
    return true;
  };

  let note: NotNarrowedNote | undefined;
  try {
    if (binding.kind === 'resort') {
      await swapPass(startSlots, ref, binding.block.cols, isLoad, breaks);
    } else {
      const reset = await resetPass(startSlots, ref, isLoad, breaks);
      await distancePass(reset, ref, inputsOf(binding), isLoad, breaks);
    }
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    if (error.halt.kind !== 'cap') return error.halt;
    note = 'capRanOut';
  }

  const held = best.get();
  if (held === undefined) throw new RangeError('The best scenario is missing');
  return {
    kind: 'shrunk',
    scenario: { slots: held.item.slots, ref },
    judgement: held.item.judgement,
    ...(note === undefined ? {} : { note }),
  };
}

type Breaks = (slots: Slot[]) => Promise<boolean>;

/** Sets changed slots back to their load values, last to first, until a pass keeps nothing. */
async function resetPass(
  start: Slot[],
  ref: readonly Slot[],
  isLoad: (slots: readonly Slot[]) => boolean,
  breaks: Breaks,
): Promise<Slot[]> {
  let cur = start;
  let kept = true;
  while (kept) {
    kept = false;
    for (let i = cur.length - 1; i >= 0; i -= 1) {
      if (cur[i] === ref[i]) continue;
      const candidate = [...cur];
      candidate[i] = ref[i] as Slot;
      if (isLoad(candidate)) continue;
      if (await breaks(candidate)) {
        cur = candidate;
        kept = true;
      }
    }
  }
  return cur;
}

/**
 * Resort pattern: puts a load row back by swapping two rows, last changed row first, and keeps the
 * swap when the scenario still breaks. Each kept swap puts at least one row back.
 */
async function swapPass(
  start: Slot[],
  ref: readonly Slot[],
  cols: number,
  isLoad: (slots: readonly Slot[]) => boolean,
  breaks: Breaks,
): Promise<Slot[]> {
  const rowCount = Math.floor(ref.length / cols);
  const rowOf = (slots: readonly Slot[], r: number): Slot[] => slots.slice(r * cols, (r + 1) * cols);
  const rowsEqual = (a: readonly Slot[], b: readonly Slot[]): boolean => sameSlots(a, b);
  let cur = start;
  let kept = true;
  while (kept) {
    kept = false;
    for (let r = rowCount - 1; r >= 0; r -= 1) {
      const load = rowOf(ref, r);
      if (rowsEqual(rowOf(cur, r), load)) continue;
      for (let j = 0; j < rowCount; j += 1) {
        if (j === r) continue;
        if (!rowsEqual(rowOf(cur, j), load)) continue;
        if (rowsEqual(rowOf(cur, j), rowOf(ref, j))) continue;
        const candidate = [...cur];
        candidate.splice(r * cols, cols, ...rowOf(cur, j));
        candidate.splice(j * cols, cols, ...rowOf(cur, r));
        if (isLoad(candidate)) break;
        if (await breaks(candidate)) {
          cur = candidate;
          kept = true;
        }
        break;
      }
    }
  }
  return cur;
}

/**
 * Bisects each changed numeric slot toward its load value in grid index space. It does not assume
 * one crossing: `hi` always holds a breaking value no farther from the load than before. Text and
 * boolean slots, and slots whose value is not a grid member, are left alone.
 */
async function distancePass(
  start: Slot[],
  ref: readonly Slot[],
  inputs: readonly ResolvedInput[],
  isLoad: (slots: readonly Slot[]) => boolean,
  breaks: Breaks,
): Promise<Slot[]> {
  let cur = start;
  for (let i = 0; i < cur.length; i += 1) {
    const input = inputs[i];
    const value = cur[i];
    const load = ref[i];
    if (input === undefined || typeof value !== 'number' || typeof load !== 'number') continue;
    if (value === load) continue;
    const grid = buildGrid(input.probe, input.load);
    const loIndex = grid.indexOf(load);
    const hiIndex = grid.indexOf(value);
    if (loIndex === undefined || hiIndex === undefined) continue;
    let lo: bigint = loIndex;
    let hi: bigint = hiIndex;
    while ((hi > lo ? hi - lo : lo - hi) > 1n) {
      const mid: bigint = lo + (hi - lo) / 2n;
      const candidate = [...cur];
      candidate[i] = grid.at(mid);
      // The load scenario is the Baseline_Run, which does not break, so it is not run again.
      if (!isLoad(candidate) && (await breaks(candidate))) {
        cur = candidate;
        hi = mid;
      } else {
        lo = mid;
      }
    }
  }
  return cur;
}

// ---- Offsetting_Pair_Pattern (design N3) ----

export type OffsettingBinding = Extract<ResolvedBinding, { kind: 'offsetting' }>;

/** The breaking pair narrowing starts from: base value X, refund amount R (never 0), its judgement. */
export interface OffsetPair {
  readonly x: number;
  readonly r: number;
  readonly judgement: BrokenJudgement;
}

export type ShrunkOffset =
  | {
      kind: 'shrunk';
      x: number;
      r: number;
      /** Base_Cell = X. */
      base: number;
      /** Refund_Cell = -R. */
      refund: number;
      /** Rebooking_Cell = +R. */
      rebooking: number;
      judgement: BrokenJudgement;
      note?: NotNarrowedNote;
    }
  | { kind: 'rejected'; rejection: ScenarioRejection }
  | { kind: 'cannotTest'; cells: CantTestDetail['cells'] }
  | { kind: 'engineFailed' }
  | { kind: 'stale' };

type OffsetHalt = Exclude<ShrunkOffset, { kind: 'shrunk' }> | { kind: 'cap' };

class OffsetStop extends Error {
  constructor(readonly halt: OffsetHalt) {
    super('offset shrink stopped');
  }
}

function shrunkOffset(
  x: number,
  r: number,
  judgement: BrokenJudgement,
  note?: NotNarrowedNote,
): ShrunkOffset {
  return {
    kind: 'shrunk',
    x,
    r,
    base: x,
    // `0 - r` keeps the value at +0 when r is 0, as `toRequest` does.
    refund: 0 - r,
    rebooking: r,
    judgement,
    ...(note === undefined ? {} : { note }),
  };
}

/**
 * Shrinks a breaking (X, R) pair by N3. Step 2 reduces R at the fixed X by bisecting the refund
 * grid index, with a virtual index -1 for R equal to 0 that is never run. Step 3 reduces X toward
 * the Base_Cell load value by bisecting in the Base_Cell grid index space with truncating
 * division, sending the Reference for a new X first when it is not already known (that run counts
 * as a narrowing run). Every breaking pair seen is offered to a `Best` holder ordered by
 * `compareOffsetSmallness`, and the holder's pair is reported. A run counts against the
 * Narrowing_Cap when sent: the search stops with `capRanOut` when it needs a run after the cap is
 * used, and sends nothing with `noNarrowing` when the cap is 0. A rejection, a cannot-test result,
 * an engine failure or a stale check ends the search with that outcome.
 */
export async function shrinkOffsetting(
  ctx: CheckContext,
  binding: OffsettingBinding,
  pair: OffsetPair,
): Promise<ShrunkOffset> {
  const cap = ctx.deps.config.narrowingCap;
  if (cap === 0) return shrunkOffset(pair.x, pair.r, pair.judgement, 'noNarrowing');

  const outputs: OutputCell[] = [{ sheet: binding.watched.sheet, address: binding.watched.address }];
  const loadBase = binding.base.load;
  const best = new Best<{ x: number; r: number; judgement: BrokenJudgement }, OffsetSize>(
    compareOffsetSmallness,
  );
  const seen = new Map<string, boolean>();
  const references = new Map<number, Observed>();
  let nextOrder = 1;
  seen.set(JSON.stringify([pair.x, pair.r]), true);
  const offsetSize = (x: number, r: number, tryOrder: number): OffsetSize => ({
    r,
    xDistance: Math.abs(x - loadBase),
    xDistanceExact: absExact(exactOf(x) - exactOf(loadBase)),
    tryOrder,
  });
  best.offer(pair, offsetSize(pair.x, pair.r, 0));

  /** Sends one request. Throws `OffsetStop` when the search must end. */
  const sendOne = async (request: ReturnType<typeof toRequest>): Promise<Observed> => {
    if (!ctx.isCached(request) && ctx.counts.narrowing >= cap) throw new OffsetStop({ kind: 'cap' });
    const sent: SendResult = await ctx.send(request, 'narrowing');
    switch (sent.kind) {
      case 'stale':
        throw new OffsetStop({ kind: 'stale' });
      case 'engineFailed':
        throw new OffsetStop({ kind: 'engineFailed' });
      case 'rejected':
        throw new OffsetStop({ kind: 'rejected', rejection: sent.rejection });
      case 'outcome':
        break;
    }
    const first = sent.outcome.results[0];
    if (first === undefined) throw new RangeError('The answer has no result for the watched cell');
    const observed = toObserved(first);
    if (observed === 'cannotTest') {
      throw new OffsetStop({ kind: 'cannotTest', cells: cannotTestCells(outputs, sent.outcome.results) });
    }
    return observed;
  };

  const referenceOf = async (x: number): Promise<Observed> => {
    const known = references.get(x);
    if (known !== undefined) return known;
    const observed = await sendOne(toRequest(binding, { x, r: 0 }, outputs));
    references.set(x, observed);
    return observed;
  };

  /** Runs the changed pair (X, R) against the Reference of X. Returns true when it breaks. */
  const breaks = async (x: number, r: number): Promise<boolean> => {
    const key = JSON.stringify([x, r]);
    const known = seen.get(key);
    if (known !== undefined) return known;
    // A Reference is sent only immediately before a changed run at its X (Requirement 7,
    // criterion 9), so a Reference that needs a run also needs room for the changed run after it.
    // Otherwise the search stops here, as when the cap is used (PR #60 review round 1, blocking 1).
    const referenceRequest = toRequest(binding, { x, r: 0 }, outputs);
    const changedRequest = toRequest(binding, { x, r }, outputs);
    if (!references.has(x) && !ctx.isCached(referenceRequest)) {
      const needed = ctx.isCached(changedRequest) ? 1 : 2;
      if (cap - ctx.counts.narrowing < needed) throw new OffsetStop({ kind: 'cap' });
    }
    const reference = await referenceOf(x);
    const changed = await sendOne(changedRequest);
    const verdict = judgeUnchanged(changed, reference);
    const order = nextOrder;
    nextOrder += 1;
    if (!verdict.broken) {
      seen.set(key, false);
      return false;
    }
    seen.set(key, true);
    best.offer(
      { x, r, judgement: verdict },
      offsetSize(x, r, order),
    );
    return true;
  };

  let note: NotNarrowedNote | undefined;
  try {
    // Step 2: reduce R at the fixed X. Index -1 stands for R equal to 0 and is never run.
    const refundGrid = buildRefundGrid(binding.refundAmount, binding.loadDerived);
    const rIndex = refundGrid.indexOf(pair.r);
    let curR = pair.r;
    if (rIndex !== undefined) {
      let lo = -1n;
      let hi: bigint = rIndex;
      while (hi - lo > 1n) {
        const mid: bigint = lo + (hi - lo) / 2n;
        const candidate = refundGrid.at(mid);
        if (await breaks(pair.x, candidate)) {
          hi = mid;
          curR = candidate;
        } else {
          lo = mid;
        }
      }
    }

    // Step 3: reduce X toward the Base_Cell load value at the reduced R.
    const baseGrid = buildGrid(binding.base.probe, loadBase);
    const loIndex = baseGrid.indexOf(loadBase);
    const hiIndex = baseGrid.indexOf(pair.x);
    if (loIndex !== undefined && hiIndex !== undefined && loIndex !== hiIndex) {
      let lo: bigint = loIndex;
      let hi: bigint = hiIndex;
      while ((hi > lo ? hi - lo : lo - hi) > 1n) {
        const mid: bigint = lo + (hi - lo) / 2n;
        if (await breaks(baseGrid.at(mid), curR)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
    }
  } catch (error) {
    if (!(error instanceof OffsetStop)) throw error;
    if (error.halt.kind !== 'cap') return error.halt;
    note = 'capRanOut';
  }

  const held = best.get();
  if (held === undefined) throw new RangeError('The best pair is missing');
  return shrunkOffset(held.item.x, held.item.r, held.item.judgement, note);
}
