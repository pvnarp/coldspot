import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemReasonCode, ScenarioRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbRequest, arbValidRequest } from '../testing/arbRequest';
import type { RequestWorld } from '../testing/arbRequest';
import { referenceValidation } from '../testing/referenceValidation';
import type { ReferenceWorld } from '../testing/referenceValidation';
import { FormulaEngine } from './FormulaEngine';
import { buildEngine } from './hyperformulaAdapter';
import type { EngineContent, EngineInstance, EngineValue } from './hyperformulaAdapter';
import { ScenarioRejectedError } from './validateRequest';
import { runFixedSample } from '../testing/fixedSample';

// Every request goes through the `FormulaEngine` facade, as task 17.2 says (PR #30 review round 1,
// blocking 4): a rejection is the error its `run` throws, and the engine the facade built is read
// directly for the cell snapshot. A valid request runs, and its results are compared before and
// after rejections.

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function f(address: string, formula: string, arrayRange?: string): CellModel {
  return arrayRange === undefined
    ? { address, kind: 'formula', formula }
    : { address, kind: 'formula', formula, arrayRange };
}

const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [
        num('A1', 1),
        { address: 'B1', kind: 'constant', value: { type: 'text', value: '' } },
        f('C1', 'A1+1'),
        f('D1', 'A1*2', 'D1:D2'),
        f('A2', 'A1+1'),
      ],
    },
    { name: 'Hidden', visibility: 'hidden', cells: [num('A1', 5)] },
    { name: '\u00c9a', visibility: 'visible', cells: [num('A1', 7)] },
  ],
  names: [],
  externalLinks: [],
};

const WORLD: RequestWorld = {
  sheetNames: ['Sheet1', 'Hidden', '\u00c9a'],
  cells: [
    { sheet: 'Sheet1', address: 'A1', kind: 'constant' },
    { sheet: 'Sheet1', address: 'B1', kind: 'constant' },
    { sheet: 'Sheet1', address: 'C1', kind: 'formula' },
    { sheet: 'Sheet1', address: 'D1', kind: 'formula' },
    { sheet: 'Sheet1', address: 'D2', kind: 'formula' },
    { sheet: 'Sheet1', address: 'A2', kind: 'formula' },
    { sheet: 'Hidden', address: 'A1', kind: 'constant' },
    { sheet: '\u00c9a', address: 'A1', kind: 'constant' },
  ],
};

const REFERENCE_WORLD: ReferenceWorld = {
  sheetKeys: new Set(WORLD.sheetNames.map((name) => name.toLowerCase())),
  kindAt: (sheetKey, address) =>
    WORLD.cells.find((cell) => cell.sheet.toLowerCase() === sheetKey && cell.address === address)?.kind,
};

interface Loaded {
  facade: FormulaEngine;
  engine: EngineInstance;
}
const engines: EngineInstance[] = [];
// Calls to `setCells` on the engines this file builds, so a rejected request can be shown to write
// nothing at all, not only to leave the cells as they were (PR #30 review round 2, should fix 3).
const writes = { count: 0 };
function load(): Loaded {
  let built: EngineInstance | undefined;
  const facade = new FormulaEngine({
    build: (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      engines.push(real);
      built = {
        ...real,
        setCells: (cells) => {
          writes.count += 1;
          real.setCells(cells);
        },
      };
      return built;
    },
  });
  expect(facade.load(MODEL).status).toBe('loaded');
  if (built === undefined) throw new Error('no engine built');
  return { facade, engine: built };
}
afterEach(() => {
  for (const engine of engines.splice(0)) engine.destroy();
});

// The rejection that `run` throws, or null when the request ran.
function rejectionOf(request: ScenarioRequest, facade: FormulaEngine): ScenarioRejection | null {
  try {
    facade.run(request);
  } catch (error) {
    if (error instanceof ScenarioRejectedError) return error.rejection;
    throw error;
  }
  return null;
}

