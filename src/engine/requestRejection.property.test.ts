import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemReasonCode, ScenarioRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbRequest, arbValidRequest } from '../testing/arbRequest';
import type { RequestWorld } from '../testing/arbRequest';
import { referenceValidation } from '../testing/referenceValidation';
import type { ReferenceWorld } from '../testing/referenceValidation';
import type { EngineContent, EngineValue } from './hyperformulaAdapter';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';
import { ScenarioRejectedError, validateRequest } from './validateRequest';

// Limit: the FormulaEngine facade (task 17.5) and runScenario (task 17.4) do not exist yet. This
// test drives `validateRequest` against a loaded workbook, which is what the facade's `run` calls
// first. "A later valid run returns the same results" is checked here as "a later valid request is
// still accepted and every cell is unchanged"; the comparison of run results waits for task 17.4.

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

const loadedList: LoadedWorkbook[] = [];
function load(): LoadedWorkbook {
  const loaded = loadWorkbook(MODEL);
  loadedList.push(loaded);
  return loaded;
}
afterEach(() => {
  for (const loaded of loadedList.splice(0)) loaded.engine.destroy();
});

function rejectionOf(request: ScenarioRequest, loaded: LoadedWorkbook | undefined): ScenarioRejection | null {
  try {
    validateRequest(request, loaded);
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
function snapshot(loaded: LoadedWorkbook): CellState[] {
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
  it('rejects an invalid request once, lists every invalid item with every reason, and changes nothing', () => {
    const loaded = load();
    const before = snapshot(loaded);
    const seen = new Set<ItemReasonCode>();
    let rejected = 0;
    let accepted = 0;
    let outputItems = 0;

    // 1. The rejection equals the separately written reference, is the only one, and keeps the
    // shape: items in request order, each once, with positions and the sheet and address as written.
    fc.assert(
      fc.property(fc.oneof(arbRequest(WORLD), arbValidRequest(WORLD)), (request) => {
        const expected = referenceValidation(request, REFERENCE_WORLD);
        const actual = rejectionOf(request, loaded);
        expect(actual).toEqual(expected);
        if (actual === null) {
          accepted += 1;
          return;
        }
        if (actual.code !== 'invalid_request') throw new Error('unexpected rejection code');
        rejected += 1;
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
          for (const reason of item.reasons) seen.add(reason);
          if (item.list === 'outputs') {
            outputItems += 1;
            // An Output_Cell can only fail 8.1 and 8.2.
            for (const reason of item.reasons) expect(['unknown_sheet', 'invalid_address']).toContain(reason);
          }
          if (item.reasons.includes('duplicate_assignment')) {
            expect(item.firstPosition).toBeLessThan(item.position);
          } else {
            expect(item.firstPosition).toBeUndefined();
          }
        }
      }),
      { numRuns: 300 },
    );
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
        recasedRuns += request.inputs.length + request.outputs.length;
        expect(rejectionOf(recased(request, upper), loaded)).toBeNull();
      }),
      { numRuns: 200 },
    );
    expect(recasedRuns).toBeGreaterThan(0);

    // 3. With no workbook, any request gives no_workbook with no entries.
    fc.assert(
      fc.property(arbRequest(WORLD), (request) => {
        expect(rejectionOf(request, undefined)).toEqual({ code: 'no_workbook' });
      }),
      { numRuns: 100 },
    );

    // 4. After any number of rejections, every cell is unchanged and a valid request is still
    // accepted.
    fc.assert(
      fc.property(arbRequest(WORLD), arbValidRequest(WORLD), (bad, good) => {
        rejectionOf(bad, loaded);
        expect(snapshot(loaded)).toEqual(before);
        expect(rejectionOf(good, loaded)).toBeNull();
        expect(snapshot(loaded)).toEqual(before);
      }),
      { numRuns: 100 },
    );
  });
});
