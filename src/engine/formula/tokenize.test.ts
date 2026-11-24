import { describe, expect, it } from 'vitest';
import { tokenizeFormula, type FormulaToken } from './tokenize';

function kinds(text: string): string[] {
  return tokenizeFormula(text).map((t) => `${t.kind}:${t.text}`);
}

function joined(tokens: readonly FormulaToken[]): string {
  return tokens.map((t) => t.text).join('');
}

describe('tokenizeFormula', () => {
  it('returns no tokens for empty text', () => {
    expect(tokenizeFormula('')).toEqual([]);
  });

  it('splits a simple call into name, parenthesis, names, comma and number', () => {
    expect(kinds('SUM(A1,2.5)')).toEqual([
      'name:SUM',
      'paren:(',
      'name:A1',
      'comma:,',
      'number:2.5',
      'paren:)',
    ]);
  });

  it('keeps a question mark inside a name after its first character, and nowhere else', () => {
    expect(kinds('IsEligible?(A2)')).toEqual(['name:IsEligible?', 'paren:(', 'name:A2', 'paren:)']);
    expect(kinds('?')).toEqual(['operator:?']);
    expect(kinds('?A')).toEqual(['operator:?', 'name:A']);
    expect(kinds('1?')).toEqual(['number:1', 'operator:?']);
    expect(kinds('#NAME?+A?')).toEqual(['error:#NAME?', 'operator:+', 'name:A?']);
    expect(joined(tokenizeFormula('Is?Ok?(1)?'))).toBe('Is?Ok?(1)?');
  });

  it('reads a string literal with a doubled quote as one token', () => {
    expect(kinds('"a""b,(c"')).toEqual(['string:"a""b,(c"']);
  });

  it('reads a quoted sheet name with a doubled apostrophe as one token', () => {
    expect(kinds("'It''s, ok'!A1")).toEqual(["sheetName:'It''s, ok'", 'operator:!', 'name:A1']);
  });

  it('reads bracketed text, including nested brackets', () => {
    expect(kinds('[1]Sheet1!A1')[0]).toBe('bracket:[1]');
    expect(kinds('Table1[[#This Row],[Col]]')).toEqual(['name:Table1', 'bracket:[[#This Row],[Col]]']);
  });

  it('reads error literals and keeps a stray # as an operator', () => {
    expect(kinds('#N/A')).toEqual(['error:#N/A']);
    expect(kinds('#div/0!')).toEqual(['error:#div/0!']);
    expect(kinds('#REF!+#')).toEqual(['error:#REF!', 'operator:+', 'operator:#']);
  });

  it('reads numbers with exponents and leading dots', () => {
    expect(kinds('1.5E+3')).toEqual(['number:1.5E+3']);
    expect(kinds('.5')).toEqual(['number:.5']);
  });

  it('reads prefixed future functions and dollar references as names', () => {
    expect(kinds('_xlfn.XLOOKUP($A$1')).toEqual(['name:_xlfn.XLOOKUP', 'paren:(', 'name:$A$1']);
  });

  it('reads two-character operators whole', () => {
    expect(kinds('A1<=B1<>C1>=D1')).toEqual([
      'name:A1',
      'operator:<=',
      'name:B1',
      'operator:<>',
      'name:C1',
      'operator:>=',
      'name:D1',
    ]);
  });

  it('reads semicolons, braces and whitespace', () => {
    expect(kinds('{1;2} ')).toEqual([
      'brace:{',
      'number:1',
      'semicolon:;',
      'number:2',
      'brace:}',
      'whitespace: ',
    ]);
  });

  it('is lossless on unclosed strings, names and brackets', () => {
    for (const text of ['"abc', "'abc", '[abc', 'A1 + "x', '\u{1F600}', 'caf\u00e9(\u65e5\u672c)']) {
      expect(joined(tokenizeFormula(text))).toBe(text);
    }
  });

  it('records offsets that match the text', () => {
    const text = 'IF(A1,"x y",\u{1F600})';
    for (const t of tokenizeFormula(text)) {
      expect(text.slice(t.start, t.end)).toBe(t.text);
    }
  });
});
