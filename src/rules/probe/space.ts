// Scenario spaces of each rule kind (design Decision R7, requirement 7 criteria 1 to 4).
// A space knows its size, can list every distinct scenario when it is small, and can draw one
// from the seeded generator. `drawScenarios` turns a space into the later Probes of a rule.
// Pure, no DOM or React, no Math.random and no clock.

import type { ResolvedBinding, ResolvedProbe, Scenario, Slot } from '../types';
import { buildGrid, buildRefundGrid, type ResolutionGrid } from './grid';
import type { Rng } from './prng';

/** At or below this many distinct scenarios, all are listed and shuffled (design Decision R7). */
export const ENUM_LIMIT = 4000;

/** Above ENUM_LIMIT, at most this many draws per unit of budget are made. */
export const DRAW_FACTOR = 20;

/** An offsetting pair: the base value X and the refund amount R. R is never 0. */
export interface OffsetScenario {
  x: number;
  r: number;
}

export interface ScenarioSpace<S> {
  /** The number of distinct scenarios, load scenario included, in `bigint`. */
  readonly size: bigint;
  /**
   * False when `size` counts grid positions for a space too large to count distinct values in,
   * so it can be above the number of distinct scenarios. Such a space is only drawn from. Left
   * out, the space is exact (PR #46 review round 2, should fix 1).
   */
  readonly exact?: boolean;
  /** Every distinct scenario in a fixed order. Throws a RangeError when `size` is above `limit` or not exact. */
  listAll(limit?: bigint): S[];
  /** One scenario drawn from the seeded generator. It may repeat, or fail `isValid`. */
  draw(rng: Rng): S;
  /** Equal keys mean the same scenario. */
  key(scenario: S): string;
  /** False for a scenario that must never be sent (an offsetting pair with R equal to 0). */
  isValid(scenario: S): boolean;
}

function requireEnumerable(size: bigint, limit: bigint = BigInt(ENUM_LIMIT), exact = true): void {
  if (!exact || size > limit) {
    throw new RangeError('The scenario space is too large to list');
  }
}

function slotsKey(slots: readonly Slot[]): string {
  return JSON.stringify(slots);
}

// ---- Axes: the distinct members of a grid ----

/** One axis of a product space: members in ascending order. `exact` is false for grid positions. */
interface Axis {
  readonly size: bigint;
  at(index: bigint): number;
  readonly exact: boolean;
}

const positions = (grid: ResolutionGrid): Axis => ({ size: grid.size, at: (k) => grid.at(k), exact: false });

// The value `make` gives, made on the first call only, so a space reads its grids only when it
// is used (PR #46 review round 2, blocking).
function lazy<T>(make: () => T): () => T {
  let made = false;
  let value: T | undefined;
  return () => {
    if (!made) {
      value = make();
      made = true;
    }
    return value as T;
  };
}

// A grid can hold one double at several neighbouring positions (glossary, Resolution_Grid), and a
// space counts distinct scenarios: Requirement 7, criterion 2 tries every distinct scenario, and
// the list-or-draw switch of Decision R7 needs their number (PR #46 review round 1, blocking 4).
// The axis walks the distinct values, jumping over a run of equal positions by galloping and
// halving, since `at` is non-decreasing. When a grid has more than `limit` distinct values the
// space is drawn from anyway, and the axis is the grid's positions. Before walking a large grid,
// `limit + 1` evenly spaced positions are read: when their values strictly ascend, the grid has
// more than `limit` distinct values and is not walked, which bounds the reads for a grid of
// countless positions (PR #46 review round 2, blocking).
function axisOf(grid: ResolutionGrid, limit: bigint): Axis {
  if (limit < 1n) return positions(grid);
  if (grid.size > limit + 1n) {
    const last = grid.size - 1n;
    let previous = grid.at(0n);
    let ascending = true;
    for (let j = 1n; j <= limit && ascending; j += 1n) {
      const value = grid.at((last * j) / limit);
      ascending = value > previous;
      previous = value;
    }
    if (ascending) return positions(grid);
  }
  const values: number[] = [];
  let i = 0n;
  let run = 1n;
  while (i < grid.size) {
    const v = grid.at(i);
    values.push(v);
    if (BigInt(values.length) > limit) return positions(grid);
    const next = nextAbove(grid, i, v, run);
    run = next - i;
    i = next;
  }
  return { size: BigInt(values.length), at: (k) => values[Number(k)]!, exact: true };
}

