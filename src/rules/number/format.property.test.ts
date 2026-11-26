/**
 * Feature: rules-check, Property 4: Formats apply only when supported
 * Validates: Requirements 2.12, 2.14, 2.15, 2.16, 2.17, 2.18
 *
 * The oracle is written here and does not import the code under test. It builds each format code
 * from known parts, so it knows what the code means without parsing it, and it uses a `bigint`
 * decimal reference like the one of Property 3. Which cell's format a displayed value takes
 * (2.15 to 2.17) is checked in Property 28 (task 20.5), not here.
 *
 * Limit: like the code under test, the oracle rounds the shortest decimal text of the double,
 * not its exact binary value.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Observed } from '../types';
import { displayNumber, displayValue } from './format';
import { noNumberFormats } from './source';

function pow10(k: number): bigint {
  return 10n ** BigInt(k);
}

/** The magnitude of a finite double times 10^places, rounded half up, as a bigint. */
function scaledMagnitude(n: number, places: number): bigint {
  const [mantissa, exponentText] = Math.abs(n).toExponential().split('e');
  const digits = (mantissa as string).replace('.', '');
  const exponent = Number(exponentText);
  const shift = exponent - (digits.length - 1) + places;
  const value = BigInt(digits);
  if (shift >= 0) {
    return value * pow10(shift);
  }
  const divisor = pow10(-shift);
  return (value * 2n + divisor) / (divisor * 2n);
}

function group(whole: string): string {
  let grouped = '';
  for (let i = 0; i < whole.length; i += 1) {
    if (i > 0 && (whole.length - i) % 3 === 0) grouped += ',';
    grouped += whole[i];
  }
  return grouped;
}

/** The Plain_Number reference of Property 3. */
function referencePlain(n: number): string {
  const scaled = scaledMagnitude(n, 6);
  const whole = group((scaled / pow10(6)).toString());
  let fraction = (scaled % pow10(6)).toString().padStart(6, '0');
  while (fraction.length > 2 && fraction.endsWith('0')) {
    fraction = fraction.slice(0, -1);
  }
  const sign = n < 0 && scaled !== 0n ? '-' : '';
  return `${sign}${whole}.${fraction}`;
}

interface Parts {
  readonly prefix: '' | '$' | { readonly literal: string };
  readonly grouped: boolean;
  readonly decimals: number;
  readonly suffix: '' | '%' | { readonly literal: string };
}

function codeOf(p: Parts): string {
  const prefix = typeof p.prefix === 'string' ? p.prefix : `"${p.prefix.literal}"`;
  const suffix = typeof p.suffix === 'string' ? p.suffix : `"${p.suffix.literal}"`;
  const decimals = p.decimals > 0 ? `.${'0'.repeat(p.decimals)}` : '';
  return `${prefix}${p.grouped ? '#,##0' : '0'}${decimals}${suffix}`;
}

function referenceFormatted(n: number, p: Parts): string {
  const percent = p.suffix === '%';
  const places = p.decimals + (percent ? 2 : 0);
  const scaled = scaledMagnitude(n, places);
  const wholeDigits = (scaled / pow10(p.decimals)).toString();
  const fraction = (scaled % pow10(p.decimals)).toString().padStart(p.decimals, '0');
  const whole = p.grouped ? group(wholeDigits) : wholeDigits;
  const digits = p.decimals > 0 ? `${whole}.${fraction}` : whole;
  const isZero = !/[1-9]/.test(digits);
  const sign = n < 0 && !isZero ? '-' : '';
  const prefix = typeof p.prefix === 'string' ? p.prefix : p.prefix.literal;
  const suffix = typeof p.suffix === 'string' ? p.suffix : p.suffix.literal;
  return `${sign}${prefix}${digits}${suffix}`;
}

// An empty literal is supported too (design grammar; PR #57 review round 1, should fix 4).
const arbLiteral: fc.Arbitrary<{ readonly literal: string }> = fc
  .string({ unit: fc.constantFrom('a', 'B', ' ', 'E', 'U', 'R', '-', '.', '#', '0', '%', '$', ','), minLength: 0, maxLength: 5 })
  .map((literal) => ({ literal }));

const arbParts: fc.Arbitrary<Parts> = fc.record({
  prefix: fc.oneof(fc.constant<'' | '$'>(''), fc.constant<'' | '$'>('$'), arbLiteral),
  grouped: fc.boolean(),
  decimals: fc.integer({ min: 0, max: 6 }),
  suffix: fc.oneof(fc.constant<'' | '%'>(''), fc.constant<'' | '%'>('%'), arbLiteral),
});

// Codes that the grammar does not accept. Each must fall back to a Plain_Number.
const NEAR_MISSES: readonly string[] = [
  '0.00;[Red]0.00',
  '0.00;0.00',
  '[Red]0.00',
  '[Red]#,##0',
  '@',
  '0.00_)',
  '*-0.00',
  '0.0?',
  '0.00E+00',
  'm/d/yyyy',
  'hh:mm',
  '0.0000000',
  '0.',
  '#,###',
  '$$0.00',
  '0.00 ',
  ' 0.00',
  '0,00',
  '#,##0.0000000',
  '$',
  '%',
  '0%%',
  'x0.00',
];

