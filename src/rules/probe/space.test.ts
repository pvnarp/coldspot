import { describe, expect, it } from 'vitest';
import type { ResolvedBinding, Scenario } from '../types';
import { makeRng, type Rng } from './prng';
import {
  DRAW_FACTOR,
  ENUM_LIMIT,
  drawScenarios,
  gridSpace,
  multinomial,
  offsetSpace,
  resortSpace,
  spaceOf,
  type ScenarioSpace,
} from './space';
import { buildGrid } from './grid';

const SEED: [number, number, number, number] = [11, 22, 33, 44];

function take<S>(iterator: Generator<S, void, undefined>): S[] {
  return Array.from(iterator);
}

function directionBinding(max: number): ResolvedBinding {
  return {
    kind: 'direction',
    input: {
      cell: { sheet: 'Sheet1', address: 'B2' },
      load: 5,
      probe: { min: 0, max, resolution: 1 },
    },
    watched: { sheet: 'Sheet1', address: 'E12' },
  };
}

describe('ENUM_LIMIT', () => {
  it('is 4000 and draws are capped at 20 per unit of budget', () => {
    expect(ENUM_LIMIT).toBe(4000);
    expect(DRAW_FACTOR).toBe(20);
  });
});

describe('grid spaces', () => {
  it('lists a Direction space once each in ascending order', () => {
    const kind = spaceOf(directionBinding(3));
    if (kind.kind !== 'scenario') throw new Error('expected a scenario space');
    // The load value 5 lies outside 0 to 3 and still joins the grid.
    expect(kind.space.size).toBe(5n);
    expect(kind.space.listAll().map((s) => s.slots)).toEqual([[0], [1], [2], [3], [5]]);
    expect(kind.space.listAll()[0]?.ref).toEqual([5]);
  });

  it('lists a product with the first input as the most significant digit', () => {
    const space = gridSpace([
      { grid: buildGrid({ min: 0, max: 1, resolution: 1 }, 0), load: 0 },
      { grid: buildGrid({ min: 0, max: 2, resolution: 1 }, 0), load: 0 },
    ]);
    expect(space.size).toBe(6n);
    expect(space.listAll().map((s) => s.slots)).toEqual([
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
      [1, 2],
    ]);
  });

  it('refuses to list a space above ENUM_LIMIT', () => {
    const kind = spaceOf(directionBinding(200000));
    if (kind.kind !== 'scenario') throw new Error('expected a scenario space');
    expect(kind.space.size).toBe(200001n);
    expect(() => kind.space.listAll()).toThrow(RangeError);
  });
});

describe('multinomial', () => {
  it('counts distinct arrangements of rows with duplicates', () => {
    expect(multinomial([2, 1])).toBe(3n);
    expect(multinomial([1, 1, 1])).toBe(6n);
    expect(multinomial([3])).toBe(1n);
    expect(multinomial([2, 2])).toBe(6n);
    expect(multinomial([])).toBe(1n);
  });

  it('is exact above the double range', () => {
    const sizes = new Array<number>(30).fill(1);
    let factorial = 1n;
    for (let i = 2n; i <= 30n; i += 1n) factorial *= i;
    expect(multinomial(sizes)).toBe(factorial);
  });
});

describe('resortSpace', () => {
  it('counts and lists distinct arrangements with duplicate rows', () => {
    // Rows: A, A, B (one column).
    const space = resortSpace(3, 1, ['a', 'a', 'b']);
    expect(space.size).toBe(3n);
    const listed = space.listAll().map((s) => s.slots);
    expect(listed).toEqual([
      ['a', 'a', 'b'],
      ['a', 'b', 'a'],
      ['b', 'a', 'a'],
    ]);
    expect(space.listAll()[0]?.ref).toEqual(['a', 'a', 'b']);
  });

  it('keeps the cells of a row together', () => {
    const space = resortSpace(2, 2, [1, 'x', 2, 'y']);
    expect(space.listAll().map((s) => s.slots)).toEqual([
      [1, 'x', 2, 'y'],
      [2, 'y', 1, 'x'],
    ]);
  });

  it('tells a number from the same text and a boolean', () => {
    const space = resortSpace(3, 1, [1, '1', true]);
    expect(space.size).toBe(6n);
    expect(new Set(space.listAll().map((s) => space.key(s))).size).toBe(6);
  });

  it('draws permutations of the rows', () => {
    const space = resortSpace(4, 1, [1, 2, 2, 3]);
    const rng = makeRng(SEED);
    for (let i = 0; i < 50; i += 1) {
      const drawn = space.draw(rng).slots.slice().sort();
      expect(drawn).toEqual([1, 2, 2, 3]);
    }
  });
});