// The first position after `from` whose value is above `v` (the value at `from`), or the grid's
// size. The search starts at `from + run`, the length of the run before, and gallops outward from
// there: runs of one binade differ by a step or two, so a grid of long runs costs a few reads per
// value, not the logarithm of the run (PR #46 review round 2, own review).
function nextAbove(grid: ResolutionGrid, from: bigint, v: number, run: bigint): bigint {
  const size = grid.size;
  const guess = from + (run > 0n ? run : 1n);
  // Invariant: the value at lo is at most v, and hi is the size or holds a value above v.
  let lo = from;
  let hi: bigint;
  if (guess >= size || grid.at(guess) > v) {
    hi = guess < size ? guess : size;
    let step = 1n;
    while (hi - step > lo && grid.at(hi - step) > v) {
      hi -= step;
      step *= 2n;
    }
    if (hi - step > lo) lo = hi - step;
  } else {
    lo = guess;
    let step = 1n;
    hi = lo + step;
    while (hi < size && grid.at(hi) <= v) {
      lo = hi;
      step *= 2n;
      hi = lo + step;
    }
    if (hi > size) hi = size;
  }
  while (hi - lo > 1n) {
    const mid = lo + (hi - lo) / 2n;
    if (grid.at(mid) <= v) lo = mid;
    else hi = mid;
  }
  return hi;
}

// The axes of a product. Once the product is above `bound`, the space is drawn from whatever the
// other axes hold, so the later axes keep their positions and are not walked, which keeps the
// count cheap for a rule with many large grids. `bound` is at least the most the list-or-draw
// switch of drawScenarios can list: ENUM_LIMIT plus the scenarios a caller can have used.
function axesOf(grids: readonly ResolutionGrid[], bound: bigint): Axis[] {
  let product = 1n;
  return grids.map((grid) => {
    const axis = axisOf(grid, product > bound || product === 0n ? 0n : bound / product);
    product *= axis.size;
    return axis;
  });
}

// The scenarios a caller can have used before drawing: the load scenario and the required Probes,
// at most three per Input_Cell plus two (Requirement 7, criterion 7), or four X by three R.
const usedBound = (inputs: number): bigint => BigInt(ENUM_LIMIT + 3 * inputs + 16);

// ---- Grid products: Direction, Bounds and Totals ----

export interface GridInput {
  grid: ResolutionGrid;
  load: number;
}

/** The product of the Resolution_Grids of the Input_Cells, in Rule_Cell_Order. */
export function gridSpace(inputs: readonly GridInput[]): ScenarioSpace<Scenario> {
  const ref: readonly Slot[] = inputs.map((input) => input.load);
  const axesNow = lazy(() => axesOf(inputs.map((input) => input.grid), usedBound(inputs.length)));
  const sizeNow = lazy(() => axesNow().reduce((total, axis) => total * axis.size, 1n));
  return {
    get size(): bigint {
      return sizeNow();
    },
    get exact(): boolean {
      return axesNow().every((axis) => axis.exact);
    },
    listAll(limit?: bigint): Scenario[] {
      const axes = axesNow();
      const size = sizeNow();
      requireEnumerable(size, limit, axes.every((axis) => axis.exact));
      const out: Scenario[] = [];
      for (let n = 0n; n < size; n += 1n) {
        // Mixed radix, the first input is the most significant digit.
        let rest = n;
        const slots: Slot[] = new Array<Slot>(inputs.length);
        for (let i = axes.length - 1; i >= 0; i -= 1) {
          const axis = axes[i]!;
          slots[i] = axis.at(rest % axis.size);
          rest /= axis.size;
        }
        out.push({ slots, ref });
      }
      return out;
    },
    draw(rng: Rng): Scenario {
      const slots = axesNow().map((axis) => axis.at(rng.nextBelow(axis.size)));
      return { slots, ref };
    },
    key: (scenario) => slotsKey(scenario.slots),
    isValid: () => true,
  };
}

// ---- Row arrangements: the Resort_Pattern ----

/** The number of distinct arrangements of rows, `m! / (c1! c2! ...)`, as a `bigint`. */
export function multinomial(classSizes: readonly number[]): bigint {
  let total = 0;
  let result = 1n;
  for (const count of classSizes) {
    total += count;
    // result *= C(total, count), kept exact at each step.
    let binomial = 1n;
    for (let i = 1; i <= count; i += 1) {
      binomial = (binomial * BigInt(total - count + i)) / BigInt(i);
    }
    result *= binomial;
  }
  return result;
}

