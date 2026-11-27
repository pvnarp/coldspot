import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellResult, ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FormulaEngine } from './FormulaEngine';
import { runFixedSample } from '../testing/fixedSample';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. The reference is the engine itself: the result at each position of a long output list
// is compared with the result of a run that lists only that output, and equal listings (same sheet
// ignoring case, same cell ignoring dollar signs and letter case) are compared with each other.

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}

const MODEL: WorkbookModel = {
  fileName: 'order.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('A1', 3),
        { address: 'B1', kind: 'constant', value: { type: 'text', value: 'hello' } },
        { address: 'C1', kind: 'formula', formula: 'A1/0' },
        { address: 'D1', kind: 'formula', formula: 'A1+1' },
        { address: 'E1', kind: 'formula', formula: 'INDIRECT("A1")' },
      ],
    },
    { name: 'Data', visibility: 'visible', cells: [num('A1', 10), { address: 'B1', kind: 'formula', formula: 'A1*2' }] },
  ],
  names: [],
  externalLinks: [],
};

interface Cell {
  sheet: string;
  letters: string;
  row: number;
  kind: 'value' | 'error' | 'cannotTest';
}

// Z9 is empty. A1 and B1 of Sheet1 are constants, D1 a value formula, C1 an error, E1 cannot be tested.
const CELLS: readonly Cell[] = [
  { sheet: 'Sheet1', letters: 'A', row: 1, kind: 'value' },
  { sheet: 'Sheet1', letters: 'B', row: 1, kind: 'value' },
  { sheet: 'Sheet1', letters: 'C', row: 1, kind: 'error' },
  { sheet: 'Sheet1', letters: 'D', row: 1, kind: 'value' },
  { sheet: 'Sheet1', letters: 'E', row: 1, kind: 'cannotTest' },
  { sheet: 'Sheet1', letters: 'Z', row: 9, kind: 'value' },
  { sheet: 'Data', letters: 'A', row: 1, kind: 'value' },
  { sheet: 'Data', letters: 'B', row: 1, kind: 'value' },
];

interface Listing {
  cell: Cell;
  sheet: string;
  address: string;
}

const arbListing: fc.Arbitrary<Listing> = fc
  .tuple(fc.constantFrom(...CELLS), fc.constantFrom('same', 'lower', 'upper'), fc.boolean(), fc.boolean(), fc.boolean())
  .map(([cell, how, lower, dc, dr]) => ({
    cell,
    sheet: how === 'lower' ? cell.sheet.toLowerCase() : how === 'upper' ? cell.sheet.toUpperCase() : cell.sheet,
    address: `${dc ? '$' : ''}${lower ? cell.letters.toLowerCase() : cell.letters}${dr ? '$' : ''}${cell.row}`,
  }));

const arbOutputs: fc.Arbitrary<Listing[]> = fc.oneof(
  { weight: 1, arbitrary: fc.array(arbListing, { maxLength: 12 }) },
  // Lists built to repeat: a short list followed by respelled copies of its members.
  {
    weight: 2,
    arbitrary: fc
      .tuple(fc.array(arbListing, { minLength: 1, maxLength: 4 }), fc.array(fc.nat(), { minLength: 1, maxLength: 8 }), fc.array(arbListing, { maxLength: 4 }))
      .map(([base, picks, extra]) => [...base, ...picks.map((pick) => base[pick % base.length] as Listing), ...extra]),
  },
);

const arbInputs: fc.Arbitrary<ScenarioRequest['inputs']> = fc.oneof(
  fc.constant<ScenarioRequest['inputs']>([]),
  fc.double({ noNaN: true, noDefaultInfinity: true }).map((value) => [{ sheet: 'Sheet1', address: 'A1', value }]),
  fc.integer({ min: -5, max: 5 }).map((value) => [{ sheet: 'data', address: '$A$1', value }]),
);

// The identity of a listing, written from the rules for sheet names and addresses alone.
function identityOf(listing: Listing): string {
  return `${listing.sheet.toLowerCase()}!${listing.address.replace(/\$/g, '').toUpperCase()}`;
}

