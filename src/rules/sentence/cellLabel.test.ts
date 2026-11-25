import { describe, expect, it } from 'vitest';
import { cellLabel, joinLabels, parseCellLabel } from './cellLabel';

describe('cellLabel', () => {
  it('writes a plain sheet name without quotes', () => {
    expect(cellLabel({ sheet: 'Sheet1', address: 'E12' })).toBe('Sheet1!E12');
  });

  it('quotes a name with a space', () => {
    expect(cellLabel({ sheet: 'My Sheet', address: 'E12' })).toBe("'My Sheet'!E12");
  });

  it('doubles each apostrophe', () => {
    expect(cellLabel({ sheet: "Bob's 'Q1'", address: 'A1' })).toBe("'Bob''s ''Q1'''!A1");
  });

  it('leaves non-ASCII letters and underscores unquoted', () => {
    expect(cellLabel({ sheet: 'Ümsatz_日本', address: 'B2' })).toBe('Ümsatz_日本!B2');
  });

  it('quotes a hyphenated name', () => {
    expect(cellLabel({ sheet: 'Q1-2026', address: 'B2' })).toBe("'Q1-2026'!B2");
  });
});

describe('parseCellLabel', () => {
  it('reads back each form', () => {
    for (const cell of [
      { sheet: 'Sheet1', address: 'E12' },
      { sheet: 'My Sheet', address: 'E12' },
      { sheet: "Bob's 'Q1'", address: 'A1' },
      { sheet: "'", address: 'A1' },
      { sheet: 'a!b', address: 'XFD1048576' },
    ]) {
      expect(parseCellLabel(cellLabel(cell))).toEqual(cell);
    }
  });

  it('refuses text that is not a label', () => {
    expect(parseCellLabel('E12')).toBeUndefined();
    expect(parseCellLabel('Sheet1!e12')).toBeUndefined();
    expect(parseCellLabel('Sheet1!$E$12')).toBeUndefined();
    expect(parseCellLabel("'My Sheet!E12")).toBeUndefined();
    expect(parseCellLabel("'Sheet1'!E12")).toBeUndefined();
    expect(parseCellLabel('My Sheet!E12')).toBeUndefined();
    expect(parseCellLabel('Sheet1!E12:E13')).toBeUndefined();
  });
});

describe('joinLabels', () => {
  it('joins 0, 1, 2, 3 and 6 labels', () => {
    expect(joinLabels([])).toBe('');
    expect(joinLabels(['A'])).toBe('A');
    expect(joinLabels(['A', 'B'])).toBe('A and B');
    expect(joinLabels(['A', 'B', 'C'])).toBe('A, B and C');
    expect(joinLabels(['A', 'B', 'C', 'D', 'E', 'F'])).toBe('A, B, C, D, E and F');
  });

  it('keeps the given order', () => {
    expect(joinLabels(['Z!A1', 'B!A1', 'M!A1'])).toBe('Z!A1, B!A1 and M!A1');
  });
});
