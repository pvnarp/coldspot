import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  NEAR_MISS_ADDRESSES,
  NON_STRING_ADDRESS_VALUES,
  arbAddress,
  arbInvalidAddress,
  arbValidAddress,
} from '../testing/arbAddress';
import { MAX_COLUMN, MAX_ROW, formatCellAddress, formatColumn, parseCellAddress } from './address';

describe('parseCellAddress accepts', () => {
  const cases: Array<[string, number, number, string]> = [
    ['A1', 1, 1, 'A1'],
    ['a1', 1, 1, 'A1'],
    ['$a$1', 1, 1, 'A1'],
    ['$A1', 1, 1, 'A1'],
    ['A$1', 1, 1, 'A1'],
    ['XFD1048576', 16384, 1048576, 'XFD1048576'],
    ['xfd1048576', 16384, 1048576, 'XFD1048576'],
    ['RC1', 18 * 26 + 3, 1, 'RC1'],
    ['Z9', 26, 9, 'Z9'],
    ['AA10', 27, 10, 'AA10'],
  ];
  for (const [text, column, row, canonical] of cases) {
    it(text, () => {
      expect(parseCellAddress(text)).toEqual({ ok: true, column, row, canonical });
    });
  }
});

describe('parseCellAddress rejects', () => {
  const texts = [
    'A01',
    'A001',
    'A0',
    'A00',
    'A1048577',
    'XFE1',
    'AAAA1',
    'A1:B2',
    'R1C1',
    'R[1]C[1]',
    '1:1',
    'A:A',
    'Sheet1!A1',
    'A 1',
    ' A1',
    'A1 ',
    '',
    'A1$',
    '$$A1',
  ];
  for (const text of texts) {
    it(JSON.stringify(text), () => {
      expect(parseCellAddress(text)).toEqual({ ok: false });
    });
  }

  it('every near miss in the generator list', () => {
    for (const text of NEAR_MISS_ADDRESSES) {
      expect(parseCellAddress(text)).toEqual({ ok: false });
    }
  });

  it('a value that is not a string, without throwing', () => {
    for (const value of NON_STRING_ADDRESS_VALUES) {
      expect(parseCellAddress(value)).toEqual({ ok: false });
    }
  });
});

describe('canonical form', () => {
  it('joins a1, $A$1, $a1 and A$1 into A1', () => {
    for (const text of ['a1', '$A$1', '$a1', 'A$1', 'A1']) {
      const result = parseCellAddress(text);
      expect(result.ok && result.canonical).toBe('A1');
    }
  });
});

describe('limits and formatters', () => {
  it('exports the limits', () => {
    expect(MAX_COLUMN).toBe(16384);
    expect(MAX_ROW).toBe(1048576);
  });

  it('formats column letters at the edges', () => {
    expect(formatColumn(1)).toBe('A');
    expect(formatColumn(26)).toBe('Z');
    expect(formatColumn(27)).toBe('AA');
    expect(formatColumn(702)).toBe('ZZ');
    expect(formatColumn(703)).toBe('AAA');
    expect(formatColumn(MAX_COLUMN)).toBe('XFD');
  });

  it('gives empty text outside the limits or for a non-integer', () => {
    expect(formatColumn(0)).toBe('');
    expect(formatColumn(MAX_COLUMN + 1)).toBe('');
    expect(formatColumn(1.5)).toBe('');
    expect(formatCellAddress(1, 0)).toBe('');
    expect(formatCellAddress(1, MAX_ROW + 1)).toBe('');
    expect(formatCellAddress(0, 1)).toBe('');
    expect(formatCellAddress(2, 3)).toBe('B3');
  });
});

describe('address properties', () => {
  // Task 5.3 names no numbered design property, so these carry no property number.
  it('Feature: workbook-import-formula-runner, address round trip: text to (column, row, canonical) and back', () => {
    fc.assert(
      fc.property(arbValidAddress, (valid) => {
        const parsed = parseCellAddress(valid.text);
        expect(parsed).toEqual({ ok: true, column: valid.column, row: valid.row, canonical: valid.canonical });
        expect(formatCellAddress(valid.column, valid.row)).toBe(valid.canonical);
        expect(parseCellAddress(valid.canonical)).toEqual(parsed);
      }),
      { numRuns: 300 },
    );
  });

  it('Feature: workbook-import-formula-runner, address grammar: invalid text is rejected and nothing throws', () => {
    fc.assert(
      fc.property(arbInvalidAddress, (value) => {
        expect(parseCellAddress(value)).toEqual({ ok: false });
      }),
      { numRuns: 300 },
    );
  });

  it('Feature: workbook-import-formula-runner, address grammar: the combined generator agrees with the parser', () => {
    fc.assert(
      fc.property(arbAddress, ({ value, valid }) => {
        const parsed = parseCellAddress(value);
        if (valid === null) {
          expect(parsed.ok).toBe(false);
        } else {
          expect(parsed).toEqual({ ok: true, column: valid.column, row: valid.row, canonical: valid.canonical });
        }
      }),
      { numRuns: 300 },
    );
  });

  it('Feature: workbook-import-formula-runner, address grammar: any string never throws and ok results are in range', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 16 }), (text) => {
        const parsed = parseCellAddress(text);
        if (parsed.ok) {
          expect(parsed.column).toBeGreaterThanOrEqual(1);
          expect(parsed.column).toBeLessThanOrEqual(MAX_COLUMN);
          expect(parsed.row).toBeGreaterThanOrEqual(1);
          expect(parsed.row).toBeLessThanOrEqual(MAX_ROW);
          expect(parsed.canonical).toBe(formatCellAddress(parsed.column, parsed.row));
        }
      }),
      { numRuns: 300 },
    );
  });
});
