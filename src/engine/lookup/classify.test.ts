import { describe, expect, it } from 'vitest';
import { classifyLookup, hasEmptyTextMatchType, type LookupArg } from './classify';

const num = (value: number): LookupArg => ({ type: 'number', value });
const bool = (value: boolean): LookupArg => ({ type: 'boolean', value });
const text = (value: string): LookupArg => ({ type: 'text', value });
const err: LookupArg = { type: 'error' };
const empty: LookupArg = { type: 'empty' };
const O: LookupArg = 'omitted';
const key = num(25);
const rng = num(0);

const ASC = { approximate: true, requiredOrder: 'ascending' };
const DESC = { approximate: true, requiredOrder: 'descending' };
const EXACT = { approximate: false, requiredOrder: 'none' };
const NOSORT = { approximate: true, requiredOrder: 'none' };

describe('classifyLookup VLOOKUP and HLOOKUP', () => {
  for (const fn of ['VLOOKUP', 'HLOOKUP', 'vlookup']) {
    it(`${fn}: 4th argument rows`, () => {
      expect(classifyLookup(fn, [key, rng, num(2)])).toEqual(ASC);
      expect(classifyLookup(fn, [key, rng, num(2), O])).toEqual(ASC);
      expect(classifyLookup(fn, [key, rng, num(2), empty])).toEqual(EXACT);
      expect(classifyLookup(fn, [key, rng, num(2), bool(false)])).toEqual(EXACT);
      expect(classifyLookup(fn, [key, rng, num(2), num(0)])).toEqual(EXACT);
      expect(classifyLookup(fn, [key, rng, num(2), bool(true)])).toEqual(ASC);
      expect(classifyLookup(fn, [key, rng, num(2), num(5)])).toEqual(ASC);
      expect(classifyLookup(fn, [key, rng, num(2), num(-1)])).toEqual(ASC);
      expect(classifyLookup(fn, [key, rng, num(2), text('')])).toEqual(ASC);
      expect(classifyLookup(fn, [key, rng, num(2), text('x')])).toEqual(ASC);
      expect(classifyLookup(fn, [key, rng, num(2), err])).toEqual(ASC);
    });
  }
});

describe('classifyLookup MATCH', () => {
  it('3rd argument rows', () => {
    expect(classifyLookup('MATCH', [key, rng])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, O])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, num(1)])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, bool(true)])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, text('')])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, text('a')])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, err])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, num(-1)])).toEqual(DESC);
    expect(classifyLookup('MATCH', [key, rng, num(0)])).toEqual(EXACT);
    expect(classifyLookup('MATCH', [key, rng, bool(false)])).toEqual(EXACT);
    expect(classifyLookup('MATCH', [key, rng, empty])).toEqual(EXACT);
  });

  // Requirement 11.3: a number below 0 is approximate, whatever its size.
  it('11.3: a tiny negative match_type is descending, a tiny positive one is ascending', () => {
    expect(classifyLookup('MATCH', [key, rng, num(-1e-12)])).toEqual(DESC);
    expect(classifyLookup('MATCH', [key, rng, num(1e-12)])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, num(-Number.MIN_VALUE)])).toEqual(DESC);
    expect(classifyLookup('MATCH', [key, rng, num(Number.MIN_VALUE)])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, num(-0)])).toEqual(EXACT);
  });
});

describe('classifyLookup LOOKUP', () => {
  it('is always approximate and ascending', () => {
    expect(classifyLookup('LOOKUP', [])).toEqual(ASC);
    expect(classifyLookup('LOOKUP', [key, rng, rng])).toEqual(ASC);
    expect(classifyLookup('lookup', [key, rng])).toEqual(ASC);
  });
});

describe('classifyLookup XLOOKUP', () => {
  const x = (matchMode: LookupArg, searchMode: LookupArg): LookupArg[] => [key, rng, rng, text('nf'), matchMode, searchMode];
  it('mode rows', () => {
    expect(classifyLookup('XLOOKUP', [key, rng, rng])).toEqual(EXACT);
    expect(classifyLookup('XLOOKUP', x(num(0), O))).toEqual(EXACT);
    expect(classifyLookup('XLOOKUP', x(num(2), O))).toEqual(EXACT);
    expect(classifyLookup('XLOOKUP', x(num(-1), O))).toEqual(NOSORT);
    expect(classifyLookup('XLOOKUP', x(num(1), num(1)))).toEqual(NOSORT);
    expect(classifyLookup('XLOOKUP', x(num(1), num(-1)))).toEqual(NOSORT);
    expect(classifyLookup('XLOOKUP', x(num(-1), O))).toEqual(NOSORT);
    expect(classifyLookup('XLOOKUP', x(O, num(2)))).toEqual(ASC);
    expect(classifyLookup('XLOOKUP', x(num(0), num(2)))).toEqual(ASC);
    expect(classifyLookup('XLOOKUP', x(O, num(-2)))).toEqual(DESC);
    expect(classifyLookup('XLOOKUP', x(num(1), num(-2)))).toEqual(DESC);
  });
  it('empty search_mode gives no sort requirement (Decision 4, item 3)', () => {
    expect(classifyLookup('XLOOKUP', x(O, empty))).toEqual(EXACT);
    expect(classifyLookup('XLOOKUP', x(empty, empty))).toEqual(EXACT);
    expect(classifyLookup('XLOOKUP', x(num(1), empty))).toEqual(NOSORT);
  });
  it('booleans, text and errors in the modes match nothing', () => {
    expect(classifyLookup('XLOOKUP', x(bool(true), bool(true)))).toEqual(EXACT);
    expect(classifyLookup('XLOOKUP', x(text('1'), text('2')))).toEqual(EXACT);
    expect(classifyLookup('XLOOKUP', x(err, err))).toEqual(EXACT);
  });
});

