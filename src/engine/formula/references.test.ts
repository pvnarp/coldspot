import { describe, expect, it } from 'vitest';
import { MAX_COLUMN, MAX_ROW } from '../../model/address';
import { boxesReadBy } from './references';

describe('boxesReadBy', () => {
  it('reads cells and ranges on the formula sheet', () => {
    expect(boxesReadBy('MATCH(2,A1:$A$3,H1)', 'S')).toEqual([
      { sheet: 'S', column1: 1, row1: 1, column2: 1, row2: 3 },
      { sheet: 'S', column1: 8, row1: 1, column2: 8, row2: 1 },
    ]);
  });

  it('reads a sheet written before the range, quoted or not', () => {
    expect(boxesReadBy("Data!B2:C3+'My Data'!D4", 'S')).toEqual([
      { sheet: 'Data', column1: 2, row1: 2, column2: 3, row2: 3 },
      { sheet: 'My Data', column1: 4, row1: 4, column2: 4, row2: 4 },
    ]);
  });

  it('reads whole columns and whole rows only with the range operator', () => {
    expect(boxesReadBy('SUM(B:C)+SUM(2:3)+2+A', 'S')).toEqual([
      { sheet: 'S', column1: 2, row1: 1, column2: 3, row2: MAX_ROW },
      { sheet: 'S', column1: 1, row1: 2, column2: MAX_COLUMN, row2: 3 },
    ]);
  });

  it('reads a 3D reference on every sheet and a reference to another file on none', () => {
    expect(boxesReadBy('SUM(Jan:Dec!A1)+[1]Other!B2', 'S')).toEqual([
      { sheet: null, column1: 1, row1: 1, column2: 1, row2: 1 },
    ]);
  });

  it('skips a call whose name looks like a cell, and strings', () => {
    expect(boxesReadBy('LOG10(A2)&"B3"', 'S')).toEqual([{ sheet: 'S', column1: 1, row1: 2, column2: 1, row2: 2 }]);
  });

  it('uses the fallback sheet for a reference with no sheet', () => {
    expect(boxesReadBy('$H$1', null)).toEqual([{ sheet: null, column1: 8, row1: 1, column2: 8, row2: 1 }]);
  });
});

describe('boxesReadBy, PR #30 review round 3, blocking 2', () => {
  it('reads a row written with leading zeros, as the engine does', () => {
    expect(boxesReadBy('H01+$B$007', 'S')).toEqual([
      { sheet: 'S', column1: 8, row1: 1, column2: 8, row2: 1 },
      { sheet: 'S', column1: 2, row1: 7, column2: 2, row2: 7 },
    ]);
  });

  it('reads no cell past the last row or column', () => {
    expect(boxesReadBy('XFE1+A1048577', 'S')).toEqual([]);
  });
});
