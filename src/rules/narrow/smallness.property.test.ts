/**
 * Feature: rules-check, Property 19: Smallness_Order is a strict total order
 * Validates: Requirements 11.2, 11.3, 11.4, 11.5
 *
 * The oracle is written here. Each size becomes a lexicographic key (changed count, total
 * distance, changed indexes, try order; or R, X distance, try order) and the test compares keys
 * with its own comparison. It checks antisymmetry, transitivity, that 0 means the same tryOrder,
 * and that sorting with the code under test equals sorting by the key.
 *
 * Limits: distances are small integers, so the exact-distance path (bigint keys, infinite
 * distances) is not reached here; the PR #48 tests cover it. Each generated size gets a unique
 * tryOrder, as the design says a scenario's first run position is unique.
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

type Key = readonly number[];

/** Lexicographic comparison of number lists; a shorter list that is a prefix is smaller. */
function lex(a: Key, b: Key): -1 | 0 | 1 {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const x = a[i] as number;
    const y = b[i] as number;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (a.length === b.length) return 0;
  return a.length < b.length ? -1 : 1;
}

function scenarioKey(s: ScenarioSize): Key {
  return [s.changedCount, s.totalDistance, ...s.changedIndexes, s.tryOrder];
}

function offsetKey(s: OffsetSize): Key {
  return [s.r, s.xDistance, s.tryOrder];
}

// Small ranges force ties in every field. Indexes are ascending and distinct, and the count
// equals the number of changed indexes, so a key's index part has a fixed length per count.
const arbScenarioFields: fc.Arbitrary<Omit<ScenarioSize, 'tryOrder'>> = fc
  .uniqueArray(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 3 })
  .chain((indexes) =>
    fc.integer({ min: 0, max: 3 }).map((totalDistance) => {
      const changedIndexes = [...indexes].sort((x, y) => x - y);
      return { changedCount: changedIndexes.length, totalDistance, changedIndexes };
    }),
  );

const arbScenarios: fc.Arbitrary<ScenarioSize[]> = fc
  .array(arbScenarioFields, { minLength: 3, maxLength: 12 })
  .map((fields) => fields.map((f, i) => ({ ...f, tryOrder: i })));

const arbOffsets: fc.Arbitrary<OffsetSize[]> = fc
  .array(
    fc.record({ r: fc.integer({ min: 1, max: 3 }), xDistance: fc.integer({ min: 0, max: 3 }) }),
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
});
