import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyLookup, type ArgValue, type LookupArg, type LookupClass } from './classify';

// Reference written separately from classify.ts. It reads the truth table of the design row by
// row and does not share helpers with the implementation.

const EXACT_ROW: LookupClass = { approximate: false, requiredOrder: 'none' };
const ASC_ROW: LookupClass = { approximate: true, requiredOrder: 'ascending' };
const DESC_ROW: LookupClass = { approximate: true, requiredOrder: 'descending' };
const APPROX_NO_ORDER_ROW: LookupClass = { approximate: true, requiredOrder: 'none' };

// "empty, FALSE or 0" of the table.
function isZeroLike(slot: LookupArg): boolean {
  if (slot === 'omitted') return false;
  switch (slot.type) {
    case 'empty':
      return true;
    case 'boolean':
      return slot.value === false;
    case 'number':
      return slot.value === 0;
    default:
      return false;
  }
}

function referenceClass(rawName: string, slots: ReadonlyArray<LookupArg>): LookupClass {
  const name = rawName.toUpperCase();
  const slot = (i: number): LookupArg => (i < slots.length ? (slots[i] as LookupArg) : 'omitted');

  if (name === 'VLOOKUP' || name === 'HLOOKUP') {
    const s = slot(3);
    if (s === 'omitted') return ASC_ROW;
    return isZeroLike(s) ? EXACT_ROW : ASC_ROW;
  }
  if (name === 'MATCH') {
    const s = slot(2);
    if (s === 'omitted') return ASC_ROW;
    if (isZeroLike(s)) return EXACT_ROW;
    if (s.type === 'number' && s.value < 0) return DESC_ROW;
    return ASC_ROW; // positive number, TRUE, text, error
  }
  if (name === 'LOOKUP') return ASC_ROW;
  if (name === 'XLOOKUP') {
    const mm = slot(4);
    const sm = slot(5);
    const mmNum = mm !== 'omitted' && mm.type === 'number' ? mm.value : null;
    const smNum = sm !== 'omitted' && sm.type === 'number' ? sm.value : null;
    if (smNum === 2) return ASC_ROW;
    if (smNum === -2) return DESC_ROW;
    if (mmNum === -1 || mmNum === 1) return APPROX_NO_ORDER_ROW;
    return EXACT_ROW;
  }
  return EXACT_ROW;
}

const arbNumberValue: fc.Arbitrary<ArgValue> = fc
  .oneof(
    fc.constantFrom(-2, -1, 0, 1, 2, 3, -3, 0.5, -0.5),
    fc.integer({ min: -5, max: 5 }),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
  )
  .map((value) => ({ type: 'number', value }));

const arbSlot: fc.Arbitrary<LookupArg> = fc.oneof(
  fc.constant<LookupArg>('omitted'),
  fc.constant<LookupArg>({ type: 'empty' }),
  fc.constant<LookupArg>({ type: 'error' }),
  arbNumberValue,
  fc.boolean().map((value): LookupArg => ({ type: 'boolean', value })),
  fc
    .oneof(fc.constant(''), fc.constantFrom('0', '1', '-1', 'TRUE', 'FALSE', 'x'), fc.string({ maxLength: 4 }))
    .map((value): LookupArg => ({ type: 'text', value })),
);

const arbName: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom('VLOOKUP', 'HLOOKUP', 'MATCH', 'LOOKUP', 'XLOOKUP', 'INDEX', 'SUM'),
    fc.constantFrom<'upper' | 'lower' | 'mixed'>('upper', 'lower', 'mixed'),
  )
  .map(([name, casing]) => {
    if (casing === 'upper') return name;
    if (casing === 'lower') return name.toLowerCase();
    return name.charAt(0) + name.slice(1).toLowerCase();
  });

const arbSlots: fc.Arbitrary<LookupArg[]> = fc.array(arbSlot, { maxLength: 7 });

const TAG = 'Feature: workbook-import-formula-runner, Property 20: Lookup classification follows the truth table';

describe('Property 20: Lookup classification follows the truth table', () => {
  // Feature: workbook-import-formula-runner, Property 20: Lookup classification follows the truth table
  it(`${TAG} (any function and any slot combination match a separate reference table)`, () => {
    fc.assert(
      fc.property(arbName, arbSlots, (name, slots) => {
        expect(classifyLookup(name, slots)).toEqual(referenceClass(name, slots));
      }),
      { numRuns: 500 },
    );
  });

  it(`${TAG} (VLOOKUP and HLOOKUP with the same arguments classify the same)`, () => {
    fc.assert(
      fc.property(arbSlots, (slots) => {
        expect(classifyLookup('VLOOKUP', slots)).toEqual(classifyLookup('HLOOKUP', slots));
      }),
      { numRuns: 100 },
    );
  });

  it(`${TAG} (LOOKUP is always approximate and ascending)`, () => {
    fc.assert(
      fc.property(arbSlots, (slots) => {
        expect(classifyLookup('LOOKUP', slots)).toEqual({ approximate: true, requiredOrder: 'ascending' });
      }),
      { numRuns: 100 },
    );
  });

  it(`${TAG} (XLOOKUP with match_mode -1 or 1 and search_mode 1, -1 or omitted requires no order)`, () => {
    fc.assert(
      fc.property(
        fc.constantFrom(-1, 1),
        fc.constantFrom<LookupArg>('omitted', { type: 'number', value: 1 }, { type: 'number', value: -1 }),
        (matchMode, searchMode) => {
          const slots: LookupArg[] = [
            { type: 'text', value: 'k' },
            { type: 'text', value: 'a' },
            { type: 'text', value: 'r' },
            'omitted',
            { type: 'number', value: matchMode },
            searchMode,
          ];
          expect(classifyLookup('XLOOKUP', slots)).toEqual({ approximate: true, requiredOrder: 'none' });
        },
      ),
      { numRuns: 100 },
    );
  });
});
