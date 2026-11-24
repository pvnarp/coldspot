import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyLookup, type LookupArg, type LookupClass } from './classify';

// Reference tables written separately from classify.ts. Each argument is first reduced to a
// kind, then the expected class is read from an explicit table. The tables do not repeat the
// decision order of the implementation.

const KINDS = [
  'omit',
  'empty',
  'false',
  'true',
  'text',
  'err',
  'zero',
  'one',
  'minusOne',
  'two',
  'minusTwo',
  'pos', // a number above 0 that is not 1 or 2
  'neg', // a number below 0 that is not -1 or -2
] as const;
type Kind = (typeof KINDS)[number];

const CLASS_OF_CODE: Record<string, LookupClass> = {
  x: { approximate: false, requiredOrder: 'none' },
  n: { approximate: true, requiredOrder: 'none' },
  a: { approximate: true, requiredOrder: 'ascending' },
  d: { approximate: true, requiredOrder: 'descending' },
};

function kindOf(slot: LookupArg): Kind {
  if (slot === 'omitted') return 'omit';
  switch (slot.type) {
    case 'empty':
      return 'empty';
    case 'boolean':
      return slot.value ? 'true' : 'false';
    case 'text':
      return 'text';
    case 'error':
      return 'err';
    case 'number':
      if (slot.value === 0) return 'zero';
      if (slot.value === 1) return 'one';
      if (slot.value === -1) return 'minusOne';
      if (slot.value === 2) return 'two';
      if (slot.value === -2) return 'minusTwo';
      return slot.value > 0 ? 'pos' : 'neg';
  }
}

// VLOOKUP and HLOOKUP, by the kind of the 4th slot (range_lookup).
const VH_BY_FOURTH: Record<Kind, string> = {
  omit: 'a',
  empty: 'x',
  false: 'x',
  true: 'a',
  text: 'a',
  err: 'a',
  zero: 'x',
  one: 'a',
  minusOne: 'a',
  two: 'a',
  minusTwo: 'a',
  pos: 'a',
  neg: 'a',
};

// MATCH, by the kind of the 3rd slot (match_type).
const MATCH_BY_THIRD: Record<Kind, string> = {
  omit: 'a',
  empty: 'x',
  false: 'x',
  true: 'a',
  text: 'a',
  err: 'a',
  zero: 'x',
  one: 'a',
  minusOne: 'd',
  two: 'a',
  minusTwo: 'd',
  pos: 'a',
  neg: 'd',
};

// XLOOKUP, one row per match_mode kind (4th slot after the return array and if_not_found, so the
// 5th slot) and one column per search_mode kind (6th slot), both in the order of KINDS:
// omit empty false true text err zero one minusOne two minusTwo pos neg.
// x exact, n approximate with no order, a ascending, d descending.
// search_mode 2 requires ascending and -2 descending whatever the match_mode is (11.10, 11.12),
// text and booleans included. Otherwise match_mode 1 or -1 is approximate with no order (11.13).
const XLOOKUP_GRID: Record<Kind, string> = {
  omit: 'xxxxxxxxxadxx',
  empty: 'xxxxxxxxxadxx',
  false: 'xxxxxxxxxadxx',
  true: 'xxxxxxxxxadxx',
  text: 'xxxxxxxxxadxx',
  err: 'xxxxxxxxxadxx',
  zero: 'xxxxxxxxxadxx',
  one: 'nnnnnnnnnadnn',
  minusOne: 'nnnnnnnnnadnn',
  two: 'xxxxxxxxxadxx',
  minusTwo: 'xxxxxxxxxadxx',
  pos: 'xxxxxxxxxadxx',
  neg: 'xxxxxxxxxadxx',
};

function cell(code: string | undefined): LookupClass {
  const found = code === undefined ? undefined : CLASS_OF_CODE[code];
  if (found === undefined) throw new Error('bad table code');
  return { ...found };
}

function slotKind(slots: ReadonlyArray<LookupArg>, index: number): Kind {
  return kindOf(index < slots.length ? (slots[index] as LookupArg) : 'omitted');
}

