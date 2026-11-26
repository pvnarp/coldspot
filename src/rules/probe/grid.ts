import type { ResolvedProbe } from '../types';

/**
 * Resolution_Grid: a decimal series plus at most four extra members, never listed.
 * Limit: when the resolution is finer than the spacing of doubles at the magnitude of
 * min, two series points can be the same double. `at` is then non-decreasing, nothing
 * throws, and `size` counts positions, not distinct values.
 */
export interface ResolutionGrid {
  readonly size: bigint;
  at(index: bigint): number;
  indexOf(value: number): bigint | undefined;
}

/** A decimal number: int / 10^scale. */
interface Dec {
  readonly int: bigint;
  readonly scale: number;
}

function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

/** Parse the text of String(n) (plain or exponent form) into an exact decimal. */
function toDec(n: number): Dec {
  const text = String(n);
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(text);
  if (match === null) return { int: 0n, scale: 0 };
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = match[2] ?? '0';
  const frac = match[3] ?? '';
  const exp = Number(match[4] ?? '0');
  let int = BigInt(whole + frac);
  let scale = frac.length - exp;
  if (scale < 0) {
    int *= pow10(-scale);
    scale = 0;
  }
  return { int: sign * int, scale };
}

function rescale(d: Dec, scale: number): bigint {
  return d.int * pow10(scale - d.scale);
}

function floorDiv(a: bigint, b: bigint): bigint {
  const q = a / b;
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q;
}

/** The decimal text of int / 10^scale, readable by Number(). */
function decText(int: bigint, scale: number): string {
  const negative = int < 0n;
  const digits = (negative ? -int : int).toString().padStart(scale + 1, '0');
  const cut = digits.length - scale;
  const body = scale === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  return negative ? `-${body}` : body;
}

// `noZero` leaves a member equal to 0 out, for the refund grid (glossary, Resolution_Grid: "a
// member equal to 0 is left out, because R is above 0"). Validation keeps the refund min at 0 or
// above, so the only series point that can be 0 is the first: the series then starts one step
// above it (PR #46 review round 1, blocking 1).
function buildFromExtras(range: ResolvedProbe, candidates: readonly number[], noZero = false): ResolutionGrid {
  const minDec = toDec(range.min);
  const resDec = toDec(range.resolution);
  const maxDec = toDec(range.max);
  const finite = candidates.filter((c) => Number.isFinite(c) && !(noZero && c === 0));
  const scale = Math.max(minDec.scale, resDec.scale, maxDec.scale, ...finite.map((c) => toDec(c).scale));
  const resI = rescale(resDec, scale);
  const firstI = rescale(minDec, scale);
  const minI = noZero && firstI === 0n && resI > 0n ? resI : firstI;
  const maxI = rescale(maxDec, scale);

  const count = resI > 0n && maxI >= minI ? (maxI - minI) / resI + 1n : maxI >= minI ? 1n : 0n;

  const pointAt = (k: bigint): number => Number(decText(minI + k * resI, scale));

  /** Series rank (floor) of a decimal, clamped to be usable as an index into 0..count-1. */
  const rankOf = (value: number): bigint => {
    const vd = toDec(value);
    const s = Math.max(scale, vd.scale);
    const up = pow10(s - scale);
    const v = rescale(vd, s);
    if (resI <= 0n) return v < minI * up ? -1n : 0n;
    return floorDiv(v - minI * up, resI * up);
  };

  /** The series index whose point is the double `value`, if any (checks neighbours for degenerate ranges). */
  const seriesIndexOf = (value: number): bigint | undefined => {
    if (count === 0n) return undefined;
    const rank = rankOf(value);
    for (const k of [rank, rank - 1n, rank + 1n]) {
      if (k >= 0n && k < count && pointAt(k) === value) return k;
    }
    return undefined;
  };

  const extras: { value: number; before: bigint }[] = [];
  const seen = new Set<number>();
  for (const c of finite) {
    const value = c === 0 ? 0 : c;
    if (seen.has(value)) continue;
    seen.add(value);
    if (seriesIndexOf(value) !== undefined) continue;
    const rank = rankOf(value);
    const before = rank < 0n ? 0n : rank + 1n > count ? count : rank + 1n;
    extras.push({ value, before });
  }
  extras.sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));

  const size = count + BigInt(extras.length);

  return {
    size,
    at(index: bigint): number {
      let below = 0n;
      for (let j = 0; j < extras.length; j += 1) {
        const extra = extras[j]!;
        const global = extra.before + BigInt(j);
        if (index === global) return extra.value;
        if (index < global) break;
        below += 1n;
      }
      const k = index - below;
      const clamped = k < 0n ? 0n : k >= count ? count - 1n : k;
      return count === 0n ? (extras[0]?.value ?? range.min) : pointAt(clamped);
    },
    indexOf(value: number): bigint | undefined {
      if (!Number.isFinite(value)) return undefined;
      const v = value === 0 ? 0 : value;
      for (let j = 0; j < extras.length; j += 1) {
        const extra = extras[j]!;
        if (extra.value === v) return extra.before + BigInt(j);
      }
      const k = seriesIndexOf(v);
      if (k === undefined) return undefined;
      let below = 0n;
      for (const extra of extras) {
        if (extra.before <= k) below += 1n;
      }
      return k + below;
    },
  };
}

/** Grid of an Input_Cell: series, max, the load value (even outside the range), and 0 when in range. */
export function buildGrid(range: ResolvedProbe, load: number): ResolutionGrid {
  const candidates = [range.max, load];
  if (range.min <= 0 && range.max >= 0) candidates.push(0);
  return buildFromExtras(range, candidates);
}

/** Grid of the refund amount: series, max, and loadDerived when it exists. Never a cell load, never 0. */
export function buildRefundGrid(range: ResolvedProbe, loadDerived: number | undefined): ResolutionGrid {
  const candidates = loadDerived === undefined ? [range.max] : [range.max, loadDerived];
  return buildFromExtras(range, candidates, true);
}