const arbNearMiss: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...NEAR_MISSES),
  // A supported code with one unsupported section or tail added.
  fc
    .tuple(arbParts, fc.constantFrom(';0.00', ';@', '[Red]', '_)', '*x', '?', 'E+00', '0000000'))
    .map(([parts, extra]) => (extra === '[Red]' ? `${extra}${codeOf(parts)}` : `${codeOf(parts)}${extra}`)),
  // A literal holding a semicolon or a quote, as the prefix or the suffix (PR #57 review round 1,
  // should fix 4).
  fc
    .tuple(arbParts, arbLiteral, fc.constantFrom(';', '"'), arbLiteral, fc.boolean())
    .map(([parts, before, bad, after, asPrefix]) => {
      const literal = `"${before.literal}${bad}${after.literal}"`;
      const body = codeOf({ ...parts, prefix: '', suffix: '' });
      return asPrefix ? `${literal}${body}` : `${body}${literal}`;
    }),
);

const arbGeneral: fc.Arbitrary<string | undefined> = fc.oneof(
  fc.constant<string | undefined>(undefined),
  fc.constant<string | undefined>(''),
  fc
    .array(fc.boolean(), { minLength: 7, maxLength: 7 })
    .map((flags) => [...'General'].map((c, i) => (flags[i] === true ? c.toUpperCase() : c.toLowerCase())).join('')),
);

const arbNumber: fc.Arbitrary<number> = fc.oneof(
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  // Ties and values near the rounding edge of a short format.
  fc.integer({ min: -2_000_000, max: 2_000_000 }).map((k) => k / 1000),
  fc.integer({ min: -2_000_000, max: 2_000_000 }).map((k) => k / 200),
  fc.integer({ min: -100_000, max: 100_000 }).map((k) => k / 1e7),
);

describe('Property 4: Formats apply only when supported', () => {
  it('applies a supported format as the bigint reference does', () => {
    fc.assert(
      fc.property(arbParts, arbNumber, (parts, n) => {
        expect(displayNumber(n, codeOf(parts))).toBe(referenceFormatted(n, parts));
      }),
      { numRuns: 500 },
    );
  });

  it('writes a Plain_Number for a missing, empty or General code in any letter case', () => {
    fc.assert(
      fc.property(arbGeneral, arbNumber, (code, n) => {
        expect(displayNumber(n, code)).toBe(referencePlain(n));
      }),
      { numRuns: 200 },
    );
  });

  it('writes a Plain_Number for a code the grammar does not accept', () => {
    fc.assert(
      fc.property(arbNearMiss, arbNumber, (code, n) => {
        expect(displayNumber(n, code)).toBe(referencePlain(n));
      }),
      { numRuns: 500 },
    );
  });

  it('applies a format to numbers only', () => {
    const arbOther: fc.Arbitrary<Observed> = fc.oneof(
      fc.string({ maxLength: 12 }).map((value): Observed => ({ kind: 'text', value })),
      fc.boolean().map((value): Observed => ({ kind: 'boolean', value })),
      fc.constant<Observed>({ kind: 'empty' }),
      fc
        .constantFrom('#DIV/0!', '#N/A', '#VALUE!', '#REF!')
        .map((code): Observed => ({ kind: 'error', code }) as Observed),
    );
    const arbCode: fc.Arbitrary<string | undefined> = fc.oneof(arbParts.map(codeOf), arbNearMiss, arbGeneral);
    fc.assert(
      fc.property(arbOther, arbCode, (observed, code) => {
        const expected =
          observed.kind === 'text'
            ? observed.value
            : observed.kind === 'boolean'
              ? observed.value
                ? 'TRUE'
                : 'FALSE'
              : observed.kind === 'empty'
                ? 'empty'
                : String((observed as { readonly code: unknown }).code);
        expect(displayValue(observed, code)).toBe(expected);
      }),
      { numRuns: 200 },
    );
  });

  it('gives no code for any cell from noNumberFormats, so each number reads as a Plain_Number', () => {
    // PR #57 review round 1, blocking 5: the format source used today is part of Property 4.
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), fc.string({ maxLength: 8 }), arbNumber, (sheet, address, n) => {
        const code = noNumberFormats.formatOf(sheet, address);
        expect(code).toBeUndefined();
        expect(displayNumber(n, code)).toBe(referencePlain(n));
      }),
      { numRuns: 200 },
    );
  });

  it('formats a number value through its code in displayValue', () => {
    fc.assert(
      fc.property(arbParts, arbNumber, (parts, n) => {
        expect(displayValue({ kind: 'number', value: n }, codeOf(parts))).toBe(referenceFormatted(n, parts));
      }),
      { numRuns: 200 },
    );
  });
});
