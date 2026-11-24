import { describe, expect, it } from 'vitest';
import { findExternalLinkIndexes } from './externalRefs';
import { toEngineFormula } from './normalize';

describe('toEngineFormula', () => {
  it('strips _xlfn. from a function name', () => {
    expect(toEngineFormula('_xlfn.XLOOKUP(A1,B1:B3,C1:C3)')).toBe('XLOOKUP(A1,B1:B3,C1:C3)');
  });

  it('strips _xlws. and stacked prefixes, keeping the case of the name', () => {
    expect(toEngineFormula('_xlfn._xlws.Filter(A1:A3,B1:B3)')).toBe('Filter(A1:A3,B1:B3)');
  });

  it('leaves text in strings, quoted sheet names and brackets untouched', () => {
    const f = '_xlfn.IFS(A1="_xlfn.XLOOKUP(",\'_xlfn.S\'!B1,1)';
    expect(toEngineFormula(f)).toBe('IFS(A1="_xlfn.XLOOKUP(",\'_xlfn.S\'!B1,1)');
    expect(toEngineFormula('"_xlfn.X(" & "é"')).toBe('"_xlfn.X(" & "é"');
  });

  it('leaves a bracketed reference that looks like a prefixed call untouched', () => {
    expect(toEngineFormula('Table1[[_xlfn.XLOOKUP(]]')).toBe('Table1[[_xlfn.XLOOKUP(]]');
    expect(toEngineFormula('_xlfn.SUM(Table1[[_xlfn.XLOOKUP(]])')).toBe('SUM(Table1[[_xlfn.XLOOKUP(]])');
  });

  it('does not change a name that is not a call', () => {
    expect(toEngineFormula('_xlfn.Thing+1')).toBe('_xlfn.Thing+1');
  });

  it('does not add an equals sign and keeps plain formulas as they are', () => {
    expect(toEngineFormula('SUM(A1:A3)*2')).toBe('SUM(A1:A3)*2');
    expect(toEngineFormula('')).toBe('');
  });
});

describe('findExternalLinkIndexes', () => {
  it('gives one index for two references to the same link', () => {
    expect(findExternalLinkIndexes('[1]Sheet1!A1+[1]Sheet1!B2')).toEqual([1]);
  });

  it('gives both indexes, in order of use, for links 2 and 1', () => {
    expect(findExternalLinkIndexes('[2]Data!A1+[1]Data!A1')).toEqual([2, 1]);
  });

  it('reads quoted sheet names and external names', () => {
    expect(findExternalLinkIndexes("'[3]My Sheet'!A1+[4]!Rate")).toEqual([3, 4]);
  });

  it('reads a link whose sheet part is a 3D range or starts with a digit', () => {
    expect(findExternalLinkIndexes('SUM([2]Jan:Dec!B4)+[1]Data!B4')).toEqual([2, 1]);
    expect(findExternalLinkIndexes('[2]2025!B4')).toEqual([2]);
    expect(findExternalLinkIndexes('SUM([3]2024:2025!B4)')).toEqual([3]);
  });

  it('reads the quoted forms of a 3D range and of a sheet that starts with a digit', () => {
    expect(findExternalLinkIndexes("'[2]Jan:Dec'!B4")).toEqual([2]);
    expect(findExternalLinkIndexes("'[3]2025 Plan'!A1")).toEqual([3]);
    expect(findExternalLinkIndexes("SUM('[2]Jan:Dec'!B4)+'[3]2025 Plan'!A1")).toEqual([2, 3]);
  });

  it('reads an unquoted sheet name with digits, letters, underscores and dots in any order', () => {
    expect(findExternalLinkIndexes('[2]2025Q1!B4+[1]Data!B4')).toEqual([2, 1]);
    expect(findExternalLinkIndexes('[3]Q1_2025.v2!A1')).toEqual([3]);
    expect(findExternalLinkIndexes('SUM([4]2024Q1:2025Q4!B4)')).toEqual([4]);
    expect(findExternalLinkIndexes('[5]1.5x!A1')).toEqual([5]);
  });

  it('reads a 3D range whose sheet names are quoted separately', () => {
    expect(findExternalLinkIndexes("SUM('[2]Jan Plan':'Dec Plan'!B4)")).toEqual([2]);
    // Mixed quoting is not written by Excel, but it is read the same way: the index sits in the
    // first part, the second part is a quoted name or an unquoted name, and `!` ends the sheet part.
    expect(findExternalLinkIndexes("'[2]Jan':Dec!B4")).toEqual([2]);
    expect(findExternalLinkIndexes("'[2]Jan':'It''s Dec'!B4+[1]Data!B4")).toEqual([2, 1]);
    expect(findExternalLinkIndexes("'[2]Jan Plan':'Dec Plan'+1")).toEqual([]);
  });

  it('does not read a table reference or an array constant as a link', () => {
    expect(findExternalLinkIndexes('Table1[1]!A1')).toEqual([]);
    expect(findExternalLinkIndexes('SUM(Table1[1]:Jan!B4)')).toEqual([]);
    expect(findExternalLinkIndexes('SUM({1,2;3,4})+Table1[2]')).toEqual([]);
  });

  it('ignores strings, table references and formulas with no link', () => {
    expect(findExternalLinkIndexes('"[1]Sheet1!A1"')).toEqual([]);
    expect(findExternalLinkIndexes('Table1[1]+A1')).toEqual([]);
    expect(findExternalLinkIndexes('SUM(A1:A3)')).toEqual([]);
    expect(findExternalLinkIndexes('')).toEqual([]);
  });
});