describe('offsetSpace', () => {
  const range = { min: 0, max: 3, resolution: 1 };

  it('never holds R equal to 0', () => {
    const space = offsetSpace({ min: 0, max: 2, resolution: 1 }, 1, range, 2);
    // Base grid has 3 members, refund grid has 4 members and one of them is 0.
    expect(space.size).toBe(9n);
    const all = space.listAll();
    expect(all).toHaveLength(9);
    expect(all.every((s) => s.r !== 0)).toBe(true);
    expect(new Set(all.map((s) => space.key(s))).size).toBe(9);
  });

  it('marks a drawn pair with R equal to 0 as not valid', () => {
    const space = offsetSpace(range, 1, range, undefined);
    expect(space.isValid({ x: 1, r: 0 })).toBe(false);
    expect(space.isValid({ x: 1, r: 2 })).toBe(true);
  });

  it('has no pairs when the refund grid holds only 0', () => {
    const space = offsetSpace(range, 1, { min: 0, max: 0, resolution: 1 }, undefined);
    expect(space.size).toBe(0n);
    expect(space.listAll()).toEqual([]);
    expect(take(drawScenarios(space, makeRng(SEED), 5, () => false))).toEqual([]);
  });

  it('is built for an offsetting binding by spaceOf', () => {
    const binding: ResolvedBinding = {
      kind: 'offsetting',
      watched: { sheet: 'Sheet1', address: 'E12' },
      base: {
        cell: { sheet: 'Sheet1', address: 'B2' },
        load: 1,
        probe: { min: 0, max: 2, resolution: 1 },
      },
      refund: { sheet: 'Sheet1', address: 'C2' },
      rebooking: { sheet: 'Sheet1', address: 'D2' },
      refundLoad: 0,
      rebookingLoad: 0,
      refundAmount: range,
    };
    const kind = spaceOf(binding);
    expect(kind.kind).toBe('offset');
    expect(kind.space.size).toBe(9n);
  });
});

describe('drawScenarios', () => {
  function countingSpace(size: bigint, counter: { draws: number }): ScenarioSpace<number> {
    return {
      size,
      listAll: () => {
        throw new RangeError('not listable');
      },
      draw: (rng: Rng) => {
        counter.draws += 1;
        return Number(rng.nextBelow(size));
      },
      key: (s) => String(s),
      isValid: () => true,
    };
  }

  it('tries a space smaller than the budget once each, with no repeat', () => {
    const kind = spaceOf(directionBinding(9));
    if (kind.kind !== 'scenario') throw new Error('expected a scenario space');
    const out = take(drawScenarios(kind.space, makeRng(SEED), 2000, () => false));
    expect(out).toHaveLength(10);
    expect(new Set(out.map((s) => kind.space.key(s))).size).toBe(10);
  });

  it('stops at the budget in a small space', () => {
    const kind = spaceOf(directionBinding(99));
    if (kind.kind !== 'scenario') throw new Error('expected a scenario space');
    expect(take(drawScenarios(kind.space, makeRng(SEED), 7, () => false))).toHaveLength(7);
  });

  it('passes over skipped keys and yields nothing for a budget of 0', () => {
    const kind = spaceOf(directionBinding(4));
    if (kind.kind !== 'scenario') throw new Error('expected a scenario space');
    const skipLoad = (key: string): boolean => key === JSON.stringify([2]);
    const out: Scenario[] = take(drawScenarios(kind.space, makeRng(SEED), 100, skipLoad));
    // Members 0 to 4 and the load 5, minus the skipped 2.
    expect(out).toHaveLength(5);
    expect(out.some((s) => s.slots[0] === 2)).toBe(false);
    expect(take(drawScenarios(kind.space, makeRng(SEED), 0, () => false))).toEqual([]);
  });

  it('gives the same order for the same seed and may differ for another', () => {
    const kind = spaceOf(directionBinding(99));
    if (kind.kind !== 'scenario') throw new Error('expected a scenario space');
    const a = take(drawScenarios(kind.space, makeRng(SEED), 100, () => false));
    const b = take(drawScenarios(kind.space, makeRng(SEED), 100, () => false));
    const c = take(drawScenarios(kind.space, makeRng([1, 2, 3, 4]), 100, () => false));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.map((s) => s.slots[0]).sort((x, y) => Number(x) - Number(y))).toEqual(
      Array.from({ length: 100 }, (_unused, i) => i),
    );
  });

  it('draws from a space above ENUM_LIMIT without repeats', () => {
    const counter = { draws: 0 };
    const space = countingSpace(1000000n, counter);
    const out = take(drawScenarios(space, makeRng(SEED), 50, () => false));
    expect(out).toHaveLength(50);
    expect(new Set(out).size).toBe(50);
  });

  it('hits the draw cap and stops when every draw is skipped', () => {
    const counter = { draws: 0 };
    const space = countingSpace(1000000n, counter);
    const out = take(drawScenarios(space, makeRng(SEED), 5, () => true));
    expect(out).toEqual([]);
    expect(counter.draws).toBe(DRAW_FACTOR * 5);
  });

  it('stops short when a large space keeps giving repeats', () => {
    // 4001 distinct values is above the limit, but the draw is narrowed to two values.
    const counter = { draws: 0 };
    const space: ScenarioSpace<number> = {
      ...countingSpace(BigInt(ENUM_LIMIT) + 1n, counter),
      draw: (rng: Rng) => {
        counter.draws += 1;
        return Number(rng.nextBelow(2n));
      },
    };
    const out = take(drawScenarios(space, makeRng(SEED), 10, () => false));
    expect(out.length).toBe(2);
    expect(counter.draws).toBe(DRAW_FACTOR * 10);
  });
});
