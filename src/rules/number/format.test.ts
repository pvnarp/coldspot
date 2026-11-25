/**
 * Unit tests for number formats, the format source and value display
 * (Requirement 2, criteria 12, 14 and 18).
 *
 * Limit: rounding works on the shortest decimal text of the double, not on
 * its exact binary value.
 */
import { describe, expect, it } from 'vitest';
import { isPlainData } from '../../model/isPlainData';
import { displayNumber, displayValue, parseNumberFormat } from './format';
import { formatPlainNumber } from './plain';
import { noNumberFormats } from './source';

describe('parseNumberFormat', () => {
  it('reads each grammar part', () => {
    expect(parseNumberFormat('0')).toEqual({
      prefix: '',
      suffix: '',
      grouped: false,
      decimals: 0,
      percent: false,
    });
    expect(parseNumberFormat('#,##0.000000')).toEqual({
      prefix: '',
      suffix: '',
      grouped: true,
      decimals: 6,
      percent: false,
    });
    expect(parseNumberFormat('$#,##0.00')).toEqual({
      prefix: '$',
      suffix: '',
      grouped: true,
      decimals: 2,
      percent: false,
    });
    expect(parseNumberFormat('0.0%')).toEqual({
      prefix: '',
      suffix: '%',
      grouped: false,
      decimals: 1,
      percent: true,
    });
    expect(parseNumberFormat('"EUR "0.00" net"')).toEqual({
      prefix: 'EUR ',
      suffix: ' net',
      grouped: false,
      decimals: 2,
      percent: false,
    });
  });

  it('treats General in any letter case, an empty code and a missing code as no format', () => {
    for (const code of ['General', 'general', 'GENERAL', 'gEnErAl', '', undefined]) {
      expect(parseNumberFormat(code)).toBeUndefined();
    }
  });

  it('rejects unsupported codes', () => {
    const rejected = [
      '0.00;[Red]0.00',
      '0.00;0.00',
      '[Red]0.00',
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
      '"a;b"0.00',
      '"a"b"0.00',
      '0.00 ',
    ];
    for (const code of rejected) {
      expect(parseNumberFormat(code), code).toBeUndefined();
    }
  });
});

describe('displayNumber', () => {
  it('applies each supported format', () => {
    expect(displayNumber(1234.5, '0.00')).toBe('1234.50');
    expect(displayNumber(1234567.5, '#,##0')).toBe('1,234,568');
    expect(displayNumber(1234.5, '$#,##0.00')).toBe('$1,234.50');
    expect(displayNumber(0.1234, '0.0%')).toBe('12.3%');
    expect(displayNumber(0.5, '0.0%')).toBe('50.0%');
    expect(displayNumber(2.5, '"EUR "0.00')).toBe('EUR 2.50');
    expect(displayNumber(7, '0.000000')).toBe('7.000000');
  });

  it('keeps the stated number of decimals and does not trim zeros', () => {
    expect(displayNumber(2.5, '0.0000')).toBe('2.5000');
    expect(displayNumber(2, '0.00')).toBe('2.00');
  });

  it('rounds half away from zero', () => {
    expect(displayNumber(0.5, '0')).toBe('1');
    expect(displayNumber(-0.5, '0')).toBe('-1');
    expect(displayNumber(-0.005, '0.00')).toBe('-0.01');
    expect(displayNumber(999.995, '0.00')).toBe('1000.00');
  });

  it('puts the hyphen-minus before the prefix', () => {
    expect(displayNumber(-5, '$#,##0.00')).toBe('-$5.00');
    expect(displayNumber(-5, '"EUR "0.00')).toBe('-EUR 5.00');
    expect(displayNumber(-0.25, '0.0%')).toBe('-25.0%');
  });

  it('writes a value that rounds to zero with no sign', () => {
    expect(displayNumber(-0.004, '0.00')).toBe('0.00');
    expect(displayNumber(-0.4, '0')).toBe('0');
    expect(displayNumber(-0.0000001, '0.0%')).toBe('0.0%');
    expect(displayNumber(-0, '$#,##0.00')).toBe('$0.00');
  });

  it('moves the point for a percent by string work, also for exponent forms', () => {
    expect(displayNumber(1e-7, '0.0%')).toBe('0.0%');
    expect(displayNumber(1e-7, '0.000000%')).toBe('0.000010%');
    expect(displayNumber(1.5e21, '0%')).toBe('150000000000000000000000%');
    expect(displayNumber(12, '0%')).toBe('1200%');
    expect(displayNumber(1.005, '0.0%')).toBe('100.5%');
  });

  it('groups large numbers', () => {
    expect(displayNumber(1.5e21, '#,##0')).toBe('1,500,000,000,000,000,000,000');
  });

  it('falls back to a Plain_Number for a missing, General or unsupported code', () => {
    const codes = [undefined, '', 'General', 'general', '0.00;[Red]0.00', '@', '0.00E+00', 'm/d/yyyy', '0.0000000'];
    for (const code of codes) {
      for (const n of [1234.5, -5000000, 0.1234567, 0]) {
        expect(displayNumber(n, code)).toBe(formatPlainNumber(n));
      }
    }
    expect(displayNumber(10052.89, undefined)).toBe('10,052.89');
  });

  it('falls back to the Plain_Number text for a number that is not finite', () => {
    expect(displayNumber(Number.POSITIVE_INFINITY, '0.00')).toBe('Infinity');
    expect(displayNumber(Number.NaN, '0.00')).toBe('NaN');
  });
});

describe('displayValue', () => {
  it('applies the format to numbers only', () => {
    expect(displayValue({ kind: 'number', value: 1234.5 }, '$#,##0.00')).toBe('$1,234.50');
    expect(displayValue({ kind: 'text', value: '0.5' }, '0.0%')).toBe('0.5');
    expect(displayValue({ kind: 'boolean', value: true }, '0.00')).toBe('TRUE');
    expect(displayValue({ kind: 'boolean', value: false }, '0.00')).toBe('FALSE');
    expect(displayValue({ kind: 'empty' }, '0.00')).toBe('empty');
    expect(displayValue({ kind: 'error', code: '#DIV/0!' }, '0.00')).toBe('#DIV/0!');
  });

  it('writes text as it is', () => {
    expect(displayValue({ kind: 'text', value: '' }, undefined)).toBe('');
    expect(displayValue({ kind: 'text', value: 'a, b' }, undefined)).toBe('a, b');
  });

  it('writes a number with no format as a Plain_Number', () => {
    expect(displayValue({ kind: 'number', value: 2.5 }, undefined)).toBe('2.50');
  });
});

describe('noNumberFormats', () => {
  it('gives no format for any cell', () => {
    expect(noNumberFormats.formatOf('Sheet1', 'A1')).toBeUndefined();
    expect(noNumberFormats.formatOf('My Sheet', 'ZZ999')).toBeUndefined();
    expect(noNumberFormats.formatOf('', '')).toBeUndefined();
  });

  it('is plain data in its output', () => {
    expect(isPlainData(displayNumber(1, '0.00'))).toBe(true);
  });
});
