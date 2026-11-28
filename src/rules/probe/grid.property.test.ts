/**
 * Feature: rules-check, Property 9: Resolution_Grid contents
 * Validates: Requirements 7.6, 7.7, 7.9
 *
 * The oracle is written here and does not import the code under test: it builds the member list
 * from exact bigint integers at a common power of ten (value = int / 10^d) and converts each
 * member to a double with Number('<int>e-<d>'), which rounds once. Limits: lists are built only
 * for small sizes; huge counts are checked by spot indices through the closed form of the series.
 * For a degenerate range (two series points are one double) the test checks only the guarantees
 * the design keeps: size counts positions, at is non-decreasing, nothing throws, and indexOf of a
 * member gives an index whose at equals it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildGrid, buildRefundGrid, type ResolutionGrid } from './grid';

const RUNS = { numRuns: 200 };

function num(int: bigint, d: number): number {
  return Number(`${int.toString()}e-${d}`);
}

function sorted(values: Iterable<bigint>): bigint[] {
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

interface Case {
  d: number;
  minI: bigint;
  resI: bigint;
  count: bigint;
  maxI: bigint;
  loadI: bigint;
  /** How the load was drawn: at the minimum, inside [min, max], or shifted anywhere. */
  loadMode: 'inside' | 'shift' | 'min';
  /** Refund grid only: the derived amount, when there is one. */
  derivedI: bigint | undefined;
}

// About half the cases (a boolean picks them) have 0.1 steps around zero, where float sums drift
// (PR #58 review round 1, should fix 2; the count corrected in a PR #58 follow-up).
const arbCase: fc.Arbitrary<Case> = fc
  .record({
    tenth: fc.boolean(),
    d: fc.integer({ min: 0, max: 3 }),
    minI: fc.bigInt({ min: -3000n, max: 3000n }),
    resI: fc.bigInt({ min: 1n, max: 300n }),
    count: fc.bigInt({ min: 1n, max: 60n }),
    extra: fc.bigInt({ min: 0n, max: 299n }),
    loadShift: fc.bigInt({ min: -1000n, max: 1000n }),
    loadMode: fc.constantFrom('inside', 'shift', 'min'),
    derived: fc.option(fc.bigInt({ min: 0n, max: 4000n }), { nil: undefined }),
  })
  .map((raw) => {
    const r = raw.tenth ? { ...raw, d: 1, minI: raw.minI % 40n, resI: 1n } : raw;
    const extra = r.extra % r.resI;
    const maxI = r.minI + (r.count - 1n) * r.resI + extra;
    // A bigint remainder keeps the sign of loadShift, so it is made non-negative for an inside load.
    const span = maxI - r.minI + 1n;
    const loadI =
      r.loadMode === 'min'
        ? r.minI
        : r.loadMode === 'inside'
          ? r.minI + (((r.loadShift % span) + span) % span)
          : r.minI + r.loadShift;
    return { d: r.d, minI: r.minI, resI: r.resI, count: r.count, maxI, loadI, loadMode: r.loadMode, derivedI: r.derived };
  });

function expectedGrid(c: Case): bigint[] {
  const series: bigint[] = [];
  for (let k = 0n; k < c.count; k += 1n) series.push(c.minI + k * c.resI);
  const extras: bigint[] = [c.maxI, c.loadI];
  if (c.minI <= 0n && c.maxI >= 0n) extras.push(0n);
  return sorted([...series, ...extras]);
}

function checkAgainst(grid: ResolutionGrid, expected: readonly bigint[], d: number): void {
  expect(grid.size).toBe(BigInt(expected.length));
  for (let i = 0; i < expected.length; i += 1) {
    const want = num(expected[i]!, d);
    expect(grid.at(BigInt(i))).toBe(want);
    expect(grid.indexOf(want)).toBe(BigInt(i));
    if (i > 0) expect(grid.at(BigInt(i))).toBeGreaterThan(grid.at(BigInt(i - 1)));
  }
  // Half a unit below the first member is at a finer scale, so no member can equal it.
  expect(grid.indexOf(num(expected[0]! * 10n - 5n, d + 1))).toBeUndefined();
  // Half a unit after each member, between it and the next one, and past the last one (PR #58
  // review round 1, should fix 2).
  for (const member of expected) expect(grid.indexOf(num(member * 10n + 5n, d + 1))).toBeUndefined();
  // The float sum 0.1 + 0.2 is not the member 0.3.
  if (d === 1 && expected.includes(3n)) expect(grid.indexOf(0.1 + 0.2)).toBeUndefined();
  expect(grid.indexOf(Number.NaN)).toBeUndefined();
  expect(grid.indexOf(Number.POSITIVE_INFINITY)).toBeUndefined();
}