/**
 * Row arrangements of a Sort_Block. A scenario holds the block's values row by row, left to
 * right, in the arrangement (`ref` is the load arrangement). Rows with the same cell contents
 * (type and value) are one class, so equal arrangements are one scenario.
 */
export function resortSpace(
  rows: number,
  cols: number,
  loads: readonly Slot[],
): ScenarioSpace<Scenario> {
  const rowValues: Slot[][] = [];
  for (let r = 0; r < rows; r += 1) rowValues.push(loads.slice(r * cols, (r + 1) * cols));

  const classOfKey = new Map<string, number>();
  const classOfRow: number[] = rowValues.map((values) => {
    const k = JSON.stringify(values);
    let id = classOfKey.get(k);
    if (id === undefined) {
      id = classOfKey.size;
      classOfKey.set(k, id);
    }
    return id;
  });
  const classCount = classOfKey.size;
  const classRow: number[] = new Array<number>(classCount); // a row index that has the class
  classOfRow.forEach((id, row) => {
    if (classRow[id] === undefined) classRow[id] = row;
  });
  const classSizes: number[] = new Array<number>(classCount).fill(0);
  for (const id of classOfRow) classSizes[id] = (classSizes[id] ?? 0) + 1;

  const ref: readonly Slot[] = loads;
  const size = multinomial(classSizes);

  const slotsOfRows = (order: readonly number[]): Slot[] => {
    const slots: Slot[] = [];
    for (const row of order) slots.push(...rowValues[row]!);
    return slots;
  };

  return {
    size,
    listAll(limit?: bigint): Scenario[] {
      requireEnumerable(size, limit);
      const out: Scenario[] = [];
      const remaining = classSizes.slice();
      const sequence: number[] = [];
      const walk = (): void => {
        if (sequence.length === rows) {
          out.push({ slots: slotsOfRows(sequence.map((id) => classRow[id]!)), ref });
          return;
        }
        for (let id = 0; id < classCount; id += 1) {
          if (remaining[id]! === 0) continue;
          remaining[id] = remaining[id]! - 1;
          sequence.push(id);
          walk();
          sequence.pop();
          remaining[id] = remaining[id]! + 1;
        }
      };
      walk();
      return out;
    },
    draw(rng: Rng): Scenario {
      const order = Array.from({ length: rows }, (_unused, i) => i);
      shuffleInPlace(order, rng);
      return { slots: slotsOfRows(order), ref };
    },
    key: (scenario) => slotsKey(scenario.slots),
    isValid: () => true,
  };
}

// ---- Pairs: the Offsetting_Pair_Pattern ----

/** Pairs (X, R) of the Base_Cell grid and the refund grid. R is never 0. */
export function offsetSpace(
  baseRange: ResolvedProbe,
  baseLoad: number,
  refundRange: ResolvedProbe,
  loadDerived: number | undefined,
): ScenarioSpace<OffsetScenario> {
  return pairSpace(buildGrid(baseRange, baseLoad), buildRefundGrid(refundRange, loadDerived));
}

/**
 * Pairs (X, R) of two grids. The refund grid never holds 0 (glossary), so every pair of the
 * product is a scenario. The refund grid is counted first: when it is empty the base grid is never
 * read (PR #46 review round 2, blocking).
 */
export function pairSpace(baseGrid: ResolutionGrid, refundGrid: ResolutionGrid): ScenarioSpace<OffsetScenario> {
  const bound = usedBound(1);
  const axesNow = lazy((): [Axis, Axis] | undefined => {
    const refund = axisOf(refundGrid, bound);
    if (refund.size === 0n) return undefined;
    return [axisOf(baseGrid, refund.exact ? bound / refund.size : 0n), refund];
  });
  const sizeNow = (): bigint => {
    const axes = axesNow();
    return axes === undefined ? 0n : axes[0].size * axes[1].size;
  };
  const exactNow = (): boolean => {
    const axes = axesNow();
    return axes === undefined || (axes[0].exact && axes[1].exact);
  };
  return {
    get size(): bigint {
      return sizeNow();
    },
    get exact(): boolean {
      return exactNow();
    },
    listAll(limit?: bigint): OffsetScenario[] {
      requireEnumerable(sizeNow(), limit, exactNow());
      const axes = axesNow();
      const out: OffsetScenario[] = [];
      if (axes === undefined) return out;
      const [base, refund] = axes;
      for (let i = 0n; i < base.size; i += 1n) {
        const x = base.at(i);
        for (let j = 0n; j < refund.size; j += 1n) out.push({ x, r: refund.at(j) });
      }
      return out;
    },
    draw(rng: Rng): OffsetScenario {
      const axes = axesNow();
      if (axes === undefined) throw new RangeError('The pair space is empty');
      const [base, refund] = axes;
      return { x: base.at(rng.nextBelow(base.size)), r: refund.at(rng.nextBelow(refund.size)) };
    },
    key: (scenario) => JSON.stringify([scenario.x, scenario.r]),
    isValid: (scenario) => scenario.r !== 0,
  };
}

