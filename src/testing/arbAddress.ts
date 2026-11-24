import fc from 'fast-check';
import { MAX_COLUMN, MAX_ROW, formatColumn } from '../model/address';

export interface ValidAddress {
  text: string;
  column: number;
  row: number;
  canonical: string;
}

const arbColumn = fc.oneof(
  fc.integer({ min: 1, max: MAX_COLUMN }),
  fc.constantFrom(1, 26, 27, 702, 703, MAX_COLUMN),
);
const arbRow = fc.oneof(fc.integer({ min: 1, max: MAX_ROW }), fc.constantFrom(1, 9, 10, MAX_ROW));

// Valid addresses from the grammar: any case of each column letter, and each of the four
// dollar placements.
export const arbValidAddress: fc.Arbitrary<ValidAddress> = fc
  .tuple(arbColumn, arbRow, fc.boolean(), fc.boolean())
  .chain(([column, row, dollarColumn, dollarRow]) => {
    const letters = formatColumn(column);
    return fc
      .array(fc.boolean(), { minLength: letters.length, maxLength: letters.length })
      .map((lower): ValidAddress => {
        const cased = [...letters].map((letter, i) => (lower[i] === true ? letter.toLowerCase() : letter)).join('');
        return {
          text: `${dollarColumn ? '$' : ''}${cased}${dollarRow ? '$' : ''}${row}`,
          column,
          row,
          canonical: `${letters}${row}`,
        };
      });
  });

// Near misses and other text or values that the grammar rejects.
export const NEAR_MISS_ADDRESSES: readonly string[] = [
  'A01',
  'A001',
  'A0',
  'A00',
  'a01',
  '$A$01',
  'A1048577',
  'XFE1',
  'xfe1',
  'ZZZ1',
  'AAAA1',
  'aaaa1',
  'A1:B2',
  '$A$1:$B$2',
  'R1C1',
  'R[1]C[1]',
  '1:1',
  'A:A',
  'A',
  '1',
  'Sheet1!A1',
  "'My Sheet'!A1",
  'A1$',
  '$$A1',
  'A$$1',
  '$1',
  ' A1',
  'A1 ',
  'A 1',
  'A1\n',
  '\tA1',
  '\u00c9\u00311',
  '\uFF21\uFF11',
  'A\u0661',
  'A-1',
  'A1.5',
  '+A1',
  '',
  ' ',
];

export const NON_STRING_ADDRESS_VALUES: readonly unknown[] = [
  undefined,
  null,
  0,
  1,
  NaN,
  true,
  false,
  {},
  [],
  ['A1'],
  { address: 'A1' },
  10n,
  Symbol('A1'),
  (): string => 'A1',
];

export const arbInvalidAddress: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(...NEAR_MISS_ADDRESSES),
  fc.constantFrom(...NON_STRING_ADDRESS_VALUES),
  // Row with a leading zero, built from a valid address.
  fc.tuple(arbColumn, fc.integer({ min: 1, max: 1000 }), fc.integer({ min: 1, max: 3 })).map(
    ([column, row, zeros]) => `${formatColumn(column)}${'0'.repeat(zeros)}${row}`,
  ),
  // Row above the limit.
  fc.integer({ min: MAX_ROW + 1, max: MAX_ROW * 100 }).map((row) => `A${row}`),
  // Four or more letters.
  fc.stringMatching(/^[A-Za-z]{4,6}[1-9][0-9]{0,3}$/),
);

// Valid addresses and near misses together, each with the expected result.
export const arbAddress: fc.Arbitrary<{ value: unknown; valid: ValidAddress | null }> = fc.oneof(
  arbValidAddress.map((valid) => ({ value: valid.text as unknown, valid })),
  arbInvalidAddress.map((value) => ({ value, valid: null })),
);
