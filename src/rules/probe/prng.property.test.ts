/**
 * Feature: rules-check, Property 10: The seeded generator is deterministic and in range
 * Validates: Requirements 7.4
 *
 * The oracles are written here: replay equality of two generators built from one seed, a
 * leaf-by-leaf change of one rule parameter, and the range check [0, n). Limit: two different
 * rules could in principle share a seed (a 128 bit hash collision); the test treats that as
 * impossible in practice, so a failure there would show as a differing-seed failure.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbBinding } from '../../testing/arbRules';
import type { ResolvedBinding } from '../types';
import { makeRng, seedFromRule } from './prng';

type Seed = [number, number, number, number];

const arbSeed: fc.Arbitrary<Seed> = fc.tuple(
  fc.integer({ min: 0, max: 0xffffffff }),
  fc.integer({ min: 0, max: 0xffffffff }),
  fc.integer({ min: 0, max: 0xffffffff }),
  fc.integer({ min: 0, max: 0xffffffff }),
);

const arbBound: fc.Arbitrary<bigint> = fc.oneof(
  fc.bigInt({ min: 1n, max: 64n }),
  fc.bigInt({ min: 1n, max: 2n ** 200n }),
  fc.integer({ min: 0, max: 200 }).map((k) => 2n ** BigInt(k)),
);

// Keys that hold workbook values. They are not part of the seed, so the test does not change them.
const VALUE_KEYS: ReadonlySet<string> = new Set([
  'load',
  'loads',
  'refundLoad',
  'rebookingLoad',
  'loadDerived',
]);

type Container = Record<string, unknown> | unknown[];

interface Leaf {
  parent: Container;
  key: string | number;
}

/** Numbers, and address strings, that belong to the rule and not to the workbook values. */
function collectLeaves(value: unknown, out: Leaf[]): void {
  if (Array.isArray(value)) {
    value.forEach((item, i) => {
      if (typeof item === 'number') out.push({ parent: value, key: i });
      else collectLeaves(item, out);
    });
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  const record = value as Record<string, unknown>;
  for (const [key, child] of Object.entries(record)) {
    if (VALUE_KEYS.has(key)) continue;
    if (typeof child === 'number' && Number.isFinite(child)) out.push({ parent: record, key });
    else if (typeof child === 'string' && key === 'address') out.push({ parent: record, key });
    else collectLeaves(child, out);
  }
}

function setLeaf(leaf: Leaf, value: number | string): void {
  if (Array.isArray(leaf.parent)) leaf.parent[leaf.key as number] = value;
  else leaf.parent[leaf.key as string] = value;
}

function getLeaf(leaf: Leaf): unknown {
  return Array.isArray(leaf.parent)
    ? leaf.parent[leaf.key as number]
    : leaf.parent[leaf.key as string];
}

describe('Property 10: the seeded generator is deterministic and in range', () => {
  it('gives the same seed for the same rule, built twice', () => {
    fc.assert(
      fc.property(arbBinding, (binding) => {
        const copy = structuredClone(binding);
        expect(seedFromRule(copy)).toEqual(seedFromRule(binding));
      }),
      { numRuns: 200 },
    );
  });

  it('gives a different seed when any one rule parameter changes', () => {
    fc.assert(
      fc.property(arbBinding, fc.nat(), (binding, pick) => {
        const changed: ResolvedBinding = structuredClone(binding);
        const leaves: Leaf[] = [];
        collectLeaves(changed, leaves);
        fc.pre(leaves.length > 0);
        const leaf = leaves[pick % leaves.length]!;
        const before = getLeaf(leaf);
        const after = typeof before === 'number' ? before + 0.5 : `${String(before)}9`;
        fc.pre(after !== before);
        setLeaf(leaf, after);
        expect(seedFromRule(changed)).not.toEqual(seedFromRule(binding));
      }),
      { numRuns: 200 },
    );
  });

  it('gives the same sequence for the same seed, and stays in [0, n)', () => {
    fc.assert(
      fc.property(arbSeed, fc.array(arbBound, { minLength: 1, maxLength: 12 }), (seed, bounds) => {
        const first = makeRng(seed);
        const replay = makeRng(seed);
        for (const n of bounds) {
          const v = first.nextBelow(n);
          expect(v >= 0n && v < n).toBe(true);
          expect(replay.nextBelow(n)).toBe(v);
        }
        expect(replay.nextU32()).toBe(first.nextU32());
      }),
      { numRuns: 200 },
    );
  });

  it('stays in range for n of 1 and for n near 2^200', () => {
    fc.assert(
      fc.property(arbSeed, fc.bigInt({ min: 0n, max: 1000n }), (seed, offset) => {
        const rng = makeRng(seed);
        expect(rng.nextBelow(1n)).toBe(0n);
        const top = 2n ** 200n - offset;
        const v = rng.nextBelow(top);
        expect(v >= 0n && v < top).toBe(true);
      }),
      { numRuns: 200 },
    );
  });
});
