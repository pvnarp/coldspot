import { describe, expect, it } from 'vitest';
import type { SortValue } from '../lookup/order';
import { selectLookupVector } from '../lookup/vector';
import { declaredShape } from './declaredShape';

const n = (v: number): SortValue => ({ t: 'number', v });

describe('declaredShape', () => {
  it('reads the written size of a plain reference', () => {
    expect(declaredShape('A1:C3')).toEqual({ rows: 3, columns: 3 });
    expect(declaredShape('$A$1:$C$1')).toEqual({ rows: 1, columns: 3 });
    expect(declaredShape('B7')).toEqual({ rows: 1, columns: 1 });
    expect(declaredShape('Data!A:C')).toEqual({ rows: 1048576, columns: 3 });
    expect(declaredShape("'My ''Sheet'!B:B")).toEqual({ rows: 1048576, columns: 1 });
    expect(declaredShape('2:5')).toEqual({ rows: 4, columns: 16384 });
  });

  it('gives nothing for anything that is not one plain reference', () => {
    expect(declaredShape('INDEX(A:A,1)')).toBeUndefined();
    expect(declaredShape('Rates')).toBeUndefined();
    expect(declaredShape('A1:B2:C3')).toBeUndefined();
    expect(declaredShape('A:XFE')).toBeUndefined();
    expect(declaredShape('A1:C3*1')).toBeUndefined();
  });
});

describe('PR #29 review round 1, blocking 3: selectLookupVector with the declared size', () => {
  // The engine clips a whole-column reference to two used rows by three columns.
  const clipped: SortValue[][] = [
    [n(2), n(3), n(4)],
    [n(1), { t: 'empty' }, { t: 'empty' }],
  ];
  const tall = { rows: 1048576, columns: 3 };

  it('reads the first column of a declared array that is taller than wide, whatever the matrix size', () => {
    expect(selectLookupVector('LOOKUP', [], clipped, tall)).toEqual([n(2), n(1)]);
    expect(selectLookupVector('LOOKUP', [], clipped)).toEqual([n(2), n(3), n(4)]);
  });

  it('a declared one-row array is read as a row, and one with more rows as a column', () => {
    expect(selectLookupVector('MATCH', [], [[n(1), n(2)]], { rows: 1, columns: 2 })).toEqual([n(1), n(2)]);
    expect(selectLookupVector('MATCH', [], [[n(1), n(2)]], tall)).toEqual([n(1)]);
  });
});
