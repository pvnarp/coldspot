/**
 * Unit tests for Plain_Number (Requirement 2, criteria 9 to 11).
 *
 * Limit: rounding works on the shortest decimal text of the double, not on
 * its exact binary value. The tie cases below are tied in that text.
 */
import { describe, expect, it } from 'vitest';
import { formatPlainNumber, roundDecimalString } from './plain';

describe('formatPlainNumber', () => {
  it('writes the examples of the requirements', () => {
    expect(formatPlainNumber(10052.89)).toBe('10,052.89');
    expect(formatPlainNumber(2.5)).toBe('2.50');
    expect(formatPlainNumber(0.1234567)).toBe('0.123457');
    expect(formatPlainNumber(1.2300004)).toBe('1.23');
    expect(formatPlainNumber(-5000000)).toBe('-5,000,000.00');
  });

  it('writes a negative number that rounds to zero as 0.00 with no sign', () => {
    expect(formatPlainNumber(-0.0000004)).toBe('0.00');
  });

  it('writes 0 and -0 as 0.00', () => {
    expect(formatPlainNumber(0)).toBe('0.00');
    expect(formatPlainNumber(-0)).toBe('0.00');
  });

  it('expands small exponent forms', () => {
    expect(formatPlainNumber(1e-7)).toBe('0.00');
    expect(formatPlainNumber(5e-7)).toBe('0.000001');
    expect(formatPlainNumber(1.5e-6)).toBe('0.000002');
  });

  it('expands large exponent forms', () => {
    expect(formatPlainNumber(1.5e21)).toBe('1,500,000,000,000,000,000,000.00');
    expect(formatPlainNumber(1e21)).toBe('1,000,000,000,000,000,000,000.00');
  });

  it('rounds a tie at the seventh decimal away from zero', () => {
    expect(formatPlainNumber(0.1234565)).toBe('0.123457');
    expect(formatPlainNumber(-0.1234565)).toBe('-0.123457');
    expect(formatPlainNumber(0.1234564)).toBe('0.123456');
  });

  it('carries into the integer part', () => {
    expect(formatPlainNumber(999999.9999995)).toBe('1,000,000.00');
    expect(formatPlainNumber(9.9999996)).toBe('10.00');
  });

  it('keeps up to six decimals and drops trailing zeros beyond the second', () => {
    expect(formatPlainNumber(1.5)).toBe('1.50');
    expect(formatPlainNumber(1.123)).toBe('1.123');
    expect(formatPlainNumber(1.1230001)).toBe('1.123');
    expect(formatPlainNumber(1.000001)).toBe('1.000001');
  });

  it('groups thousands', () => {
    expect(formatPlainNumber(999)).toBe('999.00');
    expect(formatPlainNumber(1000)).toBe('1,000.00');
    expect(formatPlainNumber(1234567.891)).toBe('1,234,567.891');
  });

  it('writes non-finite numbers as their text', () => {
    expect(formatPlainNumber(Number.NaN)).toBe('NaN');
    expect(formatPlainNumber(Number.POSITIVE_INFINITY)).toBe('Infinity');
    expect(formatPlainNumber(Number.NEGATIVE_INFINITY)).toBe('-Infinity');
  });
});

describe('roundDecimalString', () => {
  it('leaves text with no more decimals than asked unchanged', () => {
    expect(roundDecimalString('12.5', 6)).toBe('12.5');
    expect(roundDecimalString('12', 2)).toBe('12');
    expect(roundDecimalString('0.123456', 6)).toBe('0.123456');
  });

  it('cuts when the next digit is below 5', () => {
    expect(roundDecimalString('1.2344', 3)).toBe('1.234');
  });

  it('rounds up when the next digit is 5 or more', () => {
    expect(roundDecimalString('1.2345', 3)).toBe('1.235');
    expect(roundDecimalString('1.2346', 3)).toBe('1.235');
  });

  it('carries across a run of nines', () => {
    expect(roundDecimalString('0.99995', 4)).toBe('1.0000');
    expect(roundDecimalString('199.9996', 3)).toBe('200.000');
  });

  it('rounds to a whole number with zero decimals', () => {
    expect(roundDecimalString('2.5', 0)).toBe('3');
    expect(roundDecimalString('2.4999', 0)).toBe('2');
    expect(roundDecimalString('9.5', 0)).toBe('10');
  });

  it('accepts exponent forms', () => {
    expect(roundDecimalString('1e-7', 6)).toBe('0.000000');
    expect(roundDecimalString('5e-7', 6)).toBe('0.000001');
    expect(roundDecimalString('1.5e+3', 2)).toBe('1500');
  });
});
