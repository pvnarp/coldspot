import { describe, expect, it } from 'vitest';
import type { ResolvedBinding, ResolvedCell, ResolvedInput, Scenario } from '../types';
import { probeStream, toRequest, type Probe } from './plan';
import { requiredPairs, requiredScenarios } from './required';
import type { OffsetScenario } from './space';

const WATCHED: ResolvedCell = { sheet: 'Sheet1', address: 'E12' };
const OUTPUTS = [{ sheet: 'Sheet1', address: 'E12' }];

function input(address: string, load: number, min: number, max: number): ResolvedInput {
  return { cell: { sheet: 'Sheet1', address }, load, probe: { min, max, resolution: 1 } };
}

function take(binding: ResolvedBinding, budget: number): Probe[] {
  return Array.from(probeStream(binding, budget));
}

function bounds(): ResolvedBinding {
  return {
    kind: 'bounds',
    watched: WATCHED,
    lower: 0,
    upper: 10,
    inputs: [input('B2', 5, 0, 3), input('B3', 1, 0, 2)],
  };
}

function offsetting(): ResolvedBinding {
  return {
    kind: 'offsetting',
    watched: WATCHED,
    base: input('B2', 100, 0, 3),
    refund: { sheet: 'Sheet1', address: 'C2' },
    rebooking: { sheet: 'Sheet1', address: 'D2' },
    refundLoad: 0,
    rebookingLoad: 0,
    refundAmount: { min: 1, max: 2, resolution: 1 },
  };
}

function resort(): ResolvedBinding {
  const loads = [3, 1, 2];
  return {
    kind: 'resort',
    watched: WATCHED,
    block: {
      sheet: 'Sheet1',
      topLeft: 'A1',
      bottomRight: 'A3',
      rows: 3,
      cols: 1,
      cells: loads.map((_v, i) => ({ sheet: 'Sheet1', address: `A${i + 1}` })),
      loads: loads.map((value) => ({ type: 'number' as const, value })),
    },
  };
}

describe('toRequest', () => {
  it('assigns nothing for an unchanged slot and one assignment per changed cell', () => {
    const scenario: Scenario = { slots: [5, 2], ref: [5, 1] };
    const request = toRequest(bounds(), scenario, OUTPUTS);
    expect(request.inputs).toEqual([{ sheet: 'Sheet1', address: 'B3', value: 2 }]);
    expect(request.outputs).toEqual(OUTPUTS);
  });

  it('assigns nothing for the load scenario', () => {
    expect(toRequest(bounds(), { slots: [5, 1], ref: [5, 1] }, OUTPUTS).inputs).toEqual([]);
  });

  it('assigns all three cells in the offsetting changed run (X, -R, +R)', () => {
    const request = toRequest(offsetting(), { x: 7, r: 2 }, OUTPUTS);
    expect(request.inputs).toEqual([
      { sheet: 'Sheet1', address: 'B2', value: 7 },
      { sheet: 'Sheet1', address: 'C2', value: -2 },
      { sheet: 'Sheet1', address: 'D2', value: 2 },
    ]);
  });

  it('assigns X, 0 and 0 in the Reference run, with no negative zero', () => {
    const request = toRequest(offsetting(), { x: 7, r: 0 }, OUTPUTS);
    expect(request.inputs.map((a) => a.value)).toEqual([7, 0, 0]);
    expect(Object.is(request.inputs[1]?.value, 0)).toBe(true);
  });

  it('moves constants only inside the Sort_Block in a Resort request', () => {
    const request = toRequest(resort(), { slots: [1, 2, 3], ref: [3, 1, 2] }, OUTPUTS);
    expect(request.inputs).toEqual([
      { sheet: 'Sheet1', address: 'A1', value: 1 },
      { sheet: 'Sheet1', address: 'A2', value: 2 },
      { sheet: 'Sheet1', address: 'A3', value: 3 },
    ]);
    expect(request.inputs.every((a) => a.sheet === 'Sheet1' && /^A[123]$/.test(a.address))).toBe(true);
  });

  it('has at most one assignment per cell', () => {
    const request = toRequest(resort(), { slots: [2, 3, 1], ref: [3, 1, 2] }, OUTPUTS);
    const keys = request.inputs.map((a) => `${a.sheet}!${a.address}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('rejects a scenario of the wrong shape', () => {
    expect(() => toRequest(offsetting(), { slots: [1], ref: [1] }, OUTPUTS)).toThrow(RangeError);
    expect(() => toRequest(bounds(), { x: 1, r: 1 }, OUTPUTS)).toThrow(RangeError);
  });
});

describe('probeStream', () => {
  it('gives the required Probes first, in order', () => {
    const binding = bounds();
    const required = requiredScenarios(binding).map((s) => s.slots);
    const got = take(binding, 2000).map((p) => (p as Scenario).slots);
    expect(got.slice(0, required.length)).toEqual(required);
  });

  it('gives the required pairs first for the offsetting pattern', () => {
    const binding = offsetting();
    const required = requiredPairs(binding);
    expect(take(binding, 2000).slice(0, required.length)).toEqual(required);
  });

  it('is deterministic for one binding', () => {
    expect(take(bounds(), 2000)).toEqual(take(bounds(), 2000));
    expect(take(offsetting(), 2000)).toEqual(take(offsetting(), 2000));
  });

  it('ends when the space is used up, with no repeat and never the load scenario', () => {
    const got = take(bounds(), 2000).map((p) => JSON.stringify((p as Scenario).slots));
    // 4 values for B2 (0..3, load 5 joins) times 3 for B3 (0..2, load 1 is a member): 5 x 3 = 15.
    expect(got.length).toBe(14);
    expect(new Set(got).size).toBe(got.length);
    expect(got).not.toContain(JSON.stringify([5, 1]));
  });

  it('never yields a pair with R equal to 0 and never repeats a pair', () => {
    const got = take(offsetting(), 2000) as OffsetScenario[];
    expect(got.every((p) => p.r !== 0)).toBe(true);
    expect(new Set(got.map((p) => JSON.stringify([p.x, p.r]))).size).toBe(got.length);
  });

  it('stops at the budget', () => {
    expect(take(bounds(), 3).length).toBe(3);
    expect(take(bounds(), 0).length).toBe(0);
  });

  it('never yields a Resort arrangement equal to the load one', () => {
    const got = take(resort(), 2000).map((p) => JSON.stringify((p as Scenario).slots));
    expect(got.length).toBe(5);
    expect(got).not.toContain(JSON.stringify([3, 1, 2]));
  });
});
