import { describe, expect, it } from 'vitest';
import { findFunctionCalls, hasIndexOrOffsetCall, normalizeFunctionName } from './calls';
import { tokenizeFormula } from './tokenize';

function calls(text: string): ReturnType<typeof findFunctionCalls> {
  return findFunctionCalls(tokenizeFormula(text));
}

function hasIO(text: string): boolean {
  return hasIndexOrOffsetCall(tokenizeFormula(text));
}

describe('findFunctionCalls', () => {
  it('gives MATCH(x,r,) an empty third slot and MATCH(x,r) two slots', () => {
    expect(calls('MATCH(x,r,)')[0]?.args).toEqual([
      { kind: 'expression', text: 'x' },
      { kind: 'expression', text: 'r' },
      { kind: 'empty' },
    ]);
    expect(calls('MATCH(x,r)')[0]?.args).toHaveLength(2);
  });

  it('gives F() and F( ) zero slots', () => {
    expect(calls('F()')[0]?.args).toEqual([]);
    expect(calls('F( )')[0]?.args).toEqual([]);
  });

  it('counts commas: F(,) has two empty slots and F(a,,b) an empty middle slot', () => {
    expect(calls('F(,)')[0]?.args).toEqual([{ kind: 'empty' }, { kind: 'empty' }]);
    expect(calls('F(a,,b)')[0]?.args).toEqual([
      { kind: 'expression', text: 'a' },
      { kind: 'empty' },
      { kind: 'expression', text: 'b' },
    ]);
  });

  it('trims slot text', () => {
    expect(calls('F( a + 1 ,  b )')[0]?.args).toEqual([
      { kind: 'expression', text: 'a + 1' },
      { kind: 'expression', text: 'b' },
    ]);
  });

  it('upper-cases names and removes future-function prefixes', () => {
    expect(calls('_xlfn.xlookup(1)')[0]?.name).toBe('XLOOKUP');
    expect(calls('_xlws.Filter(1)')[0]?.name).toBe('FILTER');
    expect(calls('_xlfn._xlws.sort(1)')[0]?.name).toBe('SORT');
    expect(normalizeFunctionName('vlookup')).toBe('VLOOKUP');
  });

  it('returns nested calls in start order with offsets', () => {
    const found = calls('IF(A1,SUM(1,2),0)');
    expect(found.map((c) => c.name)).toEqual(['IF', 'SUM']);
    expect(found[0]).toMatchObject({ start: 0, end: 17 });
    expect(found[1]).toMatchObject({ start: 6, end: 14 });
  });

  it('does not split on commas in nested parentheses, array constants, strings or quoted names', () => {
    expect(calls('F(G(1,2),{1,2;3,4},"a,b)",\'x,(y\'!A1)')[0]?.args).toEqual([
      { kind: 'expression', text: 'G(1,2)' },
      { kind: 'expression', text: '{1,2;3,4}' },
      { kind: 'expression', text: '"a,b)"' },
      { kind: 'expression', text: "'x,(y'!A1" },
    ]);
  });

  it('reads the Decision 3 formulas', () => {
    expect(calls('MATCH(25,A1:A5)')[0]?.args).toHaveLength(2);
    expect(calls('MATCH(25,A1:A5,)')[0]?.args[2]).toEqual({ kind: 'empty' });
    expect(calls('MATCH(25,A1:A5,D1)')[0]?.args[2]).toEqual({ kind: 'expression', text: 'D1' });
    expect(calls('VLOOKUP(25,A1:B5,2)')[0]?.args).toHaveLength(3);
    expect(calls('VLOOKUP(25,A1:B5,2,)')[0]?.args[3]).toEqual({ kind: 'empty' });
    expect(calls('VLOOKUP(25,A1:B5,2,D1)')[0]?.args[3]).toEqual({ kind: 'expression', text: 'D1' });
    expect(calls('VLOOKUP(25,A1:B5,2,D1)')[0]?.args).toHaveLength(4);
    expect(calls('XLOOKUP(25,A1:A5,B1:B5,"nf",-1)')[0]?.args).toHaveLength(5);
    expect(calls('XLOOKUP(25,A1:A5,B1:B5,"nf",-1,)')[0]?.args[5]).toEqual({ kind: 'empty' });
    expect(calls('XLOOKUP(25,A1:A5,B1:B5,"nf",,)')[0]?.args.slice(4)).toEqual([
      { kind: 'empty' },
      { kind: 'empty' },
    ]);
  });

  it('does not read a call from a string, a quoted sheet name, brackets or a name with no parenthesis', () => {
    expect(calls('"SUM(1)"')).toEqual([]);
    expect(calls("'SUM(1)'!A1")).toEqual([]);
    expect(calls('[SUM(1)]')).toEqual([]);
    expect(calls('Index+1')).toEqual([]);
    expect(calls('Index (1)')).toEqual([]);
  });

  it('keeps an escaped bracket in a structured reference from swallowing the next argument', () => {
    const found = calls("MATCH(A2,Bands[[Age '[0,18)]],0)");
    expect(found).toHaveLength(1);
    expect(found[0]?.args).toEqual([
      { kind: 'expression', text: 'A2' },
      { kind: 'expression', text: "Bands[[Age '[0,18)]]" },
      { kind: 'expression', text: '0' },
    ]);
    expect(calls("MATCH(A2,T[[a ']b]],0)")[0]?.args[2]).toEqual({ kind: 'expression', text: '0' });
    expect(calls("MATCH(A2,T[[a '#b]],0)")[0]?.args[2]).toEqual({ kind: 'expression', text: '0' });
  });

  it('reads a doubled apostrophe before a closing bracket as an escaped apostrophe', () => {
    // Without the escape handling the second apostrophe would escape the `]` and swallow `,0)`.
    const found = calls("MATCH(A2,T[Owners''],0)");
    expect(found).toHaveLength(1);
    expect(found[0]?.args).toEqual([
      { kind: 'expression', text: 'A2' },
      { kind: 'expression', text: "T[Owners'']" },
      { kind: 'expression', text: '0' },
    ]);
  });

  it('reads a question mark after the first character of a function name', () => {
    const found = calls('IF(IsEligible?(A2),1,0)');
    expect(found.map((c) => c.name)).toEqual(['IF', 'ISELIGIBLE?']);
    expect(found[0]?.args).toHaveLength(3);
    expect(found[1]?.args).toEqual([{ kind: 'expression', text: 'A2' }]);
    expect(calls('Is?Ok?(1,2)')[0]?.args).toHaveLength(2);
    // A lone question mark is not a name, so it is not a call.
    expect(calls('?(1)')).toEqual([]);
    expect(calls('1+?(A1)')).toEqual([]);
  });

  it('reads an absolute address written before a parenthesis the same as a relative one', () => {
    expect(calls('A1(2)').map((c) => c.name)).toEqual(['A1']);
    expect(calls('$A$1(2)').map((c) => c.name)).toEqual(['$A$1']);
    expect(calls('$A1(2)').map((c) => c.name)).toEqual(['$A1']);
    expect(calls('A$1(2)').map((c) => c.name)).toEqual(['A$1']);
    expect(calls('$A$1(2)')[0]?.args).toEqual([{ kind: 'expression', text: '2' }]);
    // A dollar sign alone, or before something that is not an address, is still not a call.
    expect(calls('$(2)')).toEqual([]);
    expect(calls('$1(2)')).toEqual([]);
  });

  it('keeps a combining mark inside a function name', () => {
    expect(calls('Cre\u0301ditNet(A1)')[0]?.name).toBe('Cre\u0301ditNet'.toUpperCase());
    expect(calls('Cre\u0301ditNet(A1)')[0]?.name).toBe('CRE\u0301DITNET');
    expect(calls('Cr\u00e9ditNet(A1)')[0]?.name).toBe('CR\u00c9DITNET');
  });

  it('reads a call only when the name is directly followed by a parenthesis', () => {
    // findFunctionCalls keeps the adjacency rule of the stored-formula grammar for a call.
    expect(calls('INDEX (A1:B5,1,0)')).toEqual([]);
    expect(calls('INDEX(A1:B5,1,0)')).toHaveLength(1);
    // hasIndexOrOffsetCall follows design step 2 of the table shape check: next non-whitespace token.
    expect(hasIO('INDEX (A1:B5,1,0)')).toBe(true);
  });

  it('ends an unclosed call at the end of the text', () => {
    const found = calls('SUM(1,2');
    expect(found[0]?.args).toHaveLength(2);
    expect(found[0]?.end).toBe(7);
  });

  it('reads non-ASCII text in arguments', () => {
    expect(calls('IF(A1="\u65e5\u672c","\u00e9\u{1F600}",0)')[0]?.args[1]).toEqual({
      kind: 'expression',
      text: '"\u00e9\u{1F600}"',
    });
  });
});