describe('classifyLookup recorded parity rows (Decision 3)', () => {
  it('MATCH(25,A1:A5) approximate, MATCH(25,A1:A5,) exact, MATCH(25,A1:A5,D1) empty ref exact', () => {
    expect(classifyLookup('MATCH', [key, rng])).toEqual(ASC);
    expect(classifyLookup('MATCH', [key, rng, empty])).toEqual(EXACT);
  });
  it('VLOOKUP(25,A1:B5,2) approximate, with trailing empty or empty ref exact', () => {
    expect(classifyLookup('VLOOKUP', [key, rng, num(2)])).toEqual(ASC);
    expect(classifyLookup('VLOOKUP', [key, rng, num(2), empty])).toEqual(EXACT);
  });
  it('XLOOKUP with match_mode -1 is approximate, with empty search_mode keeps no order', () => {
    expect(classifyLookup('XLOOKUP', [key, rng, rng, text('nf'), num(-1)])).toEqual(NOSORT);
    expect(classifyLookup('XLOOKUP', [key, rng, rng, text('nf'), num(-1), empty])).toEqual(NOSORT);
    expect(classifyLookup('XLOOKUP', [key, rng, rng, text('nf'), empty, empty])).toEqual(EXACT);
  });
});

describe('classifyLookup other functions', () => {
  it('is exact for a function that is not a lookup', () => {
    expect(classifyLookup('SUM', [num(1)])).toEqual(EXACT);
  });
});

describe('hasEmptyTextMatchType', () => {
  it('is true only for a MATCH third argument that is the text ""', () => {
    expect(hasEmptyTextMatchType('MATCH', [key, rng, text('')])).toBe(true);
    expect(hasEmptyTextMatchType('match', [key, rng, text('')])).toBe(true);
    expect(hasEmptyTextMatchType('MATCH', [key, rng])).toBe(false);
    expect(hasEmptyTextMatchType('MATCH', [key, rng, O])).toBe(false);
    expect(hasEmptyTextMatchType('MATCH', [key, rng, empty])).toBe(false);
    expect(hasEmptyTextMatchType('MATCH', [key, rng, num(0)])).toBe(false);
    expect(hasEmptyTextMatchType('MATCH', [key, rng, bool(false)])).toBe(false);
    expect(hasEmptyTextMatchType('MATCH', [key, rng, text('a')])).toBe(false);
    expect(hasEmptyTextMatchType('VLOOKUP', [key, rng, num(2), text('')])).toBe(false);
    // The function-name guard: a call that is not MATCH with "" in its third slot.
    expect(hasEmptyTextMatchType('VLOOKUP', [key, rng, text('')])).toBe(false);
    expect(hasEmptyTextMatchType('XLOOKUP', [key, rng, text('')])).toBe(false);
    expect(hasEmptyTextMatchType('SUM', [key, rng, text('')])).toBe(false);
  });
});

describe('classifyLookup results are independent', () => {
  it('changing one result does not change a later one', () => {
    const cases: Array<[string, LookupArg[]]> = [
      ['SUM', [num(1)]],
      ['VLOOKUP', [key, rng, num(2), empty]],
      ['MATCH', [key, rng]],
      ['LOOKUP', [key, rng]],
      ['VLOOKUP', [key, rng, num(2)]],
      ['XLOOKUP', [key, rng, rng]],
    ];
    for (const [name, args] of cases) {
      const before = classifyLookup(name, args);
      const copy = { ...before };
      const first = classifyLookup(name, args);
      first.approximate = !first.approximate;
      first.requiredOrder = first.requiredOrder === 'none' ? 'descending' : 'none';
      expect(classifyLookup(name, args)).toEqual(copy);
      expect(classifyLookup(name, args)).not.toBe(first);
    }
    // Two results of the same kind are two objects.
    expect(classifyLookup('LOOKUP', [])).not.toBe(classifyLookup('LOOKUP', []));
    expect(classifyLookup('SUM', [])).not.toBe(classifyLookup('SUM', []));
  });
});
