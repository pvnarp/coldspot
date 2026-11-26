import { describe, expect, it } from 'vitest';
import type { ResolvedBinding, ResolvedCell, ResolvedInput, Scenario } from '../types';
import { buildGrid, buildRefundGrid, type ResolutionGrid } from './grid';
import { probeStream, toRequest } from './plan';
import { makeRng, seedFromRule } from './prng';
import { drawScenarios, gridSpace, offsetSpace, pairSpace, type OffsetScenario, type ScenarioSpace } from './space';

// PR #46 review round 1. Each case is worked by hand from Requirement 7, the glossary and
// design Decision R7.

const WATCHED: ResolvedCell = { sheet: 'Sheet1', address: 'E12' };
const M = 2 ** 53;

/** The published sfc32 (public domain), returning the raw 32-bit word. */
function publishedSfc32(seed: readonly [number, number, number, number]): () => number {
  let [a, b, c, d] = seed;
  return () => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
}

function members(grid: ResolutionGrid): number[] {
  const out: number[] = [];
  for (let i = 0n; i < grid.size; i += 1n) out.push(grid.at(i));
  return out;
}

function input(address: string, load: number, min: number, max: number, resolution = 1): ResolvedInput {
  return { cell: { sheet: 'Sheet1', address }, load, probe: { min, max, resolution } };
}

function offsetting(baseLoad: number, refundLoad: number, rebookingLoad: number, refund: ResolvedInput['probe'], loadDerived?: number): ResolvedBinding {
  const binding: ResolvedBinding = {
    kind: 'offsetting',
    watched: WATCHED,
    base: input('B2', baseLoad, 0, 3),
    refund: { sheet: 'Sheet1', address: 'C2' },
    rebooking: { sheet: 'Sheet1', address: 'D2' },
    refundLoad,
    rebookingLoad,
    refundAmount: refund,
  };
  return loadDerived === undefined ? binding : { ...binding, loadDerived };
}

describe('PR #46 review round 1, blocking 5: sfc32 adds the counter before it steps it', () => {
  it('gives the published first words for seed 1, 2, 3, 4 after 12 discarded outputs', () => {
    const rng = makeRng([1, 2, 3, 4]);
    expect([rng.nextU32(), rng.nextU32()]).toEqual([417285410, 1196253302]);
  });

  it('matches the published sfc32 for other seeds', () => {
    for (const seed of [[0, 0, 0, 0], [11, 22, 33, 44], [0xffffffff, 7, 0x80000000, 123456789]] as const) {
      const reference = publishedSfc32(seed);
      for (let i = 0; i < 12; i += 1) reference();
      const rng = makeRng(seed);
      for (let i = 0; i < 50; i += 1) expect(rng.nextU32()).toBe(reference());
    }
  });
});

describe('PR #46 review round 1, blocking 1: the refund grid never holds 0 (glossary, Resolution_Grid)', () => {
  it('leaves the series point 0 out', () => {
    const grid = buildRefundGrid({ min: 0, max: 10, resolution: 4 }, 5);
    expect(members(grid)).toEqual([4, 5, 8, 10]);
    expect(grid.size).toBe(4n);
    expect(grid.indexOf(0)).toBeUndefined();
    expect(grid.indexOf(4)).toBe(0n);
  });

  it('is empty for a refund range of 0 to 0', () => {
    expect(buildRefundGrid({ min: 0, max: 0, resolution: 1 }, undefined).size).toBe(0n);
  });
});

