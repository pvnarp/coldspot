import { describe, expect, it } from 'vitest';
import type { LookupArg } from './classify';
import type { SortValue } from './order';
import { selectLookupVector } from './vector';

const n = (v: number): SortValue => ({ t: 'number', v });
const expr: LookupArg = { type: 'number', value: 1 };

const row = [[n(1), n(2), n(3)]];
const column = [[n(1)], [n(2)], [n(3)]];
const square = [
  [n(1), n(2)],
  [n(3), n(4)],
];
const wide = [
  [n(1), n(2), n(3)],
  [n(4), n(5), n(6)],
];
const tall = [
  [n(1), n(2)],
  [n(3), n(4)],
  [n(5), n(6)],
];

describe('selectLookupVector (11.17)', () => {
  it('VLOOKUP reads the first column', () => {
    expect(selectLookupVector('VLOOKUP', [expr, expr, expr], wide)).toEqual([n(1), n(4)]);
    expect(selectLookupVector('VLOOKUP', [expr, expr, expr], row)).toEqual([n(1)]);
    expect(selectLookupVector('VLOOKUP', [expr, expr, expr], column)).toEqual([n(1), n(2), n(3)]);
    expect(selectLookupVector('VLOOKUP', [expr, expr, expr], square)).toEqual([n(1), n(3)]);
  });

  it('HLOOKUP reads the first row', () => {
    expect(selectLookupVector('HLOOKUP', [expr, expr, expr], tall)).toEqual([n(1), n(2)]);
    expect(selectLookupVector('HLOOKUP', [expr, expr, expr], row)).toEqual([n(1), n(2), n(3)]);
    expect(selectLookupVector('HLOOKUP', [expr, expr, expr], column)).toEqual([n(1)]);
    expect(selectLookupVector('HLOOKUP', [expr, expr, expr], square)).toEqual([n(1), n(2)]);
  });

  it('the 3-argument LOOKUP reads the lookup vector whole', () => {
    expect(selectLookupVector('LOOKUP', [expr, expr, expr], row)).toEqual([n(1), n(2), n(3)]);
    expect(selectLookupVector('LOOKUP', [expr, expr, expr], column)).toEqual([n(1), n(2), n(3)]);
  });

  it('the 2-argument LOOKUP reads the first row of a wide array, else the first column', () => {
    expect(selectLookupVector('LOOKUP', [expr, expr], wide)).toEqual([n(1), n(2), n(3)]);
    expect(selectLookupVector('LOOKUP', [expr, expr], tall)).toEqual([n(1), n(3), n(5)]);
    expect(selectLookupVector('LOOKUP', [expr, expr], square)).toEqual([n(1), n(3)]);
    expect(selectLookupVector('LOOKUP', [expr, expr], row)).toEqual([n(1), n(2), n(3)]);
    expect(selectLookupVector('LOOKUP', [expr, expr], column)).toEqual([n(1), n(2), n(3)]);
  });

  it('MATCH and XLOOKUP read the array, the first column when it has rows and columns', () => {
    for (const name of ['MATCH', 'XLOOKUP']) {
      expect(selectLookupVector(name, [expr, expr], row)).toEqual([n(1), n(2), n(3)]);
      expect(selectLookupVector(name, [expr, expr], column)).toEqual([n(1), n(2), n(3)]);
      expect(selectLookupVector(name, [expr, expr], square)).toEqual([n(1), n(3)]);
      expect(selectLookupVector(name, [expr, expr], wide)).toEqual([n(1), n(4)]);
    }
  });

  it('regression found by Property 22: MATCH and XLOOKUP over a one-row array read the whole row', () => {
    const text: SortValue = { t: 'text', v: '' };
    for (const name of ['MATCH', 'XLOOKUP']) {
      expect(selectLookupVector(name, [expr, expr], [[n(0), text]])).toEqual([n(0), text]);
      expect(selectLookupVector(name, [expr, expr], [[n(5), n(6), n(7), n(8), n(9)]])).toEqual([
        n(5),
        n(6),
        n(7),
        n(8),
        n(9),
      ]);
      expect(selectLookupVector(name, [expr, expr], [[n(4)]])).toEqual([n(4)]);
    }
  });

  it('ignores letter case in the name and gives an empty list for other names', () => {
    expect(selectLookupVector('vlookup', [expr], column)).toEqual([n(1), n(2), n(3)]);
    expect(selectLookupVector('SUM', [expr], column)).toEqual([]);
  });

  it('an explicit omitted third slot is the 2-argument LOOKUP, as an absent slot is', () => {
    const matrix = [
      [n(20), n(10), n(30)],
      [n(40), n(50), n(60)],
    ];
    const key = { type: 'number', value: 25 } as const;
    const firstRow = [n(20), n(10), n(30)];
    expect(selectLookupVector('LOOKUP', [key, expr], matrix)).toEqual(firstRow);
    expect(selectLookupVector('LOOKUP', [key, expr, 'omitted'], matrix)).toEqual(firstRow);
  });

  it('a written empty third slot is a present third argument: the vector form', () => {
    // The design records a written empty argument as a present slot of type empty (Decision 3).
    // LOOKUP(25,A1:C2,) therefore takes the vector form: a two-row vector reads as its first column.
    const matrix = [
      [n(20), n(10), n(30)],
      [n(40), n(50), n(60)],
    ];
    const key = { type: 'number', value: 25 } as const;
    expect(selectLookupVector('LOOKUP', [key, expr, { type: 'empty' }], matrix)).toEqual([n(20), n(40)]);
  });

  it('an empty matrix gives an empty vector', () => {
    expect(selectLookupVector('VLOOKUP', [expr], [])).toEqual([]);
    expect(selectLookupVector('HLOOKUP', [expr], [])).toEqual([]);
    expect(selectLookupVector('LOOKUP', [expr, expr], [])).toEqual([]);
  });
});
