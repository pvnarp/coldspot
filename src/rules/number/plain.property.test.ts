/**
 * Feature: rules-check, Property 3: Plain_Number matches a decimal reference
 * Validates: Requirements 2.9, 2.10, 2.11
 *
 * The oracle is written here and does not import the code under test. It takes the shortest
 * decimal digits of the double from `toExponential()`, scales them by 10^6 as a `bigint`, divides
 * half up on the magnitude, then applies padding, grouping and the sign.
 *
 * Limit: like the code under test, the oracle rounds the shortest decimal text of the double,
 * not its exact binary value.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatPlainNumber } from './plain';

function pow10(k: number): bigint {
  return 10n ** BigInt(k);
}

/** The magnitude of a finite double, scaled by 10^6 and rounded half up. */
function scaledMagnitude(n: number): bigint {
  const [mantissa, exponentText] = Math.abs(n).toExponential().split('e');
  const digits = (mantissa as string).replace('.', '');
  const exponent = Number(exponentText);
  // value = digits * 10^(exponent - (digits.length - 1)); scaled value = that * 10^6.
  const shift = exponent - (digits.length - 1) + 6;
  const value = BigInt(digits);
  if (shift >= 0) {
    return value * pow10(shift);
  }
  const divisor = pow10(-shift);
  return (value * 2n + divisor) / (divisor * 2n);
}

function referencePlain(n: number): string {
  const scaled = scaledMagnitude(n);
  const whole = (scaled / pow10(6)).toString();
  let fraction = (scaled % pow10(6)).toString().padStart(6, '0');
  while (fraction.length > 2 && fraction.endsWith('0')) {
    fraction = fraction.slice(0, -1);
  }
  let grouped = '';
  for (let i = 0; i < whole.length; i += 1) {
    if (i > 0 && (whole.length - i) % 3 === 0) grouped += ',';
    grouped += whole[i];
  }
  const sign = n < 0 && scaled !== 0n ? '-' : '';
  return `${sign}${grouped}.${fraction}`;
}

const arbDouble: fc.Arbitrary<number> = fc.double({ noNaN: true, noDefaultInfinity: true });

const arbDigits = (min: number, max: number): fc.Arbitrary<string> =>
  fc
    .array(fc.integer({ min: 0, max: 9 }), { minLength: min, maxLength: max })
    .map((d) => d.join(''));

// Numbers built from digit strings, with an exponent form.
const arbExponentForm: fc.Arbitrary<number> = fc
  .tuple(
    fc.boolean(),
    fc.integer({ min: 1, max: 9 }),
    arbDigits(0, 12),
    fc.integer({ min: -30, max: 25 }),
  )
  .map(([negative, lead, rest, exponent]) => Number(`${negative ? '-' : ''}${String(lead)}.${rest}0e${String(exponent)}`));

// Ties at the seventh decimal, and nines that carry into the integer part.
const arbTie: fc.Arbitrary<number> = fc
  .tuple(fc.boolean(), arbDigits(1, 8), arbDigits(6, 6), fc.constantFrom('5', '4', '6', '50', '9', '99'))
  .map(([negative, whole, fraction, tail]) => Number(`${negative ? '-' : ''}${whole}.${fraction}${tail}`));

const arbCarry: fc.Arbitrary<number> = fc
  .tuple(fc.boolean(), fc.integer({ min: 0, max: 7 }), fc.integer({ min: 6, max: 9 }))
  .map(([negative, nines, fractionNines]) =>
    Number(`${negative ? '-' : ''}${'9'.repeat(nines)}${nines === 0 ? '0' : ''}.${'9'.repeat(fractionNines)}5`),
  );

// Negatives that round to zero.
const arbTiny: fc.Arbitrary<number> = fc
  .tuple(fc.boolean(), fc.integer({ min: 1, max: 4 }), fc.integer({ min: 7, max: 30 }))
  .map(([negative, lead, places]) => Number(`${negative ? '-' : ''}${String(lead)}e-${String(places)}`));

describe('Property 3: Plain_Number matches a decimal reference', () => {
  it('matches the bigint reference for any finite double', () => {
    fc.assert(
      fc.property(arbDouble, (n) => {
        expect(formatPlainNumber(n)).toBe(referencePlain(n));
      }),
      { numRuns: 500 },
    );
  });

  it('matches the reference for exponent forms, ties, carries and tiny negatives', () => {
    fc.assert(
      fc.property(fc.oneof(arbExponentForm, arbTie, arbCarry, arbTiny), (n) => {
        expect(formatPlainNumber(n)).toBe(referencePlain(n));
      }),
      { numRuns: 500 },
    );
  });

  it('never writes a minus sign for a result that is all zeros', () => {
    fc.assert(
      fc.property(arbTiny, (n) => {
        // Every arbTiny value rounds to zero at six decimals (PR #57 review round 1, nit 1).
        expect(formatPlainNumber(n)).toBe('0.00');
      }),
      { numRuns: 200 },
    );
  });
});
