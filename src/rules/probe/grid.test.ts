import { describe, expect, it } from 'vitest';
import { buildGrid, buildRefundGrid, type ResolutionGrid } from './grid';

function members(grid: ResolutionGrid): number[] {
  const out: number[] = [];
  for (let i = 0n; i < grid.size; i += 1n) out.push(grid.at(i));
  return out;
}

describe('buildGrid', () => {
  it('holds every member of the planted range with neighbours 100,000 and 100,001', () => {
    const grid = buildGrid({ min: 0, max: 200000, resolution: 1 }, 100000);
    expect(grid.size).toBe(200001n);
    expect(grid.at(0n)).toBe(0);
    expect(grid.at(200000n)).toBe(200000);
    expect(grid.indexOf(100000)).toBe(100000n);
    expect(grid.indexOf(100001)).toBe(100001n);
    expect(grid.at(100001n) - grid.at(100000n)).toBe(1);
  });

  it('has no float drift for a 0.1 resolution', () => {
    const grid = buildGrid({ min: 0, max: 1, resolution: 0.1 }, 0.5);
    expect(grid.size).toBe(11n);
    const list = members(grid);
    expect(list).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
    expect(grid.indexOf(0.30000000000000004)).toBeUndefined();
    expect(grid.indexOf(0.3)).toBe(3n);
  });

  it('handles a negative min and adds zero when in range', () => {
    const grid = buildGrid({ min: -1, max: 1, resolution: 0.5 }, 0);
    expect(members(grid)).toEqual([-1, -0.5, 0, 0.5, 1]);
    expect(grid.size).toBe(5n);
  });

  it('adds a load outside the range and keeps order', () => {
    const grid = buildGrid({ min: 10, max: 20, resolution: 5 }, 300);
    expect(members(grid)).toEqual([10, 15, 20, 300]);
    expect(grid.indexOf(300)).toBe(3n);
    const low = buildGrid({ min: 10, max: 20, resolution: 5 }, -4);
    expect(members(low)).toEqual([-4, 10, 15, 20]);
    expect(low.indexOf(10)).toBe(1n);
    expect(low.indexOf(-4)).toBe(0n);
  });

  it('adds a load between series points and max when it is off the series', () => {
    const grid = buildGrid({ min: 0, max: 10, resolution: 3 }, 4.5);
    expect(members(grid)).toEqual([0, 3, 4.5, 6, 9, 10]);
    expect(grid.indexOf(4.5)).toBe(2n);
    expect(grid.indexOf(9)).toBe(4n);
    expect(grid.indexOf(10)).toBe(5n);
    expect(grid.indexOf(5)).toBeUndefined();
  });

  it('adds zero only when it is in range', () => {
    expect(members(buildGrid({ min: 1, max: 4, resolution: 2 }, 1))).toEqual([1, 3, 4]);
    expect(members(buildGrid({ min: -3, max: -1, resolution: 2 }, -3))).toEqual([-3, -1]);
    expect(members(buildGrid({ min: -1, max: 2, resolution: 2 }, -1))).toEqual([-1, 0, 1, 2]);
  });

  it('does not repeat zero when it equals min, or max when it ends the series', () => {
    const grid = buildGrid({ min: 0, max: 4, resolution: 2 }, 0);
    expect(members(grid)).toEqual([0, 2, 4]);
  });

  it('returns undefined for a non-member and non-finite values', () => {
    const grid = buildGrid({ min: 0, max: 10, resolution: 1 }, 5);
    expect(grid.indexOf(0.5)).toBeUndefined();
    expect(grid.indexOf(11)).toBeUndefined();
    expect(grid.indexOf(-1)).toBeUndefined();
    expect(grid.indexOf(Number.NaN)).toBeUndefined();
  });

  it('round trips indexOf(at(i)) for a distinct-point grid with extras', () => {
    const grid = buildGrid({ min: -2, max: 7, resolution: 0.25 }, 100);
    let previous = -Infinity;
    for (let i = 0n; i < grid.size; i += 1n) {
      const v = grid.at(i);
      expect(v).toBeGreaterThan(previous);
      previous = v;
      expect(grid.indexOf(v)).toBe(i);
    }
  });

  it('handles exponent-form numbers', () => {
    const grid = buildGrid({ min: 0, max: 0.0000003, resolution: 0.0000001 }, 0);
    expect(grid.size).toBe(4n);
    expect(grid.at(3n)).toBe(0.0000003);
    const big = buildGrid({ min: 1e21, max: 1e21 + 2e21, resolution: 1e21 }, 1e21);
    expect(big.size).toBe(3n);
    expect(big.at(2n)).toBe(3e21);
  });

  it('does not throw for two series points that are the same double, and counts positions', () => {
    const min = 2 ** 53;
    const grid = buildGrid({ min, max: min + 2, resolution: 1 }, min);
    expect(grid.size).toBe(3n);
    const list = members(grid);
    expect(list[0]).toBe(min);
    expect(list[1]).toBe(min);
    expect(list[2]).toBe(min + 2);
    for (let i = 1; i < list.length; i += 1) expect(list[i]!).toBeGreaterThanOrEqual(list[i - 1]!);
    const at = grid.indexOf(min);
    expect(at).toBeDefined();
    expect(grid.at(at!)).toBe(min);
    expect(grid.at(grid.indexOf(min + 2)!)).toBe(min + 2);
  });
});

describe('buildRefundGrid', () => {
  // The series point 0 is left out, since R is above 0 (glossary, Resolution_Grid). These two
  // cases first expected it (PR #46 review round 1, blocking 1).
  it('adds max and loadDerived when it exists', () => {
    const grid = buildRefundGrid({ min: 0, max: 10, resolution: 4 }, 5);
    expect(members(grid)).toEqual([4, 5, 8, 10]);
    expect(grid.indexOf(5)).toBe(1n);
  });

  it('leaves loadDerived out when undefined', () => {
    const grid = buildRefundGrid({ min: 0, max: 10, resolution: 4 }, undefined);
    expect(members(grid)).toEqual([4, 8, 10]);
  });

  it('never adds 0 when the series does not hold it', () => {
    const grid = buildRefundGrid({ min: -3, max: 5, resolution: 4 }, undefined);
    expect(members(grid)).toEqual([-3, 1, 5]);
    expect(grid.indexOf(0)).toBeUndefined();
  });

  it('skips loadDerived when it is already in the series', () => {
    const grid = buildRefundGrid({ min: 1, max: 9, resolution: 4 }, 5);
    expect(members(grid)).toEqual([1, 5, 9]);
  });
});
