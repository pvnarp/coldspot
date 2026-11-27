import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScalarValue, ScenarioRequest } from '../model/results';
import type { WorkbookModel } from '../model/workbook';
import { FormulaEngine } from './FormulaEngine';
import { runFixedSample } from '../testing/fixedSample';

// Limit: this property runs through Vitest in the container (the session is headless), not in the
// Kiro IDE. The reference is written from requirement 7.7 alone: an output cell that is also an
// Input_Assignment returns the assigned value, with the same type, whatever the engine would read
// for it (the engine reads "TRUE" as text only because of the apostrophe the run adds, rounds
// 0.30000000000000004 to 0.3 and reads 1e-300 as non-finite).

const MODEL: WorkbookModel = {
  fileName: 'assigned.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 5 } },
        { address: 'B1', kind: 'constant', value: { type: 'text', value: 'x' } },
        { address: 'C1', kind: 'constant', value: { type: 'boolean', value: true } },
        { address: 'D1', kind: 'formula', formula: 'A1+1' },
      ],
    },
    {
      name: 'Data',
      visibility: 'visible',
      cells: [{ address: 'A1', kind: 'constant', value: { type: 'error', code: '#N/A' } }],
    },
  ],
  names: [],
  externalLinks: [],
};

// A1, B1 and C1 are constants of three types, Data!A1 is an error constant. An empty cell is not a
// valid input (8.5), so it is not a target.
const TARGETS: readonly { sheet: string; address: string }[] = [
  { sheet: 'Sheet1', address: 'A1' },
  { sheet: 'Sheet1', address: 'B1' },
  { sheet: 'Sheet1', address: 'C1' },
  { sheet: 'Data', address: 'A1' },
];

const SPECIAL: readonly ScalarValue[] = [
  '',
  null,
  'TRUE',
  'false',
  '=1+1',
  '#N/A',
  '#DIV/0!',
  "'quoted",
  "''",
  "'",
  '0.1',
  '1e5',
  '007',
  ' 5 ',
  '0.30000000000000004',
  0.30000000000000004,
  1e-300,
  1e300,
  -0,
  0,
  true,
  false,
];

const arbValue: fc.Arbitrary<ScalarValue> = fc.oneof(
  fc.constantFrom(...SPECIAL),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.double({ noNaN: true, noDefaultInfinity: true }).map((n) => String(n)),
  fc.string({ maxLength: 12 }).map((s) => "'" + s),
  fc.string({ maxLength: 12 }),
  fc.boolean(),
  fc.constant(null),
);

function typeOf(value: ScalarValue): string {
  return value === null ? 'null' : typeof value;
}

interface Tally {
  types: Set<string>;
  targetsSeen: Set<string>;
  numericText: number;
  leadingApostrophe: number;
  empty: number;
  runs: number;
}

type Case = [{ sheet: string; address: string }, ScalarValue, 'same' | 'lower' | 'dollars'];

const arbCase: fc.Arbitrary<Case> = fc.tuple(
  fc.constantFrom(...TARGETS),
  arbValue,
  fc.constantFrom<'same' | 'lower' | 'dollars'>('same', 'lower', 'dollars'),
);

// Coverage floors are counted over a fixed-seed sample of the same generator, so they do not
// depend on the run's seed (task 18.3). They run through fast-check, so a failure there is shrunk
// (PR #31 review round 1, should fix 3). The random cases below still run every check.
const FLOOR_RUNS = 400;

describe('assigned cells', () => {
  // Feature: workbook-import-formula-runner, Property 13: An assigned cell echoes its assigned value
  it('Feature: workbook-import-formula-runner, Property 13: An assigned cell echoes its assigned value', () => {
    const engine = new FormulaEngine();
    expect(engine.load(MODEL).status).toBe('loaded');

    const checkCase = (tally: Tally, [target, value, spelling]: Case): void => {
      const address = spelling === 'lower' ? target.address.toLowerCase() : spelling === 'dollars' ? target.address.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2') : target.address;
      const sheet = spelling === 'lower' ? target.sheet.toLowerCase() : target.sheet;
      const request: ScenarioRequest = {
        inputs: [{ sheet: target.sheet, address: target.address, value }],
        outputs: [{ sheet, address }],
      };
      const outcome = engine.run(request);
      tally.runs += 1;
      tally.types.add(typeOf(value));
      tally.targetsSeen.add(`${target.sheet}!${target.address}`);
      if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value))) tally.numericText += 1;
      if (typeof value === 'string' && value.startsWith("'")) tally.leadingApostrophe += 1;
      if (value === '' || value === null) tally.empty += 1;

      expect(outcome.results).toHaveLength(1);
      const result = outcome.results[0];
      expect(result).toStrictEqual({ kind: 'value', value });
      if (result?.kind === 'value') expect(typeOf(result.value)).toBe(typeOf(value));
    };
    const newTally = (): Tally => ({
      types: new Set(),
      targetsSeen: new Set(),
      numericText: 0,
      leadingApostrophe: 0,
      empty: 0,
      runs: 0,
    });

    fc.assert(
      fc.property(arbCase, (c) => {
        checkCase(newTally(), c);
      }),
      { numRuns: 300 },
    );

    const floor = newTally();
    runFixedSample(arbCase, FLOOR_RUNS, (c) => checkCase(floor, c));
    const { types, targetsSeen, numericText, leadingApostrophe, empty, runs } = floor;

    // The echo does not leak into the workbook: the next run with no input reads the load-time cell.
    fc.assert(
      fc.property(fc.constantFrom(...TARGETS), arbValue, (target, value) => {
        engine.run({ inputs: [{ sheet: target.sheet, address: target.address, value }], outputs: [] });
        const after = engine.run({ inputs: [], outputs: [{ sheet: target.sheet, address: target.address }] });
        const expected =
          target.address === 'A1' && target.sheet === 'Sheet1'
            ? { kind: 'value', value: 5 }
            : target.address === 'B1'
              ? { kind: 'value', value: 'x' }
              : target.address === 'C1'
                ? { kind: 'value', value: true }
                : { kind: 'error', code: '#N/A' };
        expect(after.results).toStrictEqual([expected]);
      }),
      { numRuns: 100 },
    );

    // Only the assigned cell echoes. A formula that depends on it is read from the engine.
    fc.assert(
      fc.property(fc.integer({ min: -1000, max: 1000 }), (n) => {
        const outcome = engine.run({
          inputs: [{ sheet: 'Sheet1', address: 'A1', value: n }],
          outputs: [
            { sheet: 'Sheet1', address: 'A1' },
            { sheet: 'Sheet1', address: 'D1' },
          ],
        });
        expect(outcome.results).toStrictEqual([
          { kind: 'value', value: n },
          { kind: 'value', value: n + 1 },
        ]);
      }),
      { numRuns: 100 },
    );

    // The generators reach what the property claims.
    expect(runs).toBeGreaterThanOrEqual(300);
    expect(types).toEqual(new Set(['string', 'number', 'boolean', 'null']));
    expect(targetsSeen.size).toBe(TARGETS.length);
    expect(numericText).toBeGreaterThan(10);
    expect(leadingApostrophe).toBeGreaterThan(10);
    expect(empty).toBeGreaterThan(5);
  }, 120_000);
});
