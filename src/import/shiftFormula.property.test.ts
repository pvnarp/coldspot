import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbGeneratedFormula } from '../testing/arbFormula';
import { shiftFormula } from './shiftFormula';

// PR #26 review round 4, item 2. These properties have no Property number: they check the shared
// formula shifter that the design does not number. Each test runs 200 generated cases.

const RUNS = { numRuns: 200 } as const;

// Sheet qualifiers: none, plain, quoted, split by the tokenizer, 3D, and link prefixes.
const QUALIFIERS: readonly string[] = [
  '',
  'Data!',
  "'My Data'!",
  '2025Q1!',
  'Jan:Dec!',
  "'Jan':'Dec Plan'!",
  'Sheet1:Sheet3!',
  'Q1:Q4!',
  '[1]Sheet1!',
  '[1]2025Q1!',
  "'[1]Sheet1'!",
  '[0]!',
];

const arbQualifier: fc.Arbitrary<string> = fc.constantFrom(...QUALIFIERS);
const arbSpace: fc.Arbitrary<string> = fc.constantFrom('', '', ' ');
const arbDollar: fc.Arbitrary<string> = fc.constantFrom('', '$');
// Columns D to M and rows 10 to 50, so a shift of up to three in either direction stays on the sheet.
const arbColumn: fc.Arbitrary<string> = fc.constantFrom(...'DEFGHIJKLM');
const arbRow: fc.Arbitrary<number> = fc.integer({ min: 10, max: 50 });

const arbCell: fc.Arbitrary<string> = fc
  .tuple(arbDollar, arbColumn, arbDollar, arbRow)
  .map(([a, column, b, row]) => `${a}${column}${b}${String(row)}`);
const arbColumnItem: fc.Arbitrary<string> = fc.tuple(arbDollar, arbColumn).map(([a, column]) => `${a}${column}`);
const arbRowItem: fc.Arbitrary<string> = fc.tuple(arbDollar, arbRow).map(([a, row]) => `${a}${String(row)}`);

// One operand: a cell, a cell range, a whole-column range or a whole-row range. The sheet is written
// before the left end, and before the right end too when `again` is true.
function arbOperand(item: fc.Arbitrary<string>, ranged: boolean, repeatable = true): fc.Arbitrary<string> {
  return fc
    .tuple(arbQualifier, item, arbSpace, arbSpace, item, fc.boolean())
    .map(([qualifier, left, before, after, right, again]) => {
      // A 3D pair written twice before a lone column (`Jan:Dec!D:Jan:Dec!D`) is not a spelling the
      // formula reader accepts, so a column range names a 3D pair once.
      const repeat = again && (repeatable || !qualifier.includes(':'));
      return ranged ? `${qualifier}${left}${before}:${after}${repeat ? qualifier : ''}${right}` : `${qualifier}${left}`;
    });
}

const arbOperandShape: fc.Arbitrary<string> = fc.oneof(
  arbOperand(arbCell, false),
  arbOperand(arbCell, true),
  arbOperand(arbColumnItem, true, false),
  arbOperand(arbRowItem, true),
);

const arbShapeFormula: fc.Arbitrary<string> = fc
  .array(arbOperandShape, { minLength: 1, maxLength: 4 })
  .map((operands) => `SUM(${operands.join(',')})`);

describe('shiftFormula properties', () => {
  it('Feature: workbook-import-formula-runner, shared formula shift: shifting by (0,0) returns generated formula text unchanged', () => {
    fc.assert(
      fc.property(fc.oneof(arbGeneratedFormula.map((f) => f.text), arbShapeFormula), (text) => {
        expect(shiftFormula(text, 0, 0)).toBe(text);
      }),
      RUNS,
    );
  });

  it('Feature: workbook-import-formula-runner, shared formula shift: shifting a generated formula by (r,c) then (-r,-c) returns the original when no reference crosses the sheet edge', () => {
    // The generated references are at A1 or later and the deltas are not negative, so the first shift
    // moves down and right only and the second returns to the start.
    fc.assert(
      fc.property(
        arbGeneratedFormula.map((f) => f.text),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        (text, columns, rows) => {
          const moved = shiftFormula(text, columns, rows);
          expect(shiftFormula(moved, -columns, -rows)).toBe(text);
        },
      ),
      RUNS,
    );
  });

  it('Feature: workbook-import-formula-runner, shared formula shift: shifting a qualified reference by (r,c) then (-r,-c) returns the original, and the qualifiers stay', () => {
    // References sit in columns D to M and rows 10 to 50 and each delta is at most three, so none
    // crosses the sheet edge in either direction.
    fc.assert(
      fc.property(
        arbShapeFormula,
        fc.integer({ min: -3, max: 3 }),
        fc.integer({ min: -3, max: 3 }),
        (text, columns, rows) => {
          const moved = shiftFormula(text, columns, rows);
          expect(shiftFormula(moved, -columns, -rows)).toBe(text);
          for (const qualifier of QUALIFIERS) {
            if (qualifier !== '') expect(moved.split(qualifier).length).toBe(text.split(qualifier).length);
          }
        },
      ),
      RUNS,
    );
  });
});
