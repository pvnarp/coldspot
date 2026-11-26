/**
 * The Smallness_Order (Requirement 11, criteria 2 to 5) and the holder that
 * keeps the smallest breaking scenario offered to it.
 *
 * `tryOrder` is the position of a scenario's first run. It is unique per
 * scenario, so the order is strict and total.
 */

import { exactOf } from '../compare/exact';

export interface ScenarioSize {
  readonly changedCount: number;
  readonly totalDistance: number;
  /**
   * The total distance exactly, in units of 2^-1074 (see `exactOf`). When given, it is the
   * distance key; otherwise `totalDistance` is (PR #48 review round 2, blocking 2).
   */
  readonly totalDistanceExact?: bigint;
  /** Indexes of the changed cells in Rule_Cell_Order, ascending. */
  readonly changedIndexes: readonly number[];
  readonly tryOrder: number;
}

export interface OffsetSize {
  /** The refund amount R. */
  readonly r: number;
  /** Absolute distance of the base value X from the load value of the Base_Cell. */
  readonly xDistance: number;
  /** The distance exactly, in units of 2^-1074. When given, it is the distance key. */
  readonly xDistanceExact?: bigint;
  readonly tryOrder: number;
}

/**
 * Each size has one distance key: its exact distance when given, else its plain distance made
 * exact, else (an infinite plain distance) a key above every finite one. One key per size keeps
 * the Smallness_Order a strict total order with the unique try order (Property 19). Exact keys
 * tell apart distances that overflow or round to the same double (PR #48 review round 2, blocking
 * 2 and should fix 2).
 */
function distanceKey(plain: number, exact: bigint | undefined): bigint | null {
  if (exact !== undefined) return exact;
  return Number.isFinite(plain) ? exactOf(plain) : null;
}

function compareDistances(a: bigint | null, b: bigint | null): -1 | 0 | 1 {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNumbers(a: number, b: number): -1 | 0 | 1 {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareIndexes(a: readonly number[], b: readonly number[]): -1 | 0 | 1 {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i += 1) {
    const c = compareNumbers(a[i] as number, b[i] as number);
    if (c !== 0) return c;
  }
  return compareNumbers(a.length, b.length);
}

/** Changed count, then total distance, then the earlier changed cell, then the scenario tried first. */
export function compareSmallness(a: ScenarioSize, b: ScenarioSize): -1 | 0 | 1 {
  const byCount = compareNumbers(a.changedCount, b.changedCount);
  if (byCount !== 0) return byCount;
  const byDistance = compareDistances(
    distanceKey(a.totalDistance, a.totalDistanceExact),
    distanceKey(b.totalDistance, b.totalDistanceExact),
  );
  if (byDistance !== 0) return byDistance;
  const byIndexes = compareIndexes(a.changedIndexes, b.changedIndexes);
  if (byIndexes !== 0) return byIndexes;
  return compareNumbers(a.tryOrder, b.tryOrder);
}

/** Smaller R, then smaller distance of X from the load value, then the pair tried first. */
export function compareOffsetSmallness(a: OffsetSize, b: OffsetSize): -1 | 0 | 1 {
  const byR = compareNumbers(a.r, b.r);
  if (byR !== 0) return byR;
  const byX = compareDistances(distanceKey(a.xDistance, a.xDistanceExact), distanceKey(b.xDistance, b.xDistanceExact));
  if (byX !== 0) return byX;
  return compareNumbers(a.tryOrder, b.tryOrder);
}

/** Keeps the smallest breaking scenario offered to it. On a full tie the earlier offer stays. */
export class Best<T, S> {
  private held: { readonly item: T; readonly size: S } | undefined;

  constructor(private readonly compare: (a: S, b: S) => -1 | 0 | 1) {}

  /** Returns true when the offered scenario became the best. */
  offer(item: T, size: S): boolean {
    if (this.held === undefined || this.compare(size, this.held.size) < 0) {
      this.held = { item, size };
      return true;
    }
    return false;
  }

  get(): { readonly item: T; readonly size: S } | undefined {
    return this.held;
  }
}
