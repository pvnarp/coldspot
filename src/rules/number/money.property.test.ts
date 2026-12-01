/**
 * Feature: guided-check-ui, Property 1: Money_Number matches a decimal reference
 * Validates: Requirements 11.5, 11.13
 *
 * Feature: guided-check-ui, Property 2: Money_Number is within half a cent of its number
 * Validates: Requirements 11.14
 *
 * The oracles are written here and do not import `src/rules/number`. Property 1 takes the shortest
 * decimal digits of the double from `toExponential()`, scales them by 100 as a `bigint`, divides
 * half up on the magnitude, then groups and signs. Property 2 reads the text back with a reader
 * written here and measures the spacing of doubles with a helper written here.
 *
 * Limit: like the code under test, the Property 1 oracle rounds the shortest decimal text of the
 * double, not its exact binary value. Property 2 is checked in double arithmetic, with the spacing
 * of doubles as its allowance.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { moneyNumber } from './money';

const RUNS = 300;

/** Cents of the magnitude of a finite double: the shortest decimal digits times 100, half up. */
function centsOf(n: number): bigint {
  const [mantissa, exponentText] = Math.abs(n).toExponential().split('e');
  const digits = (mantissa as string).replace('.', '');
  const exponent = Number(exponentText);
  // value = digits * 10^(exponent - (digits.length - 1)); in cents, times 10^2.
  const shift = exponent - (digits.length - 1) + 2;
  const value = BigInt(digits);
  if (shift >= 0) {
    return value * 10n ** BigInt(shift);
  }
  const divisor = 10n ** BigInt(-shift);
  const quotient = value / divisor;
  const remainder = value % divisor;
  return remainder * 2n >= divisor ? quotient + 1n : quotient;
}

function referenceMoney(n: number): string {
  const cents = centsOf(n);
  const dollars = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rest = (cents % 100n).toString().padStart(2, '0');
  const sign = n < 0 && cents !== 0n ? '-' : '';
  return `${sign}$${dollars}.${rest}`;
}

/** Read a Money_Number text back as a number. */
function readMoney(text: string): number {
  const negative = text.startsWith('-');
  const magnitude = Number(text.replace(/[-$,]/g, ''));
  return negative ? -magnitude : magnitude;
}

/** The distance from |x| to the next double above it. */
function spacing(x: number): number {
  const magnitude = Math.abs(x);
  if (magnitude === 0) return Number.MIN_VALUE;
  const exponent = Math.floor(Math.log2(magnitude));
  // Math.log2 can be off by one near a power of two; correct it against the value itself.
  let e = exponent;
  while (2 ** e > magnitude) e -= 1;
  while (2 ** (e + 1) <= magnitude) e += 1;
  return 2 ** (e - 52);
}

const digitString = (min: number, max: number): fc.Arbitrary<string> =>
  fc.stringMatching(/^[0-9]+$/).filter((s) => s.length >= min && s.length <= max);

const arbDigitNumber: fc.Arbitrary<number> = fc
  .tuple(digitString(1, 12), digitString(0, 8), fc.boolean())
  .map(([whole, fraction, negative]) => {
    const value = Number(fraction === '' ? whole : `${whole}.${fraction}`);
    return negative ? -value : value;
  });

const arbTie: fc.Arbitrary<number> = fc
  .tuple(fc.integer({ min: 0, max: 999999 }), fc.integer({ min: 0, max: 99 }), fc.boolean())
  .map(([whole, cents, negative]) => {
    // A figure whose third decimal is 5 with nothing after it: a tie at the third decimal.
    const value = Number(`${whole}.${String(cents).padStart(2, '0')}5`);
    return negative ? -value : value;
  });

const arbExponent: fc.Arbitrary<number> = fc
  .tuple(fc.integer({ min: 1, max: 999999 }), fc.integer({ min: -30, max: 25 }), fc.boolean())
  .map(([mantissa, exponent, negative]) => {
    const value = Number(`${mantissa}e${exponent}`);
    return negative ? -value : value;
  });

const arbTinyNegative: fc.Arbitrary<number> = fc
  .tuple(fc.integer({ min: 1, max: 499 }), fc.integer({ min: 3, max: 12 }))
  .map(([digits, places]) => -Number(`${digits}e-${places}`));

const FIGURES = [
  6701.925706, 10052.888559, 3350.962853, 10000000, 5000000, -5000000, 0.005, 1.005, -0.004, 0, -0,
  0.001, 999.995, 99.995, 0.125, 2.675,
];

const arbMoneyInput: fc.Arbitrary<number> = fc.oneof(
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  arbDigitNumber,
  arbTie,
  arbExponent,
  arbTinyNegative,
  fc.constantFrom(...FIGURES),
);

describe('Feature: guided-check-ui, Property 1: Money_Number matches a decimal reference', () => {
  it('equals the bigint reference for any finite number', () => {
    fc.assert(
      fc.property(arbMoneyInput, (n) => {
        expect(moneyNumber(n)).toBe(referenceMoney(n));
      }),
      { numRuns: RUNS },
    );
  });

  it('has the dollar sign after the sign and exactly two decimals', () => {
    fc.assert(
      fc.property(arbMoneyInput, (n) => {
        expect(moneyNumber(n)).toMatch(/^-?\$\d{1,3}(,\d{3})*\.\d{2}$/);
      }),
      { numRuns: RUNS },
    );
  });

  it('writes the Money_Number of its own value as the same text', () => {
    fc.assert(
      fc.property(arbMoneyInput, (n) => {
        const text = moneyNumber(n);
        expect(moneyNumber(readMoney(text))).toBe(text);
      }),
      { numRuns: RUNS },
    );
  });

  it('pins the figures of Requirement 11, criterion 5', () => {
    const expected: [number, string][] = [
      [6701.925706, '$6,701.93'],
      [10052.888559, '$10,052.89'],
      [3350.962853, '$3,350.96'],
      [10000000, '$10,000,000.00'],
      [5000000, '$5,000,000.00'],
      [-5000000, '-$5,000,000.00'],
    ];
    for (const [n, text] of expected) {
      expect(moneyNumber(n)).toBe(text);
      expect(referenceMoney(n)).toBe(text);
    }
  });
});

const LIMIT = 2 ** 40;

const arbBelowLimit: fc.Arbitrary<number> = fc.oneof(
  fc.double({ min: -LIMIT, max: LIMIT, noNaN: true, noDefaultInfinity: true }).filter((n) => Math.abs(n) < LIMIT),
  arbDigitNumber.filter((n) => Math.abs(n) < LIMIT),
  arbTie,
  arbTinyNegative,
  fc.constantFrom(0.005, 1.005, -0.004, 2.675, 0.125, 999.995),
);

describe('Feature: guided-check-ui, Property 2: Money_Number is within half a cent of its number', () => {
  it('differs from its number by at most 0.005 plus the spacing of doubles at n', () => {
    fc.assert(
      fc.property(arbBelowLimit, (n) => {
        const back = readMoney(moneyNumber(n));
        expect(Math.abs(n - back)).toBeLessThanOrEqual(0.005 + spacing(n));
      }),
      { numRuns: RUNS },
    );
  });

  it('checks its own spacing helper on known values', () => {
    expect(spacing(1)).toBe(2 ** -52);
    expect(spacing(0.5)).toBe(2 ** -53);
    expect(spacing(1.999)).toBe(2 ** -52);
    expect(spacing(2 ** 39)).toBe(2 ** -13);
  });
});
