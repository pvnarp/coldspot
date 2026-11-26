// Direction narrowing (task 14.3; design N1; Requirement 10, criteria 1 to 5, 9 to 11).
//
// `findBreakingPair` is the scan of N1 step 1. `narrowPair` is the bisection of N1 steps 2 to 4.
// Neither assumes the output rises and falls once.

import type { CheckContext } from '../check/context';
import { cannotTestCells, toObserved } from '../compare/observed';
import type { ResolutionGrid } from '../probe/grid';
import { toRequest } from '../probe/plan';
import { EQUALITY_TOLERANCE } from '../types';
import type { CantTestDetail, NotNarrowedNote, ResolvedBinding } from '../types';
import type { ScenarioRejection } from '../../model/rejections';

export type DirectionBinding = Extract<ResolvedBinding, { kind: 'direction' }>;

/** A probed input value and the number the Watched_Cell showed there. */
export interface ProbePoint {
  readonly value: number;
  readonly out: number;
}

export interface BreakingPair {
  readonly lower: ProbePoint;
  readonly higher: ProbePoint;
}

/**
 * The first adjacent probed pair, in ascending order of value, whose output at the higher value is
 * below the lower's by more than the tolerance. That pair has the lowest higher value. Undefined
 * when no pair breaks. The input is not changed.
 */
export function findBreakingPair(points: readonly ProbePoint[]): BreakingPair | undefined {
  const sorted = [...points].sort((x, y) => x.value - y.value);
  for (let i = 1; i < sorted.length; i += 1) {
    const lower = sorted[i - 1]!;
    const higher = sorted[i]!;
    if (lower.out - higher.out > EQUALITY_TOLERANCE) return { lower, higher };
  }
  return undefined;
}

/** What `narrowPair` needs besides the grid: the rule and the outputs already known. */
export interface PairTarget {
  readonly binding: DirectionBinding;
  /** Probed points (value and number output). Must hold the values at `a` and `b`. */
  readonly points: readonly ProbePoint[];
}

export type NarrowedPair =
  | {
      kind: 'pair';
      a: bigint;
      b: bigint;
      from: number;
      raised: number;
      outFrom: number;
      outRaised: number;
      note?: NotNarrowedNote;
    }
  | { kind: 'rejected'; rejection: ScenarioRejection }
  | { kind: 'cannotTest'; cells: CantTestDetail['cells'] }
  | { kind: 'engineFailed' }
  | { kind: 'stale' };

const breaks = (lowerOut: number, higherOut: number): boolean =>
  lowerOut - higherOut > EQUALITY_TOLERANCE;

/**
 * Narrows the Breaking_Pair at grid indexes (a, b) toward adjacent members. Takes the member nearest
 * the middle, keeps (a, middle) when it breaks even if (middle, b) also breaks, otherwise keeps
 * (middle, b). A middle output that is not a number, or neither half breaking, stops with
 * `pairNotNarrowed`. A cap of 0 returns the pair as given with `noNarrowing` (Requirement 11,
 * criterion 10; PR #48 review round 1, should fix 2). A run that would be sent after the
 * Narrowing_Cap is used stops with `capRanOut`. A value already known, or answered from the
 * context's cache, costs nothing, even when the cap is used (PR #48 review round 1, blocking 5).
 */
export async function narrowPair(
  ctx: CheckContext,
  grid: ResolutionGrid,
  a: bigint,
  b: bigint,
  target: PairTarget,
): Promise<NarrowedPair> {
  const known = new Map<number, number>();
  for (const p of target.points) known.set(p.value, p.out);
  const outAt = (index: bigint): number => {
    const out = known.get(grid.at(index));
    if (out === undefined) throw new RangeError('The output at a pair member is not known');
    return out;
  };

  let lo = a;
  let hi = b;
  let outLo = outAt(lo);
  let outHi = outAt(hi);
  const cap = ctx.deps.config.narrowingCap;
  const { binding } = target;

  const result = (note?: NotNarrowedNote): NarrowedPair => ({
    kind: 'pair',
    a: lo,
    b: hi,
    from: grid.at(lo),
    raised: grid.at(hi),
    outFrom: outLo,
    outRaised: outHi,
    ...(note === undefined ? {} : { note }),
  });

  if (cap === 0) return result('noNarrowing');
  const outputs = [{ sheet: binding.watched.sheet, address: binding.watched.address }];
  while (hi - lo > 1n) {
    const mid = lo + (hi - lo) / 2n;
    const value = grid.at(mid);
    let outMid = known.get(value);
    if (outMid === undefined) {
      const request = toRequest(binding, { slots: [value], ref: [binding.input.load] }, outputs);
      if (!ctx.isCached(request) && ctx.counts.narrowing >= cap) return result('capRanOut');
      const sent = await ctx.send(request, 'narrowing');
      if (sent.kind === 'stale') return { kind: 'stale' };
      if (sent.kind === 'engineFailed') return { kind: 'engineFailed' };
      if (sent.kind === 'rejected') return { kind: 'rejected', rejection: sent.rejection };
      const first = sent.outcome.results[0];
      if (first === undefined) throw new RangeError('The answer has no result for the watched cell');
      const observed = toObserved(first);
      if (observed === 'cannotTest') {
        return { kind: 'cannotTest', cells: cannotTestCells(outputs, sent.outcome.results) };
      }
      if (observed.kind !== 'number') return result('pairNotNarrowed');
      outMid = observed.value;
      known.set(value, outMid);
    }
    if (breaks(outLo, outMid)) {
      hi = mid;
      outHi = outMid;
    } else if (breaks(outMid, outHi)) {
      lo = mid;
      outLo = outMid;
    } else {
      return result('pairNotNarrowed');
    }
  }
  return result();
}
