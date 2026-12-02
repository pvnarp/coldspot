import { describe, expect, it } from 'vitest';
import { copyText, parseCopyText } from './copyText';
import type { CopyLine } from './copyText';

// Task 16.3 (Requirement 13, criteria 7 and 8; design "Site config, toast and Copy_Text"). One block,
// a Breaking_Pair, quotes, a newline in text, booleans, a sheet name that needs quoting, and
// malformed input. Limit: pure text, no clipboard call.

const line = (label: string, value: CopyLine['value']): CopyLine => ({ label, value });

describe('copyText', () => {
  it('writes one block with one "{Cell_Label} = {value}" line for each cell, in order', () => {
    const text = copyText([[line('Tracker!B19', 10000000), line('Tracker!B20', -5000000), line('Tracker!B21', 5000000)]]);
    expect(text).toBe('Tracker!B19 = 10000000\nTracker!B20 = -5000000\nTracker!B21 = 5000000');
  });

  it('writes a number as the shortest decimal text with no grouping and no "$"', () => {
    expect(copyText([[line('S!A1', 100001), line('S!A2', 0.12), line('S!A3', 1e21), line('S!A4', 0.000001)]])).toBe(
      'S!A1 = 100001\nS!A2 = 0.12\nS!A3 = 1e+21\nS!A4 = 0.000001',
    );
  });

  it('writes a Breaking_Pair as two blocks separated by one empty line', () => {
    expect(copyText([[line('S!A1', 100000)], [line('S!A1', 100001)]])).toBe('S!A1 = 100000\n\nS!A1 = 100001');
  });

  it('writes text between double quotes with each inner double quote doubled', () => {
    expect(copyText([[line('S!A1', 'say "hi"')]])).toBe('S!A1 = "say ""hi"""');
  });

  it('keeps a newline inside the quotes of a text value', () => {
    const text = copyText([[line('S!A1', 'one\ntwo'), line('S!A2', 3)]]);
    expect(text).toBe('S!A1 = "one\ntwo"\nS!A2 = 3');
    expect(parseCopyText(text)).toEqual([[line('S!A1', 'one\ntwo'), line('S!A2', 3)]]);
  });

  it('writes booleans as TRUE or FALSE', () => {
    expect(copyText([[line('S!A1', true), line('S!A2', false)]])).toBe('S!A1 = TRUE\nS!A2 = FALSE');
  });

  it("writes the label as given, so a sheet name that needs quoting stays quoted", () => {
    const text = copyText([[line("'My sheet'!B2", 4)]]);
    expect(text).toBe("'My sheet'!B2 = 4");
    expect(parseCopyText(text)).toEqual([[line("'My sheet'!B2", 4)]]);
  });

  it('writes nothing for no blocks', () => {
    expect(copyText([])).toBe('');
  });
});

describe('parseCopyText', () => {
  it('reads one block back to the same cells and values in the same order', () => {
    const blocks = [[line('Tracker!B19', 10000000), line('Tracker!B20', -5000000), line('S!C3', 'a'), line('S!C4', true)]];
    expect(parseCopyText(copyText(blocks))).toEqual(blocks);
  });

  it('reads a Breaking_Pair back as two blocks', () => {
    const blocks = [[line('S!A1', 5)], [line('S!A1', 6)]];
    expect(parseCopyText(copyText(blocks))).toEqual(blocks);
  });

  it('reads a sheet name that holds " = " and an apostrophe', () => {
    const blocks = [[line("'it''s = odd'!A1", 1)]];
    expect(parseCopyText(copyText(blocks))).toEqual(blocks);
  });

  it('reads text that holds an empty line and non-ASCII characters', () => {
    const blocks = [[line('S!A1', 'a\n\nb \u00e9\u4e2d'), line('S!A2', 1)]];
    expect(parseCopyText(copyText(blocks))).toEqual(blocks);
  });

  it('prints the parsed result as the same text', () => {
    const text = 'S!A1 = "x ""y"""\nS!A2 = 0.5\n\nS!A1 = FALSE';
    const parsed = parseCopyText(text);
    expect(parsed).not.toBeNull();
    expect(copyText(parsed ?? [])).toBe(text);
  });

  it('reads the empty text as no blocks', () => {
    expect(parseCopyText('')).toEqual([]);
  });

  it.each([
    ['a line with no value', 'S!A1 = '],
    ['a line with no separator', 'S!A1 5'],
    ['a label that is not a Cell_Label', 'nope = 5'],
    ['a number with grouping', 'S!A1 = 1,000'],
    ['a number with a dollar sign', 'S!A1 = $5'],
    ['a number that is not the shortest text', 'S!A1 = 05'],
    ['Infinity', 'S!A1 = Infinity'],
    ['a boolean in lower case', 'S!A1 = true'],
    ['text that is not closed', 'S!A1 = "open'],
    ['a lone double quote inside text', 'S!A1 = "a"b"'],
    ['text followed by more characters', 'S!A1 = "a" extra'],
    ['a trailing newline', 'S!A1 = 1\n'],
    ['a leading empty line', '\nS!A1 = 1'],
    ['two empty lines between blocks', 'S!A1 = 1\n\n\nS!A1 = 2'],
    ['a block with an empty line then nothing', 'S!A1 = 1\n\n'],
  ])('gives null for %s', (_name, text) => {
    expect(parseCopyText(text)).toBeNull();
  });
});