describe('Property 9: Resolution_Grid contents', () => {
  it('buildGrid lists the series, max, the load value and zero in range (decimal ranges)', () => {
    fc.assert(
      fc.property(arbCase, (c) => {
        // The generator keeps its promise: an inside load lies in [min, max] (PR #58 follow-up).
        if (c.loadMode === 'inside') expect(c.minI <= c.loadI && c.loadI <= c.maxI).toBe(true);
        const grid = buildGrid(
          { min: num(c.minI, c.d), max: num(c.maxI, c.d), resolution: num(c.resI, c.d) },
          num(c.loadI, c.d),
        );
        checkAgainst(grid, expectedGrid(c), c.d);
      }),
      RUNS,
    );
  });

  it('buildRefundGrid lists the series, max and the derived amount, never a load and never 0', () => {
    fc.assert(
      fc.property(arbCase, (c) => {
        const start = c.minI < 0n ? -c.minI : c.minI;
        // Refund minimum is 0 or above. When it is 0 the series starts one step above it.
        const first = start === 0n ? c.resI : start;
        const maxI = first + (c.count - 1n) * c.resI + (c.maxI - c.minI - (c.count - 1n) * c.resI);
        const series: bigint[] = [];
        for (let k = 0n; k < c.count; k += 1n) series.push(first + k * c.resI);
        const extras = [maxI];
        if (c.derivedI !== undefined && c.derivedI !== 0n) extras.push(c.derivedI);
        const expected = sorted([...series, ...extras].filter((v) => v !== 0n));
        const grid = buildRefundGrid(
          { min: num(start, c.d), max: num(maxI, c.d), resolution: num(c.resI, c.d) },
          c.derivedI === undefined ? undefined : num(c.derivedI, c.d),
        );
        checkAgainst(grid, expected, c.d);
      }),
      RUNS,
    );
  });

  it('huge counts: size, first, last and random positions follow the closed form', () => {
    fc.assert(
      fc.property(
        fc.record({
          d: fc.integer({ min: 0, max: 3 }),
          minI: fc.bigInt({ min: 1n, max: 1000000n }),
          resI: fc.bigInt({ min: 1n, max: 1000n }),
          count: fc.bigInt({ min: 1000n, max: 1000000000n }),
          picks: fc.array(fc.bigInt({ min: 0n, max: 999999999n }), { minLength: 3, maxLength: 3 }),
        }),
        (r) => {
          const maxI = r.minI + (r.count - 1n) * r.resI;
          // load = min, max on the series, min above 0: no extra member joins.
          const grid = buildGrid(
            { min: num(r.minI, r.d), max: num(maxI, r.d), resolution: num(r.resI, r.d) },
            num(r.minI, r.d),
          );
          expect(grid.size).toBe(r.count);
          expect(grid.at(0n)).toBe(num(r.minI, r.d));
          expect(grid.at(r.count - 1n)).toBe(num(maxI, r.d));
          for (const p of r.picks) {
            const k = p % r.count;
            const want = num(r.minI + k * r.resI, r.d);
            expect(grid.at(k)).toBe(want);
            expect(grid.indexOf(want)).toBe(k);
          }
        },
      ),
      RUNS,
    );
  });

  it('degenerate ranges: size counts positions, at is non-decreasing, indexOf of a member is consistent', () => {
    const base = 2n ** 53n;
    fc.assert(
      fc.property(
        fc.record({
          offset: fc.bigInt({ min: 0n, max: 8n }),
          count: fc.bigInt({ min: 1n, max: 6n }),
          loadMode: fc.constantFrom('min', 'max', 'above', 'below'),
        }),
        (r) => {
          const minI = base + r.offset;
          const maxI = minI + r.count - 1n;
          const load = r.loadMode === 'min' ? minI : r.loadMode === 'max' ? maxI : r.loadMode === 'above' ? maxI + 1000n : minI - 1000n;
          const min = num(minI, 0);
          const max = num(maxI, 0);
          const grid = buildGrid({ min, max, resolution: 1 }, num(load, 0));

          // The range is given as doubles, so max may have rounded away from minI + count - 1.
          // The positions are those of the exact values of the two doubles.
          const positions = BigInt(max) - BigInt(min) + 1n;
          const seriesDoubles = new Set<number>();
          for (let k = 0n; k < positions; k += 1n) seriesDoubles.add(Number(BigInt(min) + k));
          const extraDoubles = new Set<number>();
          for (const v of [max, num(load, 0)]) if (!seriesDoubles.has(v)) extraDoubles.add(v);
          expect(grid.size).toBe(positions + BigInt(extraDoubles.size));

          // Every position holds its own double: the series point at each position, with the
          // extras in value order (PR #58 review round 1, blocking 3).
          const members: number[] = [];
          for (let k = 0n; k < positions; k += 1n) members.push(Number(BigInt(min) + k));
          members.push(...extraDoubles);
          members.sort((a, b) => a - b);
          for (let i = 0; i < members.length; i += 1) expect(grid.at(BigInt(i))).toBe(members[i]);
          for (const value of members) {
            const index = grid.indexOf(value);
            expect(index).toBeDefined();
            expect(grid.at(index!)).toBe(value);
          }

          let previous = Number.NEGATIVE_INFINITY;
          for (let i = 0n; i < grid.size; i += 1n) {
            const value = grid.at(i);
            expect(value).toBeGreaterThanOrEqual(previous);
            previous = value;
            const index = grid.indexOf(value);
            expect(index).toBeDefined();
            expect(grid.at(index!)).toBe(value);
          }
          expect(grid.indexOf(min * 2)).toBeUndefined();
        },
      ),
      RUNS,
    );
  });

  it('a refund range with no series point above 0 keeps max and the derived amount only', () => {
    // For example min 0, max 0.05 and resolution 0.1 give the one member 0.05 (PR #58 review
    // round 1, should fix 3).
    fc.assert(
      fc.property(
        fc.record({
          d: fc.integer({ min: 0, max: 3 }),
          resI: fc.bigInt({ min: 2n, max: 300n }),
          maxPick: fc.bigInt({ min: 0n, max: 1000n }),
          derived: fc.option(fc.bigInt({ min: 1n, max: 4000n }), { nil: undefined }),
        }),
        (r) => {
          const maxI = 1n + (r.maxPick % (r.resI - 1n));
          const expected = sorted(r.derived === undefined ? [maxI] : [maxI, r.derived]);
          const grid = buildRefundGrid(
            { min: 0, max: num(maxI, r.d), resolution: num(r.resI, r.d) },
            r.derived === undefined ? undefined : num(r.derived, r.d),
          );
          checkAgainst(grid, expected, r.d);
        },
      ),
      RUNS,
    );
  });

  it('counts every position exactly up to 2^53 + 1, around zero', () => {
    // [-2^52, 2^52] with resolution 1 has 2^53 + 1 distinct positions; a count routed through
    // Number loses one (PR #58 review round 1, should fix 3).
    const edge = 2n ** 52n;
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant([-edge, edge] as const),
          fc.tuple(fc.bigInt({ min: -edge, max: 0n }), fc.bigInt({ min: 0n, max: edge })),
        ),
        fc.array(fc.bigInt({ min: 0n, max: 2n ** 53n }), { minLength: 3, maxLength: 3 }),
        ([minI, maxI], picks) => {
          const grid = buildGrid({ min: Number(minI), max: Number(maxI), resolution: 1 }, 0);
          const size = maxI - minI + 1n;
          expect(grid.size).toBe(size);
          expect(grid.at(size - 1n)).toBe(Number(maxI));
          for (const p of picks) {
            const k = p % size;
            expect(grid.at(k)).toBe(Number(minI + k));
            expect(grid.indexOf(Number(minI + k))).toBe(k);
          }
          expect(grid.indexOf(0.5)).toBeUndefined();
        },
      ),
      RUNS,
    );
  });
});