interface Tally {
  lists: number;
  withRepeats: number;
  empty: number;
  outputsSeen: number;
  withInputs: number;
  kinds: Set<string>;
  spellings: Set<string>;
}

function newTally(): Tally {
  return { lists: 0, withRepeats: 0, empty: 0, outputsSeen: 0, withInputs: 0, kinds: new Set(), spellings: new Set() };
}

const requestOf = (inputs: ScenarioRequest['inputs'], outputs: readonly Listing[]): ScenarioRequest => ({
  inputs,
  outputs: outputs.map((listing) => ({ sheet: listing.sheet, address: listing.address })),
});

// Coverage floors are counted over a fixed-seed sample of the same generators, so they do not
// depend on the run's seed (task 18.3). They run through fast-check, so a failure there is shrunk
// (PR #31 review round 1, should fix 3). The random cases below still run every check.
const FLOOR_RUNS = 200;

describe('results follow the listed outputs', () => {
  // Feature: workbook-import-formula-runner, Property 12: Results follow the listed outputs
  it('Feature: workbook-import-formula-runner, Property 12: Results follow the listed outputs', () => {
    const engine = new FormulaEngine();
    expect(engine.load(MODEL).status).toBe('loaded');

    const checkCase = (tally: Tally, inputs: ScenarioRequest['inputs'], outputs: readonly Listing[]): void => {
      const outcome = engine.run(requestOf(inputs, outputs));
      tally.lists += 1;
      tally.outputsSeen += outputs.length;
      if (outputs.length === 0) tally.empty += 1;
      if (inputs.length > 0) tally.withInputs += 1;

      // 7.1: one result per listed output.
      expect(outcome.results).toHaveLength(outputs.length);

      const identities = outputs.map(identityOf);
      if (new Set(identities).size < identities.length) tally.withRepeats += 1;

      const byIdentity = new Map<string, CellResult>();
      outputs.forEach((listing, index) => {
        const result = outcome.results[index] as CellResult;
        tally.kinds.add(result.kind);
        tally.spellings.add(`${listing.sheet}|${listing.address}`);

        // 7.1: the result at this position is the result of listing this output alone.
        const alone = engine.run(requestOf(inputs, [listing]));
        expect(alone.results).toHaveLength(1);
        expect(result).toEqual(alone.results[0]);

        // 7.6: equal listings give equal entries.
        const seen = byIdentity.get(identityOf(listing));
        if (seen === undefined) byIdentity.set(identityOf(listing), result);
        else expect(result).toEqual(seen);
      });
    };

    fc.assert(
      fc.property(arbInputs, arbOutputs, (inputs, outputs) => {
        checkCase(newTally(), inputs, outputs);
      }),
      { numRuns: 200 },
    );

    const floor = newTally();
    runFixedSample(fc.tuple(arbInputs, arbOutputs), FLOOR_RUNS, ([inputs, outputs]) =>
      checkCase(floor, inputs, outputs),
    );
    const { lists, withRepeats, empty, withInputs, outputsSeen, kinds, spellings } = floor;

    // A fixed example with a known result shape pins the order, so the comparison above cannot pass
    // on a list that is reversed or sorted.
    const fixed = engine.run({
      inputs: [],
      outputs: [
        { sheet: 'Sheet1', address: 'D1' },
        { sheet: 'sheet1', address: 'A1' },
        { sheet: 'Sheet1', address: '$d$1' },
        { sheet: 'Sheet1', address: 'C1' },
      ],
    });
    expect(fixed.results).toEqual([
      { kind: 'value', value: 4 },
      { kind: 'value', value: 3 },
      { kind: 'value', value: 4 },
      { kind: 'error', code: '#DIV/0!' },
    ]);

    // The generators reach what the property claims.
    expect(lists).toBeGreaterThanOrEqual(100);
    expect(withRepeats).toBeGreaterThan(20);
    expect(empty).toBeGreaterThan(0);
    expect(withInputs).toBeGreaterThan(0);
    expect(outputsSeen).toBeGreaterThan(200);
    expect(kinds).toEqual(new Set(['value', 'error', 'cannotTest']));
    expect(spellings.size).toBeGreaterThan(20);
  }, 120_000);
});
