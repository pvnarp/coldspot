import { describe, expect, it } from 'vitest';
import type { ResolvedBinding, ResolvedCell, ResolvedInput } from '../types';
import { requiredPairs, requiredScenarios } from './required';

const WATCHED: ResolvedCell = { sheet: 'Sheet1', address: 'E12' };

function input(address: string, load: number, min: number, max: number): ResolvedInput {
  return { cell: { sheet: 'Sheet1', address }, load, probe: { min, max, resolution: 1 } };
}

function slots(binding: ResolvedBinding): unknown[] {
  return requiredScenarios(binding).map((s) => s.slots);
}

function direction(load: number, min: number, max: number): ResolvedBinding {
  return { kind: 'direction', input: input('B2', load, min, max), watched: WATCHED };
}

function resort(loads: (number | string | boolean)[], cols: number): ResolvedBinding {
  const rows = loads.length / cols;
  const cells: ResolvedCell[] = loads.map((_v, i) => ({ sheet: 'Sheet1', address: `A${i + 1}` }));
  return {
    kind: 'resort',
    watched: WATCHED,
    block: {
      sheet: 'Sheet1',
      topLeft: 'A1',
      bottomRight: `A${loads.length}`,
      rows,
      cols,
      cells,
      loads: loads.map((value) =>
        typeof value === 'number'
          ? { type: 'number' as const, value }
          : typeof value === 'string'
            ? { type: 'text' as const, value }
            : { type: 'boolean' as const, value },
      ),
    },
  };
}

function offsetting(over: { loadDerived?: number; refundMin: number; refundMax: number }): ResolvedBinding {
  const base: ResolvedBinding = {
    kind: 'offsetting',
    watched: WATCHED,
    base: input('B2', 100, -5, 200),
    refund: { sheet: 'Sheet1', address: 'C2' },
    rebooking: { sheet: 'Sheet1', address: 'D2' },
    refundLoad: 0,
    rebookingLoad: 0,
    refundAmount: { min: over.refundMin, max: over.refundMax, resolution: 1 },
  };
  return over.loadDerived === undefined ? base : { ...base, loadDerived: over.loadDerived };
}

describe('required Probes, Direction', () => {
  it('lists min, max and zero in that order, and never the load value', () => {
    expect(slots(direction(5, -10, 20))).toEqual([[-10], [20], [0]]);
  });

  it('leaves out zero when it is outside the range', () => {
    expect(slots(direction(5, 1, 20))).toEqual([[1], [20]]);
  });

  it('does not repeat zero when it equals min', () => {
    expect(slots(direction(5, 0, 20))).toEqual([[0], [20]]);
  });

  it('skips a Probe equal to the load value', () => {
    expect(slots(direction(20, 0, 20))).toEqual([[0]]);
  });

  it('carries the load values as the reference', () => {
    expect(requiredScenarios(direction(5, 0, 9))[0]?.ref).toEqual([5]);
  });
});

describe('required Probes, Bounds and Totals', () => {
  const binding: ResolvedBinding = {
    kind: 'bounds',
    watched: WATCHED,
    lower: 0,
    upper: 10,
    inputs: [input('B2', 3, -1, 4), input('B3', 7, 5, 9)],
  };

  it('lists each cell min, max and zero, then all min, then all max', () => {
    expect(slots(binding)).toEqual([
      [-1, 7],
      [4, 7],
      [0, 7],
      [3, 5],
      [3, 9],
      [-1, 5],
      [4, 9],
    ]);
  });

  it('uses the same order for Totals', () => {
    const totals: ResolvedBinding = {
      kind: 'totals',
      total: WATCHED,
      rows: [{ sheet: 'Sheet1', address: 'C2' }],
      inputs: binding.kind === 'bounds' ? binding.inputs : [],
    };
    expect(slots(totals)).toEqual(slots(binding));
  });

  it('removes duplicates and the load scenario', () => {
    // One cell: all-min and all-max repeat the cell min and max, and min equals the load.
    const one: ResolvedBinding = {
      kind: 'bounds',
      watched: WATCHED,
      lower: 0,
      upper: 1,
      inputs: [input('B2', 2, 2, 8)],
    };
    expect(slots(one)).toEqual([[8]]);
  });
});

