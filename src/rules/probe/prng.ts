// Seeded generator for probe generation (design Decision R7). `cyrb128` hashes a canonical string
// of the resolved rule to four 32 bit words. `sfc32` is the generator. Both are small public
// algorithms written here, with no dependency. No Math.random and no clock: the same rule gives
// the same sequence.

import { sheetKey } from '../cellIndex';
import type { ResolvedBinding } from '../types';

export type Seed = [number, number, number, number];

export interface Rng {
  nextU32(): number;
  nextBelow(n: bigint): bigint;
}

/** Keys that hold workbook values. They stay out of the seed, so the seed depends on the rule only. */
const VALUE_KEYS: ReadonlySet<string> = new Set([
  'load',
  'loads',
  'refundLoad',
  'rebookingLoad',
  'loadDerived',
]);

/** Keys whose string value is a sheet name. The seed holds its sheet key. */
const SHEET_KEYS: ReadonlySet<string> = new Set(['sheet']);

function canonical(value: unknown, key: string | undefined): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    return JSON.stringify(key !== undefined && SHEET_KEYS.has(key) ? sheetKey(value) : value);
  }
  if (typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item, undefined)).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => !VALUE_KEYS.has(k) && v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v, k)}`).join(',')}}`;
  }
  return 'null';
}

/** The canonical string of a resolved rule: kind and parameters only, keys sorted. */
export function canonicalRuleString(binding: ResolvedBinding): string {
  return canonical(binding, undefined);
}

/** The public `cyrb128` string hash. */
export function cyrb128(text: string): Seed {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i += 1) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export function seedFromRule(binding: ResolvedBinding): [number, number, number, number] {
  return cyrb128(canonicalRuleString(binding));
}

function bitLength(n: bigint): number {
  return n.toString(2).length;
}

export function makeRng(seed: readonly [number, number, number, number]): Rng {
  let a = seed[0] | 0;
  let b = seed[1] | 0;
  let c = seed[2] | 0;
  let d = seed[3] | 0;

  const nextU32 = (): number => {
    // The published order: the output adds the counter, then the counter steps (PR #46 review
    // round 1, blocking 5).
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };

  for (let i = 0; i < 12; i += 1) nextU32();

  const nextBelow = (n: bigint): bigint => {
    if (n <= 0n) throw new RangeError('nextBelow needs n above 0');
    // No shortcut for n of 1: every draw takes its bitLength(n) + 64 bits, as Decision R7 says,
    // so the stream moves the same way for every n (PR #58 review round 1, should fix 1).
    const bits = bitLength(n) + 64;
    const words = Math.ceil(bits / 32);
    let acc = 0n;
    for (let i = 0; i < words; i += 1) acc = (acc << 32n) | BigInt(nextU32());
    const mask = (1n << BigInt(bits)) - 1n;
    return (acc & mask) % n;
  };

  return { nextU32, nextBelow };
}
