/**
 * Feature: rules-check, Property 2: Cell_Label round trip and list joining
 * Validates: Requirements 2.2, 2.7
 *
 * The oracles are written here: a string reference for the label and for joining. Only the round
 * trip uses `parseCellLabel` from the code under test, as the property states.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cellLabel, joinLabels, parseCellLabel } from './cellLabel';

const NAME_CHARS: readonly string[] = [
  'a', 'Z', 'q', '0', '7', '_', ' ', "'", '!', ':', '-', '.', ',', '"', '\u00dc', '\u00e9', '\u65e5', '\u0663',
  // Numbers that are not decimal digits force quoting (PR #57 review round 1, should fix 3).
  '\u00b2', '\u00bd', '\u216b',
];

// Sheet names of 1 to 12 characters, mixing plain characters and ones that force quoting.
const arbSheetName: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...NAME_CHARS), { minLength: 1, maxLength: 12 })
  .map((chars) => chars.join(''));

const arbColumn: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 16384 })
  .map((column) => {
    let n = column;
    let text = '';
    while (n > 0) {
      const rest = (n - 1) % 26;
      text = String.fromCharCode(65 + rest) + text;
      n = (n - 1 - rest) / 26;
    }
    return text;
  });

const arbAddress: fc.Arbitrary<string> = fc
  .tuple(arbColumn, fc.integer({ min: 1, max: 1048576 }))
  .map(([column, row]) => `${column}${String(row)}`);

const arbCell: fc.Arbitrary<{ sheet: string; address: string }> = fc.record({
  sheet: arbSheetName,
  address: arbAddress,
});

function referenceLabel(sheet: string, address: string): string {
  const plain = /^[\p{L}\p{Nd}_]+$/u.test(sheet);
  return `${plain ? sheet : `'${sheet.split("'").join("''")}'`}!${address}`;
}

function referenceJoin(labels: readonly string[]): string {
  const last = labels[labels.length - 1] as string;
  if (labels.length === 1) return last;
  return `${labels.slice(0, -1).join(', ')} and ${last}`;
}

describe('Property 2: Cell_Label round trip and list joining', () => {
  it('writes the label as the reference does and reads it back to the same cell', () => {
    fc.assert(
      fc.property(arbCell, (cell) => {
        const label = cellLabel(cell);
        expect(label).toBe(referenceLabel(cell.sheet, cell.address));
        expect(parseCellLabel(label)).toEqual(cell);
      }),
      { numRuns: 300 },
    );
  });

  it('joins 1 to 6 labels in the given order, with no sorting', () => {
    fc.assert(
      fc.property(fc.array(arbCell, { minLength: 1, maxLength: 6 }), (cells) => {
        const labels = cells.map((cell) => cellLabel(cell));
        expect(joinLabels(labels)).toBe(referenceJoin(labels));
      }),
      { numRuns: 200 },
    );
  });
});