interface CellState {
  serialized: EngineContent;
  value: EngineValue;
}

// Every cell in a block that covers all listed cells and some empty ones, on every sheet.
function snapshot(loaded: Loaded): CellState[] {
  const states: CellState[] = [];
  for (const name of WORLD.sheetNames) {
    const sheet = loaded.engine.sheetId(name);
    if (sheet === undefined) throw new Error('sheet missing');
    for (let row = 0; row < 4; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        const address = { sheet, row, col };
        states.push({ serialized: loaded.engine.cellSerialized(address), value: loaded.engine.cellValue(address) });
      }
    }
  }
  return states;
}

// Same sheet, other letter case.
function recased(request: ScenarioRequest, upper: boolean): ScenarioRequest {
  const change = (sheet: string): string => (upper ? sheet.toUpperCase() : sheet.toLowerCase());
  return {
    inputs: request.inputs.map((input) => ({ ...input, sheet: change(input.sheet) })),
    outputs: request.outputs.map((output) => ({ ...output, sheet: change(output.sheet) })),
  };
}

describe('request rejection', () => {
  // Feature: workbook-import-formula-runner, Property 14: Invalid requests are rejected once, with every failed check listed for each invalid item, and change nothing
  it('Feature: workbook-import-formula-runner, Property 14: Invalid requests are rejected once, with every failed check listed for each invalid item, and change nothing', () => {
    const loaded = load();
    const { facade } = loaded;
    const before = snapshot(loaded);

    // Coverage floors are counted over fixed-seed samples of the same generators, so they do not
    // depend on the run's seed (task 18.3). They run through fast-check, so a failure there is
    // shrunk (PR #31 review round 1, should fix 3). The random cases below still run every check.
    const arbAny = fc.oneof(arbRequest(WORLD), arbValidRequest(WORLD));
    const arbMixed = fc.tuple(
      arbValidRequest(WORLD).filter((request) => request.inputs.length > 0),
      fc.constantFrom({ sheet: 'Nope', address: 'A1' }, { sheet: 'Sheet1', address: 'A0' }, { sheet: 'Sheet1', address: 'ZZZZ1' }),
      fc.nat(),
    );

    const seen = new Set<ItemReasonCode>();
    let rejected = 0;
    let accepted = 0;
    let outputItems = 0;

    // 1. The rejection equals the separately written reference, is the only one, and keeps the
    // shape: items in request order, each once, with positions and the sheet and address as written.
    // Counts go to the tally given, so the random cases count into a throwaway one.
    const check1 = (request: ScenarioRequest, tally: { seen: Set<ItemReasonCode>; rejected: number; accepted: number; outputItems: number }): void => {
        const expected = referenceValidation(request, REFERENCE_WORLD);
        const actual = rejectionOf(request, facade);
        expect(actual).toEqual(expected);
        if (actual === null) {
          tally.accepted += 1;
          return;
        }
        if (actual.code !== 'invalid_request') throw new Error('unexpected rejection code');
        tally.rejected += 1;
        const inputCount = request.inputs.length;
        let previous = 0;
        const keys = new Set<string>();
        for (const item of actual.items) {
          const key = `${item.list}#${item.position}`;
          expect(keys.has(key)).toBe(false);
          keys.add(key);
          const requestPosition = item.list === 'inputs' ? item.position : inputCount + item.position;
          expect(item.requestPosition).toBe(requestPosition);
          expect(requestPosition).toBeGreaterThan(previous);
          previous = requestPosition;
          const source = (item.list === 'inputs' ? request.inputs : request.outputs)[item.position - 1];
          if (source === undefined) throw new Error('position outside the request');
          if (typeof source.sheet === 'string') expect(item.sheet).toBe(source.sheet);
          if (typeof source.address === 'string') expect(item.address).toBe(source.address);
          expect(new Set(item.reasons).size).toBe(item.reasons.length);
          for (const reason of item.reasons) tally.seen.add(reason);
          if (item.list === 'outputs') {
            tally.outputItems += 1;
            // An Output_Cell can only fail 8.1 and 8.2.
            for (const reason of item.reasons) expect(['unknown_sheet', 'invalid_address']).toContain(reason);
          }
          if (item.reasons.includes('duplicate_assignment')) {
            expect(item.firstPosition).toBeLessThan(item.position);
          } else {
            expect(item.firstPosition).toBeUndefined();
          }
        }
    };
    fc.assert(
      fc.property(arbAny, (request) => {
        check1(request, { seen: new Set(), rejected: 0, accepted: 0, outputItems: 0 });
      }),
      { numRuns: 300 },
    );
    const floor1 = { seen, rejected, accepted, outputItems };
    runFixedSample(arbAny, 400, (request) => check1(request, floor1));
    rejected = floor1.rejected;
    accepted = floor1.accepted;
    outputItems = floor1.outputItems;
    expect(rejected).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThan(0);
    expect(outputItems).toBeGreaterThan(0);
    for (const reason of [
      'unknown_sheet',
      'invalid_address',
      'formula_cell',
      'invalid_value',
      'duplicate_assignment',
      'empty_cell',
      'non_finite_number',
    ] as const) {
      expect(seen.has(reason)).toBe(true);
    }

    // 2. Sheet names that differ only in letter case are accepted.
    let recasedRuns = 0;
    fc.assert(
      fc.property(arbValidRequest(WORLD), fc.boolean(), (request, upper) => {
        expect(rejectionOf(recased(request, upper), facade)).toBeNull();
      }),
      { numRuns: 200 },
    );
    runFixedSample(fc.tuple(arbValidRequest(WORLD), fc.boolean()), 100, ([request, upper]) => {
      recasedRuns += request.inputs.length + request.outputs.length;
      expect(rejectionOf(recased(request, upper), facade)).toBeNull();
    });
    expect(recasedRuns).toBeGreaterThan(0);

    // 3. With no workbook, any request gives no_workbook with no entries.
    fc.assert(
      fc.property(arbRequest(WORLD), (request) => {
        expect(rejectionOf(request, new FormulaEngine())).toEqual({ code: 'no_workbook' });
      }),
      { numRuns: 100 },
    );

    // 4. After any number of rejections, every cell is unchanged and a valid run returns the same
    // results as the same run before them.
    fc.assert(
      fc.property(arbRequest(WORLD), arbValidRequest(WORLD), (bad, good) => {
        const baseline = facade.run(good).results;
        expect(snapshot(loaded)).toEqual(before);
        rejectionOf(bad, facade);
        expect(snapshot(loaded)).toEqual(before);
        expect(facade.run(good).results).toEqual(baseline);
        expect(snapshot(loaded)).toEqual(before);
      }),
      { numRuns: 100 },
    );

    // 5. A request whose inputs are all valid and whose one bad item is an output is rejected
    // before any write (8.6): no call to setCells at all, so a write followed by a rollback fails.
    let mixed = 0;
    const check5 = ([good, badOutput, at]: [ScenarioRequest, { sheet: string; address: string }, number]): void => {
      const outputs = [...good.outputs];
      outputs.splice(at % (outputs.length + 1), 0, badOutput);
      const request: ScenarioRequest = { inputs: good.inputs, outputs };
      const writesBefore = writes.count;
      const rejection = rejectionOf(request, facade);
      expect(rejection).not.toBeNull();
      expect(rejection).toEqual(referenceValidation(request, REFERENCE_WORLD));
      expect(writes.count).toBe(writesBefore);
      expect(snapshot(loaded)).toEqual(before);
    };
    fc.assert(
      fc.property(arbMixed, (c) => {
        check5(c);
      }),
      { numRuns: 100 },
    );
    runFixedSample(arbMixed, 100, (c) => {
      check5(c);
      mixed += 1;
    });
    expect(mixed).toBeGreaterThanOrEqual(100);
  });
});