/** The space of a resolved rule: one of the two scenario shapes. */
export type KindSpace =
  | { kind: 'scenario'; space: ScenarioSpace<Scenario> }
  | { kind: 'offset'; space: ScenarioSpace<OffsetScenario> };

export function spaceOf(binding: ResolvedBinding): KindSpace {
  switch (binding.kind) {
    case 'direction':
      return {
        kind: 'scenario',
        space: gridSpace([
          { grid: buildGrid(binding.input.probe, binding.input.load), load: binding.input.load },
        ]),
      };
    case 'bounds':
    case 'totals':
      return {
        kind: 'scenario',
        space: gridSpace(
          binding.inputs.map((input) => ({
            grid: buildGrid(input.probe, input.load),
            load: input.load,
          })),
        ),
      };
    case 'resort':
      return {
        kind: 'scenario',
        space: resortSpace(
          binding.block.rows,
          binding.block.cols,
          binding.block.loads.map((constant) =>
            // The validator rejects error constants, so the code branch only keeps the type total.
            constant.type === 'error' ? constant.code : constant.value,
          ),
        ),
      };
    case 'offsetting':
      return {
        kind: 'offset',
        space: offsetSpace(
          binding.base.probe,
          binding.base.load,
          binding.refundAmount,
          binding.loadDerived,
        ),
      };
  }
}

// ---- Taking scenarios from a space ----

/** Fisher-Yates driven by the seeded generator. */
export function shuffleInPlace<T>(items: T[], rng: Rng): void {
  for (let i = items.length - 1; i >= 1; i -= 1) {
    const j = Number(rng.nextBelow(BigInt(i + 1)));
    const held = items[i]!;
    items[i] = items[j]!;
    items[j] = held;
  }
}

/** How a caller takes scenarios from a space (design Decision R7, "Small spaces"). */
export interface DrawOptions {
  /** Scenarios of the space already used (the load scenario and the required Probes). Default 0. */
  used?: number;
  /** The most draws made from a large space. Default DRAW_FACTOR x `budget`. */
  drawCap?: number;
}

/**
 * The scenarios of a space, one at a time, never one twice. At most `budget` are yielded.
 * `skip(key)` is asked just before each yield, so a caller that marks keys as used while it
 * consumes the iterator sees them skipped (the load scenario, required Probes, runs in the cache).
 * When the distinct scenarios left (the size less `used`) are at most ENUM_LIMIT, those left are
 * listed, shuffled and taken in that order. A larger space is drawn from, repeats and skipped
 * scenarios are passed over, and at most `drawCap` draws are made, so fewer than `budget`
 * scenarios can come out (PR #46 review round 1, should fix 1).
 */
export function* drawScenarios<S>(
  space: ScenarioSpace<S>,
  rng: Rng,
  budget: number,
  skip: (key: string) => boolean,
  options: DrawOptions = {},
): Generator<S, void, undefined> {
  if (budget <= 0) return;
  const used = BigInt(options.used ?? 0);
  const yielded = new Set<string>();
  let count = 0;
  if (space.exact !== false && space.size - used <= BigInt(ENUM_LIMIT)) {
    const left = space.listAll(BigInt(ENUM_LIMIT) + used).filter((s) => space.isValid(s) && !skip(space.key(s)));
    shuffleInPlace(left, rng);
    for (const scenario of left) {
      const key = space.key(scenario);
      if (yielded.has(key) || skip(key)) continue;
      yielded.add(key);
      yield scenario;
      count += 1;
      if (count >= budget) return;
    }
    return;
  }
  const drawCap = options.drawCap ?? DRAW_FACTOR * budget;
  for (let draws = 0; draws < drawCap; draws += 1) {
    const scenario = space.draw(rng);
    const key = space.key(scenario);
    if (!space.isValid(scenario) || yielded.has(key) || skip(key)) continue;
    yielded.add(key);
    yield scenario;
    count += 1;
    if (count >= budget) return;
  }
}
