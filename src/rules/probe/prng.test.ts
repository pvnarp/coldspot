import { describe, expect, it } from 'vitest';
import type { ResolvedBinding } from '../types';
import { cyrb128, makeRng, seedFromRule } from './prng';

/**
 * Independent sfc32 reference: typed array state, same public algorithm. The output adds the
 * counter before the counter steps, as the published code does; the first version stepped it
 * first, as the production code did (PR #46 review round 1, blocking 5).
 */
function referenceOutputs(seed: readonly number[], skip: number, count: number): number[] {
  const s = new Uint32Array(4);
  s.set(seed);
  const out: number[] = [];
  for (let i = 0; i < skip + count; i += 1) {
    const t = new Uint32Array(1);
    t[0] = s[0]! + s[1]! + s[3]!;
    const a = s[1]! ^ (s[1]! >>> 9);
    const b = s[2]! + (s[2]! << 3);
    const c = ((s[2]! << 21) | (s[2]! >>> 11)) >>> 0;
    s[3] = s[3]! + 1;
    s[0] = a;
    s[1] = b;
    s[2] = c + t[0]!;
    if (i >= skip) out.push(t[0]!);
  }
  return out;
}

function direction(max: number): ResolvedBinding {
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

describe('makeRng', () => {
  it('matches an independent sfc32 after 12 discarded outputs', () => {
    const seed: [number, number, number, number] = [1, 2, 3, 4];
    const rng = makeRng(seed);
    const got = [rng.nextU32(), rng.nextU32(), rng.nextU32(), rng.nextU32(), rng.nextU32()];
    expect(got).toEqual(referenceOutputs(seed, 12, 5));
  });

  it('gives fixed first outputs for fixed seeds', () => {
    const first = (seed: [number, number, number, number]): number[] => {
      const rng = makeRng(seed);
      return [rng.nextU32(), rng.nextU32(), rng.nextU32()];
    };
    expect(first([0, 0, 0, 0])).toEqual(referenceOutputs([0, 0, 0, 0], 12, 3));
    expect(first([0xffffffff, 7, 9, 11])).toEqual(referenceOutputs([0xffffffff, 7, 9, 11], 12, 3));
    expect(first([5, 6, 7, 8])).toEqual(first([5, 6, 7, 8]));
    expect(first([5, 6, 7, 8])).not.toEqual(first([5, 6, 7, 9]));
  });

  it('returns unsigned 32 bit words', () => {
    const rng = makeRng([123, 456, 789, 1011]);
    for (let i = 0; i < 1000; i += 1) {
      const w = rng.nextU32();
      expect(Number.isInteger(w)).toBe(true);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThan(2 ** 32);
    }
  });
});

describe('nextBelow', () => {
  it('is 0 for n of 1', () => {
    const rng = makeRng([1, 2, 3, 4]);
    for (let i = 0; i < 20; i += 1) expect(rng.nextBelow(1n)).toBe(0n);
  });

  it('stays in range for n of 2, 3, 2^64 and 2^200', () => {
    for (const n of [2n, 3n, 2n ** 64n, 2n ** 200n]) {
      const rng = makeRng([9, 8, 7, 6]);
      for (let i = 0; i < 200; i += 1) {
        const v = rng.nextBelow(n);
        expect(v >= 0n && v < n).toBe(true);
      }
    }
  });

  it('reaches both values for n of 2', () => {
    const rng = makeRng([3, 1, 4, 1]);
    const seen = new Set<bigint>();
    for (let i = 0; i < 100; i += 1) seen.add(rng.nextBelow(2n));
    expect(seen.size).toBe(2);
  });

  it('builds its value from bitLength(n) + 64 bits of words', () => {
    // n = 2 has 2 bits, so 66 bits, so 3 words. The value is the three words, masked, modulo n.
    const seed: [number, number, number, number] = [11, 22, 33, 44];
    const words = referenceOutputs(seed, 12, 3);
    const acc = (BigInt(words[0]!) << 64n) | (BigInt(words[1]!) << 32n) | BigInt(words[2]!);
    const expected = (acc & ((1n << 66n) - 1n)) % 2n;
    expect(makeRng(seed).nextBelow(2n)).toBe(expected);
  });

  it('draws bitLength(n) + 64 bits for every n, n of 1 included (PR #58 review round 1, should fix 1)', () => {
    // Decision R7 builds every draw from bitLength(n) + 64 bits of words, with no shortcut, so a
    // draw of 1 takes three words and moves the stream like any other draw.
    const seed: [number, number, number, number] = [1, 2, 3, 4];
    const bounds = [1n, 2n ** 64n - 1n, 2n ** 64n, 2n ** 64n + 1n, 3n, 2n ** 200n - 1n];
    const words = referenceOutputs(seed, 12, 40);
    let at = 0;
    const rng = makeRng(seed);
    for (const n of bounds) {
      const bits = n.toString(2).length + 64;
      let acc = 0n;
      for (let i = 0; i < Math.ceil(bits / 32); i += 1) acc = (acc << 32n) | BigInt(words[at++]!);
      expect(rng.nextBelow(n)).toBe((acc & ((1n << BigInt(bits)) - 1n)) % n);
    }
    expect(rng.nextU32()).toBe(words[at]);
  });

  it('rejects n below 1', () => {
    const rng = makeRng([1, 1, 1, 1]);
    expect(() => rng.nextBelow(0n)).toThrow(RangeError);
    expect(() => rng.nextBelow(-5n)).toThrow(RangeError);
  });
});

describe('cyrb128 and seedFromRule', () => {
  it('gives four unsigned words, the same for the same text', () => {
    const seed = cyrb128('abc');
    expect(seed).toHaveLength(4);
    for (const w of seed) {
      expect(Number.isInteger(w)).toBe(true);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThan(2 ** 32);
    }
    expect(cyrb128('abc')).toEqual(seed);
    expect(cyrb128('abd')).not.toEqual(seed);
  });

  it('gives the same seed for the same binding, built twice', () => {
    expect(seedFromRule(direction(100))).toEqual(seedFromRule(direction(100)));
  });

  it('changes when any one parameter changes', () => {
    const base = direction(100);
    const seeds = new Set<string>([JSON.stringify(seedFromRule(base))]);
    const variants: ResolvedBinding[] = [
      direction(101),
      { ...base, watched: { sheet: 'Sheet1', address: 'E13' } } as ResolvedBinding,
      {
        kind: 'direction',
        input: {
          cell: { sheet: 'Sheet1', address: 'B3' },
          load: 5,
          probe: { min: 0, max: 100, resolution: 1 },
        },
        watched: { sheet: 'Sheet1', address: 'E12' },
      } as ResolvedBinding,
      {
        kind: 'direction',
        input: {
          cell: { sheet: 'Sheet2', address: 'B2' },
          load: 5,
          probe: { min: 0, max: 100, resolution: 1 },
        },
        watched: { sheet: 'Sheet1', address: 'E12' },
      },
      {
        kind: 'direction',
        input: {
          cell: { sheet: 'Sheet1', address: 'B2' },
          load: 5,
          probe: { min: 0, max: 100, resolution: 2 },
        },
        watched: { sheet: 'Sheet1', address: 'E12' },
      },
      {
        kind: 'direction',
        input: {
          cell: { sheet: 'Sheet1', address: 'B2' },
          load: 5,
          probe: { min: -1, max: 100, resolution: 1 },
        },
        watched: { sheet: 'Sheet1', address: 'E12' },
      },
    ];
    for (const v of variants) seeds.add(JSON.stringify(seedFromRule(v)));
    expect(seeds.size).toBe(variants.length + 1);
  });

  it('ignores workbook values and the case of a sheet name', () => {
    const base = direction(100);
    const otherLoad: ResolvedBinding = {
      kind: 'direction',
      input: {
        cell: { sheet: 'sheet1', address: 'B2' },
        load: 77,
        probe: { min: 0, max: 100, resolution: 1 },
      },
      watched: { sheet: 'SHEET1', address: 'E12' },
    };
    expect(seedFromRule(otherLoad)).toEqual(seedFromRule(base));
  });

  it('does not depend on key order', () => {
    const a = direction(100);
    const b = {
      watched: { address: 'E12', sheet: 'Sheet1' },
      input: {
        probe: { resolution: 1, max: 100, min: 0 },
        load: 5,
        cell: { address: 'B2', sheet: 'Sheet1' },
      },
      kind: 'direction',
    } as ResolvedBinding;
    expect(seedFromRule(b)).toEqual(seedFromRule(a));
  });

  it('treats an absent loadDerived like a missing workbook value', () => {
    const offset = (extra: { loadDerived?: number }): ResolvedBinding => ({
      kind: 'offsetting',
      watched: { sheet: 'S', address: 'E1' },
      base: {
        cell: { sheet: 'S', address: 'B2' },
        load: 1,
        probe: { min: 0, max: 9, resolution: 1 },
      },
      refund: { sheet: 'S', address: 'C2' },
      rebooking: { sheet: 'S', address: 'D2' },
      refundLoad: 0,
      rebookingLoad: 0,
      refundAmount: { min: 0, max: 5, resolution: 1 },
      ...extra,
    });
    expect(seedFromRule(offset({ loadDerived: 3 }))).toEqual(seedFromRule(offset({})));
  });
});