function referenceClass(rawName: string, slots: ReadonlyArray<LookupArg>): LookupClass {
  const name = rawName.toUpperCase();
  if (name === 'VLOOKUP' || name === 'HLOOKUP') return cell(VH_BY_FOURTH[slotKind(slots, 3)]);
  if (name === 'MATCH') return cell(MATCH_BY_THIRD[slotKind(slots, 2)]);
  if (name === 'LOOKUP') return cell('a');
  if (name === 'XLOOKUP') {
    return cell(XLOOKUP_GRID[slotKind(slots, 4)][KINDS.indexOf(slotKind(slots, 5))]);
  }
  return cell('x');
}

// Any finite double above 0 other than 1 and 2, including values below 1e-9 and above 1e6.
// Zero and -0 are the 'zero' kind. Subnormals and values near the largest double are included.
const arbPos: fc.Arbitrary<number> = fc
  .oneof(
    fc.constantFrom(3, 0.5, 10, 1e-12, 1e-300, Number.MIN_VALUE, 1e12, Number.MAX_VALUE),
    fc.double({ min: Number.MIN_VALUE, max: Number.MAX_VALUE, noNaN: true, noDefaultInfinity: true }),
    fc.double({ min: 1e-9, max: 1e6, noNaN: true }),
  )
  .filter((v) => v > 0 && v !== 1 && v !== 2);
const arbNeg: fc.Arbitrary<number> = arbPos.map((v) => -v).filter((v) => v !== -1 && v !== -2);

function arbOfKind(kind: Kind): fc.Arbitrary<LookupArg> {
  const num = (a: fc.Arbitrary<number>): fc.Arbitrary<LookupArg> =>
    a.map((value): LookupArg => ({ type: 'number', value }));
  switch (kind) {
    case 'omit':
      return fc.constant<LookupArg>('omitted');
    case 'empty':
      return fc.constant<LookupArg>({ type: 'empty' });
    case 'false':
      return fc.constant<LookupArg>({ type: 'boolean', value: false });
    case 'true':
      return fc.constant<LookupArg>({ type: 'boolean', value: true });
    case 'text':
      return fc
        .oneof(fc.constantFrom('', '0', '1', '-1', '2', '-2', 'TRUE', 'FALSE', 'x'), fc.string({ maxLength: 4 }))
        .map((value): LookupArg => ({ type: 'text', value }));
    case 'err':
      return fc.constant<LookupArg>({ type: 'error' });
    case 'zero':
      return num(fc.constantFrom(0, -0));
    case 'one':
      return num(fc.constant(1));
    case 'minusOne':
      return num(fc.constant(-1));
    case 'two':
      return num(fc.constant(2));
    case 'minusTwo':
      return num(fc.constant(-2));
    case 'pos':
      return num(arbPos);
    case 'neg':
      return num(arbNeg);
  }
}

const arbKind: fc.Arbitrary<Kind> = fc.constantFrom(...KINDS);
const arbSlot: fc.Arbitrary<LookupArg> = arbKind.chain(arbOfKind);
const arbSlots: fc.Arbitrary<LookupArg[]> = fc.array(arbSlot, { maxLength: 7 });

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

const key: LookupArg = { type: 'text', value: 'k' };
const rangeArg: LookupArg = { type: 'text', value: 'a' };

