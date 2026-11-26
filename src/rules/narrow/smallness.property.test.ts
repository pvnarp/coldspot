/**
 * Feature: rules-check, Property 19: Smallness_Order is a strict total order
 * Validates: Requirements 11.2, 11.3, 11.4, 11.5
 *
 * The oracle is written here. Each size becomes a lexicographic key (changed count, total
 * distance, changed indexes, try order; or R, X distance, try order) and the test compares keys
 * with its own comparison. It checks antisymmetry, transitivity, that 0 means the same tryOrder,
 * and that sorting with the code under test equals sorting by the key.
 *
 * Distances: a size may carry an exact distance in units of 2^-1074. It is then the key, even when
 * its plain distance rounds to the same double as another's or is Infinity; without one, an
 * integer plain distance is the key and Infinity sorts above every finite one (PR #59 review round
 * 1, blocking 3). Each generated size gets a unique tryOrder, as the design says a scenario's first
 * run position is unique.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  compareOffsetSmallness,
  compareSmallness,
  type OffsetSize,
  type ScenarioSize,
} from './smallness';

const RUNS = 300;

type Key = readonly (number | bigint)[];

const UNIT = 1n << 1074n;

/** The distance key: the exact distance when given, an integer plain distance in units, or Infinity. */
function distanceKey(plain: number, exact: bigint | undefined): number | bigint {
  if (exact !== undefined) return exact;
  return Number.isFinite(plain) ? BigInt(plain) * UNIT : Number.POSITIVE_INFINITY;
}

// A distance: small integers with no exact key, Infinity with no key, or an exact key whose
// plain distance rounds it (a tie with its neighbours at 1e16, or Infinity for an overflow).
const arbDistance: fc.Arbitrary<{ plain: number; exact?: bigint }> = fc.oneof(
  fc.integer({ min: 0, max: 3 }).map((plain) => ({ plain })),
  fc.constant({ plain: Number.POSITIVE_INFINITY }),
  fc.integer({ min: 0, max: 2 }).map((k) => ({ plain: 1e16, exact: BigInt(1e16) * UNIT + BigInt(k) * UNIT })),
  fc.integer({ min: 0, max: 2 }).map((k) => ({ plain: Number.POSITIVE_INFINITY, exact: (2n ** 1100n + BigInt(k)) * UNIT })),
);

/** Lexicographic comparison of number lists; a shorter list that is a prefix is smaller. */
function lex(a: Key, b: Key): -1 | 0 | 1 {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i] as number | bigint;
    const y = b[i] as number | bigint;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (a.length === b.length) return 0;
  return a.length < b.length ? -1 : 1;
}

function scenarioKey(s: ScenarioSize): Key {
  return [s.changedCount, distanceKey(s.totalDistance, s.totalDistanceExact), ...s.changedIndexes, s.tryOrder];
}

function offsetKey(s: OffsetSize): Key {
  return [s.r, distanceKey(s.xDistance, s.xDistanceExact), s.tryOrder];
}

// Small ranges force ties in every field. Indexes are ascending and distinct, and the count
// equals the number of changed indexes, so a key's index part has a fixed length per count.
const arbScenarioFields: fc.Arbitrary<Omit<ScenarioSize, 'tryOrder'>> = fc
  .uniqueArray(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 3 })
  .chain((indexes) =>
    arbDistance.map((d) => {
      const changedIndexes = [...indexes].sort((x, y) => x - y);
      return {
        changedCount: changedIndexes.length,
        totalDistance: d.plain,
        ...(d.exact === undefined ? {} : { totalDistanceExact: d.exact }),
        changedIndexes,
      };
    }),
  );

// Try orders are a shuffle of the positions, so list order is not try order.
const arbScenarios: fc.Arbitrary<ScenarioSize[]> = fc
  .array(arbScenarioFields, { minLength: 3, maxLength: 12 })
  .chain((fields) =>
    fc
      .shuffledSubarray(fields.map((_f, i) => i), { minLength: fields.length, maxLength: fields.length })
      .map((orders) => fields.map((f, i) => ({ ...f, tryOrder: orders[i] as number }))),
  );

const arbOffsets: fc.Arbitrary<OffsetSize[]> = fc
  .array(
    fc
      .record({ r: fc.integer({ min: 1, max: 3 }), d: arbDistance })
      .map(({ r, d }) => ({ r, xDistance: d.plain, ...(d.exact === undefined ? {} : { xDistanceExact: d.exact }) })),
    { minLength: 3, maxLength: 12 },
  )
  .map((fields) => fields.map((f, i) => ({ ...f, tryOrder: i })));

function checkOrder<T extends { readonly tryOrder: number }>(
  items: readonly T[],
  compare: (a: T, b: T) => -1 | 0 | 1,
  keyOf: (t: T) => Key,
): void {
  for (const a of items) {
    expect(compare(a, a)).toBe(0);
    for (const b of items) {
      const ab = compare(a, b);
      const ba = compare(b, a);
      // Agrees with the reference key, and antisymmetry follows.
      expect(ab).toBe(lex(keyOf(a), keyOf(b)));
      expect(ab + ba).toBe(0);
      // 0 only for the same scenario.
      expect(ab === 0).toBe(a.tryOrder === b.tryOrder);
      for (const c of items) {
        if (ab <= 0 && compare(b, c) <= 0) expect(compare(a, c)).toBeLessThanOrEqual(0);
        if (ab < 0 && compare(b, c) <= 0) expect(compare(a, c)).toBeLessThan(0);
      }
    }
  }
  const byCode = [...items].sort(compare).map((t) => t.tryOrder);
  const byKey = [...items].sort((a, b) => lex(keyOf(a), keyOf(b))).map((t) => t.tryOrder);
  expect(byCode).toEqual(byKey);
}

describe('Feature: rules-check, Property 19: Smallness_Order is a strict total order', () => {
  it('compareSmallness is a strict total order that matches the lexicographic key', () => {
    fc.assert(
      fc.property(arbScenarios, (items) => {
        checkOrder(items, compareSmallness, scenarioKey);
      }),
      { numRuns: RUNS },
    );
  });

  it('compareOffsetSmallness is a strict total order that matches the lexicographic key', () => {
    fc.assert(
      fc.property(arbOffsets, (items) => {
        checkOrder(items, compareOffsetSmallness, offsetKey);
      }),
      { numRuns: RUNS },
    );
  });

  it('tells apart distances that round to one double by their exact keys', () => {
    // Load 1e16: the value 0 is 1e16 away, the value 1 is 1e16 - 1 away, and both plain
    // distances are the double 1e16. The second is smaller (PR #59 review round 1, blocking 3).
    const first: ScenarioSize = { changedCount: 1, totalDistance: 1e16, totalDistanceExact: BigInt(1e16) * UNIT, changedIndexes: [0], tryOrder: 0 };
    const second: ScenarioSize = { changedCount: 1, totalDistance: 1e16, totalDistanceExact: (BigInt(1e16) - 1n) * UNIT, changedIndexes: [0], tryOrder: 1 };
    expect(compareSmallness(second, first)).toBe(-1);
    const pairFirst: OffsetSize = { r: 1, xDistance: 1e16, xDistanceExact: BigInt(1e16) * UNIT, tryOrder: 0 };
    const pairSecond: OffsetSize = { r: 1, xDistance: 1e16, xDistanceExact: (BigInt(1e16) - 1n) * UNIT, tryOrder: 1 };
    expect(compareOffsetSmallness(pairSecond, pairFirst)).toBe(-1);
  });
});
