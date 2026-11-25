import { describe, expect, it } from 'vitest';
import { findExternalLinkIndexes } from './externalRefs';
import { isColumnLetters, isColumnRangeEnd, isPlainSheet, readQualifier, type SheetQualifier } from './qualifier';
import { tokenizeFormula } from './tokenize';

function read(text: string, pos = 0): SheetQualifier | null {
  return readQualifier(tokenizeFormula(text), pos);
}

// Text of the item token the qualifier points at.
function itemOf(text: string, pos = 0): string | undefined {
  const tokens = tokenizeFormula(text);
  const q = readQualifier(tokens, pos);
  return q === null ? undefined : tokens[q.itemStart]?.text;
}

describe('readQualifier (PR #22 review round 2)', () => {
  it('reads no qualifier where there is none', () => {
    expect(read('A1')).toBeNull();
    expect(read('A1:B2')).toBeNull();
    expect(read('Rate')).toBeNull();
    expect(read('Cap:IF(E1,B20,B30)')).toBeNull();
    expect(read('FirstRow:Limits!LastRow')).toBeNull();
    expect(read('Sales[2025]')).toBeNull();
    expect(read('')).toBeNull();
    expect(read('Sheet1 !A1')).toBeNull();
  });

  it('reads one unquoted or quoted sheet', () => {
    expect(read('Sheet1!A1')).toEqual({ link: false, sheets: ['Sheet1'], itemStart: 2 });
    expect(read("'My ''Sheet'!A1")).toEqual({ link: false, sheets: ["My 'Sheet"], itemStart: 2 });
    expect(itemOf('Sheet1!Rate')).toBe('Rate');
  });

  it('reads an unquoted sheet that the tokenizer splits into several tokens', () => {
    expect(read('2025Q1!B4')).toMatchObject({ link: false, sheets: ['2025Q1'] });
    expect(read('2025.01.Plan!B4')).toMatchObject({ link: false, sheets: ['2025.01.Plan'] });
    expect(read('1Q!A1')).toMatchObject({ sheets: ['1Q'] });
    expect(itemOf('2025.01.Plan!B4')).toBe('B4');
    expect(read('Q1_2025.v2!A1')).toMatchObject({ sheets: ['Q1_2025.v2'] });
  });

  it('reads a 3D pair when the item is a reference', () => {
    expect(read('Jan:Dec!A1')).toMatchObject({ link: false, sheets: ['Jan', 'Dec'] });
    expect(read('Jan:2025Q4!B4')).toMatchObject({ link: false, sheets: ['Jan', '2025Q4'] });
    expect(read("'Jan':'Dec'!A1")).toMatchObject({ sheets: ['Jan', 'Dec'] });
    expect(read("Jan:'Dec Plan'!B4")).toBeNull(); // changed in round 3, blocking 3: `Jan` is a name endpoint
    expect(read('Jan:Dec!A:C')).toMatchObject({ sheets: ['Jan', 'Dec'] });
    expect(read('Jan:Dec!$1:$2')).toMatchObject({ sheets: ['Jan', 'Dec'] });
    expect(read('Jan:Dec!1:2')).toMatchObject({ sheets: ['Jan', 'Dec'] });
    expect(read('2025.01.Plan:2025.12.Plan!B4')).toMatchObject({ sheets: ['2025.01.Plan', '2025.12.Plan'] });
  });

  it('does not read a 3D pair when the item is a name: the first part is an endpoint', () => {
    expect(read('FirstRow:Limits!LastRow')).toBeNull();
    expect(read('Jan:Dec!Rate')).toBeNull();
    expect(read('Limits!LastRow', 0)).toMatchObject({ sheets: ['Limits'] });
    const tokens = tokenizeFormula('FirstRow:Limits!LastRow');
    expect(readQualifier(tokens, 2)).toMatchObject({ sheets: ['Limits'], itemStart: 4 });
  });

  it('does not read a cell address as the first sheet of a pair', () => {
    expect(read('A1:Data!A1')).toBeNull();
    expect(read('$A$1:Data!A1')).toBeNull();
    expect(read('A1:Data!A1', 2)).toMatchObject({ sheets: ['Data'] });
  });

  it('reads a link prefix, with or without a sheet', () => {
    expect(read('[1]!Rate')).toEqual({ link: true, sheets: [], itemStart: 2 });
    expect(read('[1]Sheet1!Rate')).toMatchObject({ link: true, sheets: ['Sheet1'] });
    expect(read("'[1]Sheet'!Rate")).toMatchObject({ link: true, sheets: ['Sheet'] });
    expect(read('[1]2025.01.Plan!BudgetRate')).toMatchObject({ link: true, sheets: ['2025.01.Plan'] });
    expect(itemOf('[1]2025.01.Plan!BudgetRate')).toBe('BudgetRate');
    expect(read("[2]Jan:'Dec Plan'!B4")).toMatchObject({ link: true, sheets: ['Jan', 'Dec Plan'] });
    expect(read("'[2]Jan Plan':'Dec Plan'!B4")).toMatchObject({ link: true, sheets: ['Jan Plan', 'Dec Plan'] });
    expect(read('[1]Jan:Dec!Rate')).toMatchObject({ link: true });
  });

  it('does not read a bracket after a name as a link, so a table header with a year is not one', () => {
    expect(read('Sales[2025]')).toBeNull();
    const tokens = tokenizeFormula('Sales[2025]:Limits!Cutoff');
    expect(readQualifier(tokens, 1)).toBeNull();
    expect(readQualifier(tokens, 3)).toMatchObject({ link: false, sheets: ['Limits'] });
    expect(read('[Rate]!A1')).toBeNull();
  });

  it('isPlainSheet is true for one sheet only', () => {
    expect(isPlainSheet(read('Data!A1') as SheetQualifier)).toBe(true);
    expect(isPlainSheet(read('[1]Data!A1') as SheetQualifier)).toBe(false);
    expect(isPlainSheet(read('Jan:Dec!A1') as SheetQualifier)).toBe(false);
    expect(isPlainSheet(read("'Jan:Dec'!A1") as SheetQualifier)).toBe(false);
  });
});

