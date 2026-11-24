import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { WorkbookModel } from '../model/workbook';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';

// Sheet S: A1:A3 are 1, 2, 3 (sorted) and B1:B3 are 10, 20, 30. D1 holds the formula with a bare
// boolean and E1 holds the same formula written with TRUE() or FALSE().
function workbook(bare: string, called: string): WorkbookModel {
  return {
    fileName: 'x.xlsx',
    date1904: false,
    externalLinks: [],
    names: [],
    sheets: [
      {
        name: 'S',
        visibility: 'visible',
        cells: [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
          { address: 'B1', kind: 'constant', value: { type: 'number', value: 10 } },
          { address: 'D1', kind: 'formula', formula: bare },
          { address: 'E1', kind: 'formula', formula: called },
          { address: 'A2', kind: 'constant', value: { type: 'number', value: 2 } },
          { address: 'B2', kind: 'constant', value: { type: 'number', value: 20 } },
          { address: 'A3', kind: 'constant', value: { type: 'number', value: 3 } },
          { address: 'B3', kind: 'constant', value: { type: 'number', value: 30 } },
        ],
      },
    ],
  };
}

function valueAt(loaded: LoadedWorkbook, col: number): unknown {
  const sheet = loaded.engine.sheetId('S');
  if (sheet === undefined) throw new Error('sheet S is missing');
  return loaded.engine.cellValue({ sheet, row: 0, col });
}

type Expected = number | boolean | { errorType: string };

interface Shape {
  // The formula text with the placeholder `@` where the boolean goes.
  text: string;
  expected: (b: boolean, key: number) => Expected;
}

const NA: Expected = { errorType: 'NA' };

// Each reference is written from the meaning of the function, not read from the engine.
const OPERAND_SHAPES: Shape[] = [
  { text: '@', expected: (b) => b },
  { text: '@+1', expected: (b) => (b ? 2 : 1) },
  { text: '3*@', expected: (b) => (b ? 3 : 0) },
  { text: 'NOT(@)', expected: (b) => !b },
  { text: 'IF(@,1,2)', expected: (b) => (b ? 1 : 2) },
  { text: 'AND(@,TRUE())', expected: (b) => b },
  { text: 'OR(@,FALSE())', expected: (b) => b },
  { text: '@=TRUE()', expected: (b) => b },
];

const LOOKUP_SHAPES: Shape[] = [
  {
    text: 'VLOOKUP(KEY,A1:B3,2,@)',
    expected: (b, key) => (b ? 10 * Math.floor(key) : Number.isInteger(key) ? 10 * key : NA),
  },
  {
    text: 'MATCH(KEY,A1:A3,@)',
    expected: (b, key) => (b ? Math.floor(key) : Number.isInteger(key) ? key : NA),
  },
];

// Any letter case: each letter of the word is upper or lower case on its own.
function arbSpelling(word: 'TRUE' | 'FALSE'): fc.Arbitrary<string> {
  return fc
    .array(fc.boolean(), { minLength: word.length, maxLength: word.length })
    .map((flags) => [...word].map((ch, i) => (flags[i] === true ? ch : ch.toLowerCase())).join(''));
}

// Keys between 1 and 3 and just inside the range, whole and fractional.
const arbKey: fc.Arbitrary<number> = fc.constantFrom(1, 1.5, 2, 2.5, 3, 3.5);

function arbCase(shapes: Shape[]): fc.Arbitrary<{ shape: Shape; b: boolean; spelling: string; key: number }> {
  return fc.record({
    shape: fc.constantFrom(...shapes),
    b: fc.boolean(),
    key: arbKey,
  }).chain((base) =>
    arbSpelling(base.b ? 'TRUE' : 'FALSE').map((spelling) => ({ ...base, spelling })),
  );
}

function check(c: { shape: Shape; b: boolean; spelling: string; key: number }): {
  bare: unknown;
  called: unknown;
  expected: Expected;
} {
  const withKey = c.shape.text.replace('KEY', String(c.key));
  const bare = withKey.split('@').join(c.spelling);
  const called = withKey.split('@').join(c.b ? 'TRUE()' : 'FALSE()');
  const loaded = loadWorkbook(workbook(bare, called));
  try {
    return { bare: valueAt(loaded, 3), called: valueAt(loaded, 4), expected: c.shape.expected(c.b, c.key) };
  } finally {
    loaded.engine.destroy();
  }
}

describe('bare TRUE and FALSE', () => {
  // Feature: workbook-import-formula-runner, Property 7: Bare TRUE and FALSE evaluate as booleans
  it('evaluates bare TRUE and FALSE in any case as booleans, as an operand and as an argument', () => {
    const seen = { operand: 0, lookup: 0, trueSeen: 0, falseSeen: 0, mixedCase: 0 };
    const tally = (c: { b: boolean; spelling: string }): void => {
      if (c.b) seen.trueSeen += 1;
      else seen.falseSeen += 1;
      if (c.spelling !== c.spelling.toUpperCase() && c.spelling !== c.spelling.toLowerCase()) {
        seen.mixedCase += 1;
      }
    };
    fc.assert(
      fc.property(arbCase(OPERAND_SHAPES), (c) => {
        seen.operand += 1;
        tally(c);
        const r = check(c);
        expect(r.bare).not.toEqual({ errorType: 'NAME' });
        expect(r.bare).toEqual(r.called);
        expect(r.bare).toEqual(r.expected);
      }),
      { numRuns: 150 },
    );
    // VLOOKUP's fourth argument and MATCH's third argument.
    fc.assert(
      fc.property(arbCase(LOOKUP_SHAPES), (c) => {
        seen.lookup += 1;
        tally(c);
        const r = check(c);
        expect(r.bare).not.toEqual({ errorType: 'NAME' });
        expect(r.bare).toEqual(r.called);
        expect(r.bare).toEqual(r.expected);
      }),
      { numRuns: 150 },
    );
    // The generators reached both booleans, mixed letter case, and both groups of shapes.
    expect(seen.operand).toBeGreaterThanOrEqual(100);
    expect(seen.lookup).toBeGreaterThanOrEqual(100);
    expect(seen.trueSeen).toBeGreaterThan(20);
    expect(seen.falseSeen).toBeGreaterThan(20);
    expect(seen.mixedCase).toBeGreaterThan(20);
  });
});