describe('required Probes, Resort', () => {
  it('lists reversed, ascending and descending by the first column', () => {
    expect(slots(resort([2, 3, 1], 1))).toEqual([[1, 3, 2], [1, 2, 3], [3, 2, 1]]);
  });

  it('skips an arrangement equal to the load one or one already used', () => {
    // Load is ascending: ascending is skipped. Reversed equals descending: one entry only.
    expect(slots(resort([1, 2, 3], 1))).toEqual([[3, 2, 1]]);
  });

  it('puts numbers before text before booleans and ignores letter case', () => {
    expect(slots(resort(['b', true, 'A', 5], 1))[1]).toEqual([5, 'A', 'b', true]);
  });

  it('keeps equal keys in load order and moves whole rows', () => {
    // Two columns, rows (1,x), (1,y), (0,z).
    const result = slots(resort([1, 'x', 1, 'y', 0, 'z'], 2));
    // Reversed, then ascending. Descending (stable) equals the load arrangement and is skipped.
    expect(result).toEqual([
      [0, 'z', 1, 'y', 1, 'x'],
      [0, 'z', 1, 'x', 1, 'y'],
    ]);
  });

  it('gives nothing for one distinct arrangement', () => {
    expect(slots(resort([4, 4], 1))).toEqual([]);
  });
});

describe('required Probes, Offsetting pairs', () => {
  it('lists X in turn and for each X the loadDerived, refund min above 0, and refund max', () => {
    const pairs = requiredPairs(offsetting({ loadDerived: 30, refundMin: 1, refundMax: 50 }));
    expect(pairs.slice(0, 3)).toEqual([
      { x: 100, r: 30 },
      { x: 100, r: 1 },
      { x: 100, r: 50 },
    ]);
    expect(pairs.map((p) => p.x)).toEqual([100, 100, 100, -5, -5, -5, 200, 200, 200, 0, 0, 0]);
  });

  it('puts loadDerived first and leaves it out when absent', () => {
    expect(requiredPairs(offsetting({ loadDerived: 7, refundMin: 2, refundMax: 9 }))[0]?.r).toBe(7);
    expect(requiredPairs(offsetting({ refundMin: 2, refundMax: 9 }))[0]?.r).toBe(2);
  });

  it('does not use a refund min of 0 as R', () => {
    const pairs = requiredPairs(offsetting({ refundMin: 0, refundMax: 9 }));
    expect(pairs.every((p) => p.r === 9)).toBe(true);
    expect(pairs).toHaveLength(4);
  });

  it('removes repeated pairs and never sends R equal to 0', () => {
    const pairs = requiredPairs(offsetting({ loadDerived: 9, refundMin: 9, refundMax: 9 }));
    expect(pairs).toHaveLength(4);
    expect(requiredPairs(offsetting({ loadDerived: 0, refundMin: 0, refundMax: 4 })).every((p) => p.r === 4)).toBe(
      true,
    );
  });

  it('repeats no X when the load value equals the min', () => {
    const b = offsetting({ refundMin: 0, refundMax: 4 });
    if (b.kind !== 'offsetting') throw new Error('expected offsetting');
    const pairs = requiredPairs({ ...b, base: input('B2', -5, -5, 200) });
    expect(pairs.map((p) => p.x)).toEqual([-5, 200, 0]);
  });

  it('gives no pairs for another kind, and no scenarios for offsetting', () => {
    expect(requiredPairs(direction(1, 0, 2))).toEqual([]);
    expect(requiredScenarios(offsetting({ refundMin: 1, refundMax: 2 }))).toEqual([]);
  });
});