describe('hasIndexOrOffsetCall', () => {
  it('finds INDEX and OFFSET at the top level, in any case and with a prefix', () => {
    expect(hasIO('INDEX(A1:C3,1,1)')).toBe(true);
    expect(hasIO('offset(A1,0,0)')).toBe(true);
    expect(hasIO('_xlfn.Index(A1:C3,1)')).toBe(true);
    expect(hasIO('_xlws.INDEX(A1,1)')).toBe(true);
    expect(hasIO('_xlfn._xlws.offset (A1,1)')).toBe(true);
  });

  it('finds a call with whitespace between the name and the opening parenthesis', () => {
    expect(hasIO('INDEX (A1:B5,1,0)')).toBe(true);
    expect(hasIO('1+offset \t (A1,1)')).toBe(true);
    expect(hasIO('_xlfn.INDEX (A1:B5,1)')).toBe(true);
    expect(hasIO('INDEX (')).toBe(true);
    expect(hasIO('INDEX +(1)')).toBe(false);
    expect(hasIO('INDEX ')).toBe(false);
  });

  it('finds a call at any depth', () => {
    expect(hasIO('IFERROR(N(IF(TRUE,A1:A2,OFFSET(A1,1,0))),0)')).toBe(true);
    expect(hasIO('A1:INDEX(A1:A5,3)')).toBe(true);
  });

  it('ignores text inside strings, quoted sheet names and brackets', () => {
    expect(hasIO('"INDEX(A1)"')).toBe(false);
    expect(hasIO("'OFFSET(A1)'!A1")).toBe(false);
    expect(hasIO('Table1[INDEX(1)]')).toBe(false);
  });

  it('ignores a name Index with no opening parenthesis, and other functions', () => {
    expect(hasIO('Index+1')).toBe(false);
    expect(hasIO('Index')).toBe(false);
    expect(hasIO('SUM(A1:A3)')).toBe(false);
    expect(hasIO('INDEXES(A1)')).toBe(false);
  });
});
