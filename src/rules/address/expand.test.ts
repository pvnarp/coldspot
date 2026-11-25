import { describe, expect, it } from 'vitest';
import { expandList, expandRange } from './expand';

describe('expandRange', () => {
  it('expands a single cell', () => {
    expect(expandRange('sheet1', 'B2')).toEqual({ ok: true, cells: ['B2'] });
  });

  it('lists cells row by row, left to right', () => {
    expect(expandRange('sheet1', 'B2:C3')).toEqual({ ok: true, cells: ['B2', 'C2', 'B3', 'C3'] });
  });

  it('writes canonical addresses', () => {
    expect(expandRange('sheet1', '$B$2:c3')).toEqual({ ok: true, cells: ['B2', 'C2', 'B3', 'C3'] });
  });

  it('rejects reversed corners', () => {
    expect(expandRange('sheet1', 'C3:B2')).toEqual({ ok: false, reason: 'invalid_address' });
    expect(expandRange('sheet1', 'C2:B3')).toEqual({ ok: false, reason: 'invalid_address' });
    expect(expandRange('sheet1', 'B3:C2')).toEqual({ ok: false, reason: 'invalid_address' });
  });

  it('rejects three corners, empty parts and bad text', () => {
    expect(expandRange('sheet1', 'A1:B2:C3')).toEqual({ ok: false, reason: 'invalid_address' });
    expect(expandRange('sheet1', 'A1:')).toEqual({ ok: false, reason: 'invalid_address' });
    expect(expandRange('sheet1', '')).toEqual({ ok: false, reason: 'invalid_address' });
    expect(expandRange('sheet1', 'A01')).toEqual({ ok: false, reason: 'invalid_address' });
  });

  it('rejects a sheet prefix inside the range', () => {
    expect(expandRange('sheet1', 'Sheet1!B2:C3')).toEqual({ ok: false, reason: 'invalid_address' });
    expect(expandRange('sheet1', 'B2:Sheet1!C3')).toEqual({ ok: false, reason: 'invalid_address' });
  });

  it('accepts 1,000 cells and rejects 1,001 with the count', () => {
    const ok = expandRange('sheet1', 'A1:J100');
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.cells).toHaveLength(1000);
    expect(expandRange('sheet1', 'A1:A1001')).toEqual({
      ok: false,
      reason: 'too_many_cells',
      count: 1001,
    });
  });

  it('expands a single column of 1,000 cells in order', () => {
    const result = expandRange('sheet1', 'C1:C1000');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.cells[0]).toBe('C1');
      expect(result.cells[999]).toBe('C1000');
    }
  });

  it('reports the count of a huge range without listing it', () => {
    expect(expandRange('sheet1', 'A1:XFD1048576')).toEqual({
      ok: false,
      reason: 'too_many_cells',
      count: 16384 * 1048576,
    });
  });
});

describe('expandList', () => {
  it('keeps the given order and joins ranges and cells', () => {
    expect(expandList('sheet1', ['C1', 'A1:B1'])).toEqual({ ok: true, cells: ['C1', 'A1', 'B1'] });
  });

  it('names the first invalid item', () => {
    expect(expandList('sheet1', ['A1', 'B2:A1', 'zz'])).toEqual({
      ok: false,
      reason: 'invalid_address',
      item: 'B2:A1',
    });
  });

  it('applies the 1,000 cell limit to the whole list', () => {
    expect(expandList('sheet1', ['A1:A600', 'B1:B401'])).toEqual({
      ok: false,
      reason: 'too_many_cells',
      count: 1001,
    });
  });
});
