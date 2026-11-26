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
  /** Every distinct scenario in a fixed order. Throws a RangeError when `size` is above ENUM_LIMIT. */
  listAll(): S[];
  /** One scenario drawn from the seeded generator. It may repeat, or fail `isValid`. */
  draw(rng: Rng): S;
  /** Equal keys mean the same scenario. */
  key(scenario: S): string;
  /** False for a scenario that must never be sent (an offsetting pair with R equal to 0). */
  isValid(scenario: S): boolean;
}

function requireEnumerable(size: bigint): void {
  if (size > BigInt(ENUM_LIMIT)) {
    throw new RangeError('The scenario space is too large to list');
  }
}

function slotsKey(slots: readonly Slot[]): string {
  return JSON.stringify(slots);
}

// ---- Grid products: Direction, Bounds and Totals ----

export interface GridInput {
  grid: ResolutionGrid;
  load: number;
}

/** The product of the Resolution_Grids of the Input_Cells, in Rule_Cell_Order. */
export function gridSpace(inputs: readonly GridInput[]): ScenarioSpace<Scenario> {
  const ref: readonly Slot[] = inputs.map((input) => input.load);
  const size = inputs.reduce((total, input) => total * input.grid.size, 1n);
  return {
    size,
    listAll(): Scenario[] {
      requireEnumerable(size);
      const out: Scenario[] = [];
      for (let n = 0n; n < size; n += 1n) {
        // Mixed radix, the first input is the most significant digit.
        let rest = n;
        const slots: Slot[] = new Array<Slot>(inputs.length);
        for (let i = inputs.length - 1; i >= 0; i -= 1) {
          const input = inputs[i]!;
          slots[i] = input.grid.at(rest % input.grid.size);
          rest /= input.grid.size;
        }
        out.push({ slots, ref });
      }
      return out;
    },
    draw(rng: Rng): Scenario {
      const slots = inputs.map((input) => input.grid.at(rng.nextBelow(input.grid.size)));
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
    listAll(): Scenario[] {
      requireEnumerable(size);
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
  const baseGrid = buildGrid(baseRange, baseLoad);
  const refundGrid = buildRefundGrid(refundRange, loadDerived);
  const hasZero = refundGrid.indexOf(0) !== undefined;
  const refundCount = refundGrid.size - (hasZero ? 1n : 0n);
  const size = refundCount > 0n ? baseGrid.size * refundCount : 0n;
  return {
    size,
    listAll(): OffsetScenario[] {
      requireEnumerable(size);
      const out: OffsetScenario[] = [];
      for (let i = 0n; i < baseGrid.size; i += 1n) {
        const x = baseGrid.at(i);
        for (let j = 0n; j < refundGrid.size; j += 1n) {
          const r = refundGrid.at(j);
          if (r !== 0) out.push({ x, r });
        }
      }
      return out;
    },
    draw(rng: Rng): OffsetScenario {
      return {
        x: baseGrid.at(rng.nextBelow(baseGrid.size)),
        r: refundGrid.at(rng.nextBelow(refundGrid.size)),
      };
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

/**
 * The scenarios of a space, one at a time, never one twice. At most `budget` are yielded.
 * `skip(key)` is asked just before each yield, so a caller that marks keys as used while it
 * consumes the iterator sees them skipped (the load scenario, required Probes, runs in the cache).
 * A space of at most ENUM_LIMIT is listed, shuffled and taken in that order. A larger space is
 * drawn from, repeats and skipped scenarios are passed over, and at most DRAW_FACTOR x budget
 * draws are made, so fewer than `budget` scenarios can come out.
 */
export function* drawScenarios<S>(
  space: ScenarioSpace<S>,
  rng: Rng,
  budget: number,
  skip: (key: string) => boolean,
): Generator<S, void, undefined> {
  if (budget <= 0) return;
  const yielded = new Set<string>();
  let count = 0;
  if (space.size <= BigInt(ENUM_LIMIT)) {
    const all = space.listAll();
    shuffleInPlace(all, rng);
    for (const scenario of all) {
      const key = space.key(scenario);
      if (!space.isValid(scenario) || yielded.has(key) || skip(key)) continue;
      yielded.add(key);
      yield scenario;
      count += 1;
      if (count >= budget) return;
    }
    return;
  }
  const drawCap = DRAW_FACTOR * budget;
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