describe('Property 20: Lookup classification follows the truth table', () => {
  // Feature: workbook-import-formula-runner, Property 20: Lookup classification follows the truth table
  it('Feature: workbook-import-formula-runner, Property 20: Lookup classification follows the truth table', () => {
    // Any function and any slot combination match the separate reference tables.
    fc.assert(
      fc.property(arbName, arbSlots, (name, slots) => {
        expect(classifyLookup(name, slots)).toEqual(referenceClass(name, slots));
      }),
      { numRuns: 500 },
    );

    // VLOOKUP and HLOOKUP each match their own table row by the kind of the 4th slot, with the
    // slot written or absent (so a defect in their shared classifier is caught by the table).
    fc.assert(
      fc.property(
        fc.constantFrom('VLOOKUP', 'HLOOKUP', 'vlookup', 'hlookup'),
        arbKind.chain((kind) => arbOfKind(kind).map((slot) => [kind, slot] as const)),
        (name, [kind, slot]) => {
          const written = [key, rangeArg, { type: 'number', value: 2 } as LookupArg, slot];
          expect(classifyLookup(name, written)).toEqual(cell(VH_BY_FOURTH[kind]));
          if (slot === 'omitted') {
            expect(classifyLookup(name, written.slice(0, 3))).toEqual(cell(VH_BY_FOURTH.omit));
          }
        },
      ),
      { numRuns: 200 },
    );

    // VLOOKUP and HLOOKUP with the same arguments classify the same.
    fc.assert(
      fc.property(arbSlots, (slots) => {
        expect(classifyLookup('VLOOKUP', slots)).toEqual(classifyLookup('HLOOKUP', slots));
      }),
      { numRuns: 100 },
    );

    // MATCH matches its own table row by the kind of the 3rd slot.
    fc.assert(
      fc.property(arbKind.chain((kind) => arbOfKind(kind).map((slot) => [kind, slot] as const)), ([kind, slot]) => {
        expect(classifyLookup('MATCH', [key, rangeArg, slot])).toEqual(cell(MATCH_BY_THIRD[kind]));
      }),
      { numRuns: 200 },
    );

    // LOOKUP is always approximate and ascending.
    fc.assert(
      fc.property(arbSlots, (slots) => {
        expect(classifyLookup('LOOKUP', slots)).toEqual({ approximate: true, requiredOrder: 'ascending' });
      }),
      { numRuns: 100 },
    );

    // XLOOKUP: every (match_mode kind, search_mode kind) pair matches its cell of the grid.
    fc.assert(
      fc.property(
        arbKind.chain((m) => arbOfKind(m).map((slot) => [m, slot] as const)),
        arbKind.chain((s) => arbOfKind(s).map((slot) => [s, slot] as const)),
        ([matchKind, matchSlot], [searchKind, searchSlot]) => {
          const slots: LookupArg[] = [key, rangeArg, { type: 'text', value: 'r' }, 'omitted', matchSlot, searchSlot];
          expect(classifyLookup('XLOOKUP', slots)).toEqual(
            cell(XLOOKUP_GRID[matchKind][KINDS.indexOf(searchKind)]),
          );
        },
      ),
      { numRuns: 500 },
    );

    // XLOOKUP with match_mode -1 or 1 and search_mode 1, -1 or omitted requires no order.
    fc.assert(
      fc.property(
        fc.constantFrom(-1, 1),
        fc.constantFrom<LookupArg>('omitted', { type: 'number', value: 1 }, { type: 'number', value: -1 }),
        (matchMode, searchMode) => {
          const slots: LookupArg[] = [
            key,
            rangeArg,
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

    // Mixed rows written out: a text or boolean match_mode with search_mode 2 or -2 takes the
    // order from search_mode (11.10, 11.12).
    const text = (value: string): LookupArg => ({ type: 'text', value });
    const bool = (value: boolean): LookupArg => ({ type: 'boolean', value });
    const num = (value: number): LookupArg => ({ type: 'number', value });
    const x = (matchMode: LookupArg, searchMode: LookupArg): LookupArg[] => [
      key,
      rangeArg,
      rangeArg,
      'omitted',
      matchMode,
      searchMode,
    ];
    expect(classifyLookup('XLOOKUP', x(text('1'), num(2)))).toEqual(cell('a'));
    expect(classifyLookup('XLOOKUP', x(text('-1'), num(-2)))).toEqual(cell('d'));
    expect(classifyLookup('XLOOKUP', x(bool(true), num(2)))).toEqual(cell('a'));
    expect(classifyLookup('XLOOKUP', x(bool(false), num(-2)))).toEqual(cell('d'));
    expect(classifyLookup('XLOOKUP', x(num(1), num(2)))).toEqual(cell('a'));
    expect(classifyLookup('XLOOKUP', x(num(-1), num(-2)))).toEqual(cell('d'));
    expect(classifyLookup('XLOOKUP', x(text('1'), num(1)))).toEqual(cell('x'));
  });
});