describe('isColumnLetters and isColumnRangeEnd (PR #22 review round 2)', () => {
  function columnEnd(text: string, item: number, start = item): boolean {
    return isColumnRangeEnd(tokenizeFormula(text), start, item);
  }

  it('isColumnLetters follows the address grammar', () => {
    expect(isColumnLetters('A')).toBe(true);
    expect(isColumnLetters('$XFD')).toBe(true);
    expect(isColumnLetters('XFE')).toBe(false);
    expect(isColumnLetters('ZZZ')).toBe(false);
    expect(isColumnLetters('Rate')).toBe(false);
    expect(isColumnLetters('A1')).toBe(false);
  });

  it('two column ends are columns', () => {
    expect(columnEnd('A:C', 0)).toBe(true);
    expect(columnEnd('A:C', 2)).toBe(true);
    expect(columnEnd('A : C', 0)).toBe(true);
    expect(columnEnd('$A:$XFD', 2)).toBe(true);
  });

  it('a column beside a name, a cell or a call is not a column range', () => {
    expect(columnEnd('A:Total', 0)).toBe(false);
    expect(columnEnd('Cap:IF(E1,B20,B30)', 0)).toBe(false);
    expect(columnEnd('Cap:A1', 0)).toBe(false);
    expect(columnEnd('A1:Cap', 2)).toBe(false);
    expect(columnEnd('Cap', 0)).toBe(false);
  });

  it('reads a qualified right end', () => {
    expect(columnEnd('A:Sheet2!C', 0)).toBe(true);
    expect(columnEnd('Sheet2!A:Sheet2!C', 2, 0)).toBe(true);
    expect(columnEnd('Sheet2!A:Sheet2!C', 6, 4)).toBe(true);
  });
});

describe('readQualifier (PR #22 review round 3)', () => {
  it('PR #22 review round 3, blocking 1: link index 0 is the current workbook, not a link', () => {
    expect(read('[0]!AsOfDate')).toEqual({ link: false, sheets: [], itemStart: 2, workbook: true });
    expect(read('[0]Sheet1!A1')).toEqual({ link: false, sheets: ['Sheet1'], itemStart: 3 });
    expect(read("'[0]My Sheet'!A1")).toEqual({ link: false, sheets: ['My Sheet'], itemStart: 2 });
    expect(read('[00]!AsOfDate')).toMatchObject({ link: false, workbook: true });
    // An index of 1 or more stays external, and carries no workbook mark.
    expect(read('[1]!AsOfDate')).toEqual({ link: true, sheets: [], itemStart: 2 });
    expect(read('[10]Sheet1!A1')).toMatchObject({ link: true });
    expect(read("'[1]Sheet'!A1")).toMatchObject({ link: true });
  });

  it('PR #22 review round 3, blocking 1: external references already ignore index 0', () => {
    expect(findExternalLinkIndexes('[0]!AsOfDate+[0]Sheet1!A1')).toEqual([]);
    expect(findExternalLinkIndexes("'[0]My Sheet'!A1")).toEqual([]);
    expect(findExternalLinkIndexes('[0]!AsOfDate+[1]!Rate')).toEqual([1]);
  });

  it('PR #22 review round 3, blocking 3: an unquoted first part before a quoted sheet is a name endpoint', () => {
    expect(read("FirstTier:'Rate Card'!$B$50")).toBeNull();
    const tokens = tokenizeFormula("FirstTier:'Rate Card'!$B$50");
    expect(readQualifier(tokens, 2)).toMatchObject({ link: false, sheets: ['Rate Card'], itemStart: 4 });
    // A link prefix keeps the 3D pair, as do quoted first parts.
    expect(read("[2]Jan:'Dec Plan'!B4")).toMatchObject({ link: true, sheets: ['Jan', 'Dec Plan'] });
    expect(read("'Jan':'Dec Plan'!B4")).toMatchObject({ link: false, sheets: ['Jan', 'Dec Plan'] });
    expect(read("'Jan Plan':Dec!B4")).toMatchObject({ link: false, sheets: ['Jan Plan', 'Dec'] });
  });
});

// PR #32 review round 2, blocking: a cell written with a padded row (`H01`, which HyperFormula reads
// as `H1`) is a range end, not the first sheet of a 3D pair.
describe('readQualifier: a padded cell before a qualified corner', () => {
  it.each(['H01:Data!$H$1', '$H$001:Data!H1', 'a01:Data!A1'])('%s has no qualifier at the first corner', (text) => {
    expect(read(text)).toBeNull();
  });

  it('the second corner keeps its own qualifier', () => {
    const tokens = tokenizeFormula('H01:Data!$H$1');
    expect(readQualifier(tokens, 2)).toMatchObject({ sheets: ['Data'], itemStart: 4 });
  });

  it('a sheet name that is not a cell still starts a 3D pair', () => {
    expect(read('H0:Data!A1')).toMatchObject({ sheets: ['H0', 'Data'] });
  });
});
