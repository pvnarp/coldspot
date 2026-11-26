// Exact arithmetic on finite doubles (PR #48 review round 2, blocking 1 and 2).
//
// Every finite double is an integer multiple of 2^-1074, the smallest subnormal. `exactOf` gives
// that integer as a bigint, so sums and differences of doubles are exact, and `fromExact` rounds a
// bigint multiple back to the nearest double, ties to even, as IEEE 754 addition would.

const SCALE = 1074;

/** The finite double `x` as the exact integer `x * 2^1074`. */
export function exactOf(x: number): bigint {
  if (!Number.isFinite(x)) throw new RangeError('exactOf needs a finite number');
  if (x === 0) return 0n;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0);
  const lo = view.getUint32(4);
  const exponent = (hi >>> 20) & 0x7ff;
  const fraction = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  const magnitude = exponent === 0 ? fraction : ((1n << 52n) | fraction) << BigInt(exponent - 1);
  return hi >>> 31 === 1 ? -magnitude : magnitude;
}

/** The double nearest to `n * 2^-1074`, ties to even; Infinity when it is beyond the largest. */
export function fromExact(n: bigint): number {
  if (n === 0n) return 0;
  const negative = n < 0n;
  const m = negative ? -n : n;
  const bits = m.toString(2).length;
  let value: number;
  if (bits <= 55) {
    // Number(m) rounds once to 53 bits. The scaled result is at least 2^-1074 apart from its
    // neighbours (subnormal) or normal, so multiplying by the power of 2 is exact.
    value = Number(m) * Number.MIN_VALUE;
  } else {
    // Keep 55 bits, the last a sticky bit for everything shifted out, so the one rounding by
    // Number() to 53 bits is correct. The result is normal, so the power of 2 is exact.
    const shift = bits - 55;
    let top = m >> BigInt(shift);
    if ((m & ((1n << BigInt(shift)) - 1n)) !== 0n) top |= 1n;
    value = Number(top) * 2 ** (shift - SCALE);
  }
  return negative ? -value : value;
}

/** The absolute value of a bigint. */
export function absExact(n: bigint): bigint {
  return n < 0n ? -n : n;
}
