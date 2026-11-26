/**
 * The Smallness_Order (Requirement 11, criteria 2 to 5) and the holder that
 * keeps the smallest breaking scenario offered to it.
 *
 * `tryOrder` is the position of a scenario's first run. It is unique per
 * scenario, so the order is strict and total.
 */

export interface ScenarioSize {
  readonly changedCount: number;
  readonly totalDistance: number;
  /** The total distance scaled by DISTANCE_SCALE, given when `totalDistance` overflows. */
  readonly totalDistanceScaled?: number;
  /** Indexes of the changed cells in Rule_Cell_Order, ascending. */
  readonly changedIndexes: readonly number[];
  readonly tryOrder: number;
}

export interface OffsetSize {
  /** The refund amount R. */
  readonly r: number;
  /** Absolute distance of the base value X from the load value of the Base_Cell. */
  readonly xDistance: number;
  /** The distance scaled by DISTANCE_SCALE, given when `xDistance` overflows. */
  readonly xDistanceScaled?: number;
  readonly tryOrder: number;
}

/**
 * Distances between finite doubles can overflow, for example from -1e308 to 1e308. A size then
 * also carries its distance summed from values scaled by this power of 2, which is exact for such
 * large values, and two overflowing distances compare by those (PR #48 review round 1, should fix 4).
 */
export const DISTANCE_SCALE = 2 ** -64;

/** The sum of `|value - load|` over the pairs, scaled by DISTANCE_SCALE. */
export function scaledDistance(pairs: readonly (readonly [number, number])[]): number {
  let total = 0;
  for (const [value, load] of pairs) total += Math.abs(value * DISTANCE_SCALE - load * DISTANCE_SCALE);
  return total;
}

function compareDistances(a: number, aScaled: number | undefined, b: number, bScaled: number | undefined): -1 | 0 | 1 {
  if (a === Infinity && b === Infinity && aScaled !== undefined && bScaled !== undefined) {
    return compareNumbers(aScaled, bScaled);
  }
  return compareNumbers(a, b);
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
  const byDistance = compareDistances(a.totalDistance, a.totalDistanceScaled, b.totalDistance, b.totalDistanceScaled);
  if (byDistance !== 0) return byDistance;
  const byIndexes = compareIndexes(a.changedIndexes, b.changedIndexes);
  if (byIndexes !== 0) return byIndexes;
  return compareNumbers(a.tryOrder, b.tryOrder);
}

/** Smaller R, then smaller distance of X from the load value, then the pair tried first. */
export function compareOffsetSmallness(a: OffsetSize, b: OffsetSize): -1 | 0 | 1 {
  const byR = compareNumbers(a.r, b.r);
  if (byR !== 0) return byR;
  const byX = compareDistances(a.xDistance, a.xDistanceScaled, b.xDistance, b.xDistanceScaled);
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
