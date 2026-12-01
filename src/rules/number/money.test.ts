import { describe, expect, it } from 'vitest';
import { moneyNumber } from './money';
import { preciseText } from './precise';

// Task 1.3 (guided-check-ui, Requirement 11). Expected texts are written by hand from the
// requirement, not computed by the code under test.

describe('moneyNumber', () => {
  it.each([
    [6701.925706, '$6,701.93'],
    [10052.888559, '$10,052.89'],
    [3350.962853, '$3,350.96'],
    [10000000, '$10,000,000.00'],
    [5000000, '$5,000,000.00'],
    [-5000000, '-$5,000,000.00'],
  ])('writes %s as %s (Requirement 11, criterion 5)', (n, text) => {
    expect(moneyNumber(n)).toBe(text);
  });

  it('writes zero and small figures with two decimals', () => {
    expect(moneyNumber(0)).toBe('$0.00');
    expect(moneyNumber(-0)).toBe('$0.00');
    expect(moneyNumber(0.1)).toBe('$0.10');
    expect(moneyNumber(7)).toBe('$7.00');
    expect(moneyNumber(999.999)).toBe('$1,000.00');
  });

  it('rounds a tie at the third decimal away from zero, on the decimal text', () => {
    expect(moneyNumber(0.005)).toBe('$0.01');
    expect(moneyNumber(1.005)).toBe('$1.01');
    expect(moneyNumber(-0.005)).toBe('-$0.01');
    expect(moneyNumber(-1.005)).toBe('-$1.01');
    expect(moneyNumber(1.004)).toBe('$1.00');
  });

  it('writes no minus sign for a negative that rounds to zero', () => {
    expect(moneyNumber(-0.004)).toBe('$0.00');
    expect(moneyNumber(-1e-9)).toBe('$0.00');
  });

  it('expands exponent forms without float arithmetic', () => {
    expect(moneyNumber(1e21)).toBe('$1,000,000,000,000,000,000,000.00');
    expect(moneyNumber(1.5e-7)).toBe('$0.00');
    expect(moneyNumber(-1.5e21)).toBe('-$1,500,000,000,000,000,000,000.00');
  });

  it('writes a non-finite number as String(n)', () => {
    expect(moneyNumber(Number.NaN)).toBe('NaN');
    expect(moneyNumber(Number.POSITIVE_INFINITY)).toBe('Infinity');
    expect(moneyNumber(Number.NEGATIVE_INFINITY)).toBe('-Infinity');
  });
});

describe('preciseText', () => {
  it('reads a step of 0.001 as 0.001 and never 0.00', () => {
    expect(preciseText(0.001)).toBe('0.001');
  });

  it('writes the shortest decimal text with no rounding', () => {
    expect(preciseText(0.00067019)).toBe('0.00067019');
    expect(preciseText(6701.925706)).toBe('6,701.925706');
    expect(preciseText(1.005)).toBe('1.005');
    expect(preciseText(2.5)).toBe('2.5');
  });

  it('writes whole numbers with no decimals, grouped', () => {
    expect(preciseText(10000000)).toBe('10,000,000');
    expect(preciseText(0)).toBe('0');
    expect(preciseText(-0)).toBe('0');
    expect(preciseText(1000)).toBe('1,000');
  });

  it('expands exponent forms', () => {
    expect(preciseText(1e-7)).toBe('0.0000001');
    expect(preciseText(1.5e21)).toBe('1,500,000,000,000,000,000,000');
  });

  it('puts the dollar sign after the sign when money is true', () => {
    expect(preciseText(0.001, true)).toBe('$0.001');
    expect(preciseText(-5000000, true)).toBe('-$5,000,000');
    expect(preciseText(6701.925706, true)).toBe('$6,701.925706');
  });

  it('writes no dollar sign when money is false or absent', () => {
    expect(preciseText(-5000000)).toBe('-5,000,000');
    expect(preciseText(-5000000, false)).toBe('-5,000,000');
  });

  it('writes a non-finite number as String(n)', () => {
    expect(preciseText(Number.NaN)).toBe('NaN');
    expect(preciseText(Number.NEGATIVE_INFINITY, true)).toBe('-Infinity');
  });
});