describe('PR #46 review round 1, blocking 2: an empty pair space ends at once', () => {
  it('lists no pair, without walking the base grid', () => {
    const space = offsetSpace({ min: 0, max: 2_000_000, resolution: 1 }, 0, { min: 0, max: 0, resolution: 1 }, undefined);
    const started = performance.now();
    expect(space.listAll()).toEqual([]);
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe('PR #46 review round 1, blocking 3: the offsetting pair at the load values is sent (decided, see docs/decisions.md)', () => {
  it('yields (load X, loadDerived) first and assigns X, -R and +R', () => {
    const binding = offsetting(100, -5, 5, { min: 1, max: 10, resolution: 1 }, 5);
    const first = probeStream(binding, 10).next().value as OffsetScenario;
    expect(first).toEqual({ x: 100, r: 5 });
    expect(toRequest(binding, first, [WATCHED]).inputs.map((a) => a.value)).toEqual([100, -5, 5]);
  });
});

describe('PR #46 review round 1, blocking 4: a space counts distinct scenarios, not grid positions', () => {
  it('counts one value at two positions once', () => {
    const space = gridSpace([{ grid: buildGrid({ min: M, max: M + 2, resolution: 1 }, M), load: M }]);
    expect(space.size).toBe(2n);
    expect(space.listAll().map((s) => s.slots)).toEqual([[M], [M + 2]]);
  });

  it('tries every distinct scenario of two degenerate Bounds grids when they are fewer than the budget', () => {
    const binding: ResolvedBinding = {
      kind: 'bounds',
      watched: WATCHED,
      lower: 0,
      upper: 1,
      inputs: [input('B2', 0, M, M + 4, 1e-12), input('B3', 0, M, M + 4, 1e-12)],
    };
    const seen = new Set(Array.from(probeStream(binding, 100), (p) => JSON.stringify((p as Scenario).slots)));
    // Each input has the members 0 (its load), M, M + 2 and M + 4: 16 scenarios, less the load one.
    expect(seen.size).toBe(15);
    expect(seen).toContain(JSON.stringify([0, M + 2]));
    expect(seen).toContain(JSON.stringify([M + 2, 0]));
  });
});

describe('PR #46 review round 1, should fix 1: the list-or-draw switch and the draw cap of Decision R7', () => {
  const fake = (size: number, all: Scenario[], draw: () => Scenario): ScenarioSpace<Scenario> => ({
    size: BigInt(size),
    listAll: () => all.slice(),
    draw,
    key: (s) => JSON.stringify(s.slots),
    isValid: () => true,
  });

  it('lists the space when the scenarios left, not its size, are at most ENUM_LIMIT', () => {
    const all = Array.from({ length: 4001 }, (_, i): Scenario => ({ slots: [i], ref: [0] }));
    const space = fake(4001, all, () => {
      throw new Error('drawn from a space that should be listed');
    });
    const out = Array.from(drawScenarios(space, makeRng([1, 2, 3, 4]), 5000, (key) => key === '[0]', { used: 1 }));
    expect(out).toHaveLength(4000);
  });

  it('makes the draw cap it is given, not 20 x the budget left', () => {
    let draws = 0;
    const space = fake(1_000_000, [], () => {
      draws += 1;
      return { slots: [7], ref: [0] };
    });
    const out = Array.from(drawScenarios(space, makeRng([1, 2, 3, 4]), 2, () => false, { drawCap: 80 }));
    expect(out).toHaveLength(1);
    expect(draws).toBe(80);
  });
});

describe('PR #46 review round 1, should fix 3: the seed and nextBelow tests see each parameter and every bit', () => {
  const seedOf = (b: ResolvedBinding): string => JSON.stringify(seedFromRule(b));

  it('changes the seed for a Bounds lower or upper value', () => {
    const b = (lower: number, upper: number): ResolvedBinding => ({ kind: 'bounds', watched: WATCHED, lower, upper, inputs: [input('B2', 1, 0, 3)] });
    expect(new Set([seedOf(b(0, 10)), seedOf(b(1, 10)), seedOf(b(0, 11))]).size).toBe(3);
  });

  it('changes the seed for the order of Totals rows', () => {
    const t = (rows: string[]): ResolvedBinding => ({
      kind: 'totals',
      total: WATCHED,
      rows: rows.map((address) => ({ sheet: 'Sheet1', address })),
      inputs: [input('B2', 1, 0, 3)],
    });
    expect(seedOf(t(['C1', 'C2']))).not.toBe(seedOf(t(['C2', 'C1'])));
  });

  it('changes the seed for the geometry of a Sort_Block', () => {
    const r = (topLeft: string, bottomRight: string, rows: number, cols: number): ResolvedBinding => ({
      kind: 'resort',
      watched: WATCHED,
      block: {
        sheet: 'Sheet1',
        topLeft,
        bottomRight,
        rows,
        cols,
        cells: [],
        loads: [],
      },
    });
    expect(new Set([seedOf(r('A1', 'B2', 2, 2)), seedOf(r('A1', 'A4', 4, 1)), seedOf(r('B1', 'C2', 2, 2))]).size).toBe(3);
  });

  it('builds nextBelow from every word for a bound above 2^64', () => {
    const n = 2n ** 64n + 13n;
    // n has 65 bits, so 129 bits are drawn: five words, masked to 129 bits, modulo n.
    const seed = [5, 6, 7, 8] as const;
    const reference = publishedSfc32(seed);
    for (let i = 0; i < 12; i += 1) reference();
    let acc = 0n;
    for (let i = 0; i < 5; i += 1) acc = (acc << 32n) | BigInt(reference());
    const expected = (acc & ((1n << 129n) - 1n)) % n;
    expect(makeRng(seed).nextBelow(n)).toBe(expected);
  });
});

describe('PR #46 review round 1, blocking 4 follow-up: counting distinct values stays cheap for many inputs', () => {
  it('starts the stream of a Bounds rule with 1,000 large grids quickly', () => {
    const inputs = Array.from({ length: 1000 }, (_, i) => input(`B${i + 1}`, 1, 0, 1e12));
    const binding: ResolvedBinding = { kind: 'bounds', watched: WATCHED, lower: 0, upper: 1, inputs };
    const started = performance.now();
    expect(probeStream(binding, 10).next().done).toBe(false);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

// PR #46 review round 2.

function counting(grid: ResolutionGrid): { grid: ResolutionGrid; reads: () => number } {
  let reads = 0;
  return {
    grid: {
      size: grid.size,
      at: (index) => {
        reads += 1;
        return grid.at(index);
      },
      indexOf: (value) => grid.indexOf(value),
    },
    reads: () => reads,
  };
}

describe('PR #46 review round 2, blocking: a space reads its grids only when it is used', () => {
  it('never reads the base grid when the refund grid is empty', () => {
    const base = counting(buildGrid({ min: 0, max: 2_000_000, resolution: 1 }, 0));
    const space = pairSpace(base.grid, buildRefundGrid({ min: 0, max: 0, resolution: 1 }, undefined));
    expect(space.size).toBe(0n);
    expect(space.listAll()).toEqual([]);
    expect(base.reads()).toBe(0);
  });

  it('reads nothing while it is built', () => {
    const grid = counting(buildGrid({ min: 0, max: 100, resolution: 1 }, 0));
    gridSpace([{ grid: grid.grid, load: 0 }]);
    expect(grid.reads()).toBe(0);
  });

  it('counts a grid with very many distinct values in a bounded number of reads', () => {
    const grid = counting(buildGrid({ min: 1, max: 2, resolution: 1e-300 }, 1));
    const space = gridSpace([{ grid: grid.grid, load: 1 }]);
    expect(space.size).toBeGreaterThan(4000n);
    expect(grid.reads()).toBeLessThan(5000);
  });
});

describe('PR #46 review round 2, should fix 1: a space whose count is not exact is never listed', () => {
  it('marks a grid with more distinct values than it counts, and refuses to list it', () => {
    const space = gridSpace([{ grid: buildGrid({ min: M, max: M + 10000, resolution: 1 }, M), load: M }]);
    expect(space.exact).toBe(false);
    expect(() => space.listAll(20000n)).toThrow(RangeError);
  });

  it('marks a small space exact', () => {
    expect(gridSpace([{ grid: buildGrid({ min: 0, max: 10, resolution: 1 }, 0), load: 0 }]).exact).toBe(true);
  });
});

describe('PR #46 review round 2, own review: a degenerate grid with long runs is counted in few reads', () => {
  it('counts the 4,001 distinct values of 2^53 to 2^53 + 8000 at resolution 1e-290 exactly and cheaply', () => {
    const grid = counting(buildGrid({ min: M, max: M + 8000, resolution: 1e-290 }, M));
    const space = gridSpace([{ grid: grid.grid, load: M }]);
    expect(space.size).toBe(4001n);
    expect(space.exact).toBe(true);
    expect(grid.reads()).toBeLessThan(50_000);
  });
});
