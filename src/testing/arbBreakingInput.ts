import fc from 'fast-check';
import type { CopyLine, CopyValue } from '../rules/view/copyText';
import { cellLabel } from '../rules/sentence/cellLabel';

// Generators for the Copy_Text round trip (spec 3, task 16.4). Sheet names mix plain characters with
// ones that force quoting (space, apostrophe, "=", "!", a newline, non-ASCII). Values are numbers,
// text with double quotes, newlines and non-ASCII characters, and booleans.

const NAME_CHARS: readonly string[] = [
  ...'abcXYZ019_'.split(''),
  ' ', "'", '=', '!', '-', '.', '\n', '\u00e9', '\u4e2d', '\u00b2',
];

const arbSheetName: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...NAME_CHARS), { minLength: 1, maxLength: 10 })
  .map((chars) => chars.join(''));

const arbAddress: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('A', 'B', 'Z', 'AA', 'XFD'), fc.integer({ min: 1, max: 1_048_576 }))
  .map(([column, row]) => `${column}${String(row)}`);

export const arbCell: fc.Arbitrary<{ sheet: string; address: string }> = fc.record({
  sheet: arbSheetName,
  address: arbAddress,
});

const TEXT_CHARS: readonly string[] = ['a', 'Z', ' ', '"', '""', '\n', '\r', '=', '\u00e9', '\u4e2d', '\u{1f47b}', '!', "'"];

export const arbCopyValue: fc.Arbitrary<CopyValue> = fc.oneof(
  fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => (Object.is(n, -0) ? 0 : n)),
  fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
  fc.array(fc.constantFrom(...TEXT_CHARS), { maxLength: 12 }).map((chars) => chars.join('')),
  fc.boolean(),
);

const arbLine: fc.Arbitrary<CopyLine> = fc
  .tuple(arbCell, arbCopyValue)
  .map(([cell, value]) => ({ label: cellLabel(cell), value }));

/** One or two blocks of one to four lines each. */
export const arbBreakingInput: fc.Arbitrary<CopyLine[][]> = fc.array(fc.array(arbLine, { minLength: 1, maxLength: 4 }), {
  minLength: 1,
  maxLength: 2,
});
