import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { RejectedItem, ScenarioRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { FormulaEngine } from './FormulaEngine';
import { buildEngine } from './hyperformulaAdapter';
import type { EngineContent, EngineInstance, EngineValue } from './hyperformulaAdapter';
import { ScenarioRejectedError } from './validateRequest';

// Every request goes through the `FormulaEngine` facade (PR #30 review round 1, blocking 4): a
// rejection is the error its `run` throws, a valid request runs, and the engine the facade built is
// read directly to check that no cell changes. It runs through Vitest in the container (headless
// session), not in the IDE.

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}

const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [
    { name: 'Sheet1', visibility: 'visible', cells: [num('A1', 1), num('B1', 2), { address: 'C1', kind: 'formula', formula: 'A1+B1' }] },
    { name: '\u00c9a', visibility: 'visible', cells: [num('A1', 7)] },
  ],
  names: [],
  externalLinks: [],
};

interface Loaded {
  facade: FormulaEngine;
  engine: EngineInstance;
}
const engines: EngineInstance[] = [];
function load(): Loaded {
  let built: EngineInstance | undefined;
  const facade = new FormulaEngine({
    build: (sheets, config, names) => {
      built = buildEngine(sheets, config, names);
      engines.push(built);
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
function rejectionOf(request: ScenarioRequest, loaded: Loaded): ScenarioRejection | null {
  try {
    loaded.facade.run(request);
  } catch (error) {
    if (error instanceof ScenarioRejectedError) return error.rejection;
    throw error;
  }
  return null;
}

function itemsOf(rejection: ScenarioRejection | null): readonly RejectedItem[] {
  return rejection !== null && rejection.code === 'invalid_request' ? rejection.items : [];
}

interface CellState {
  serialized: EngineContent;
  value: EngineValue;
}
function snapshot(loaded: Loaded): CellState[] {
  const states: CellState[] = [];
  for (const name of ['Sheet1', '\u00c9a']) {
    const sheet = loaded.engine.sheetId(name);
    if (sheet === undefined) throw new Error('sheet missing');
    for (let row = 0; row < 5; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        const address = { sheet, row, col };
        states.push({ serialized: loaded.engine.cellSerialized(address), value: loaded.engine.cellValue(address) });
      }
    }
  }
  return states;
}

// Cells the generators name: letters, row. Z99 is empty, C1 is a formula.
const CELLS: readonly { letters: string; row: number }[] = [
  { letters: 'A', row: 1 },
  { letters: 'B', row: 1 },
  { letters: 'Z', row: 99 },
  { letters: 'AB', row: 7 },
];
const INVALID_ADDRESSES: readonly string[] = ['A01', 'A1:B2', '', 'A0', 'a001'];
const SHEET_SPELLINGS: readonly string[] = [
  'Sheet1', 'sheet1', 'SHEET1', 'sHeEt1',
  '\u00c9a', '\u00e9a', '\u00c9A', '\u00e9A',
  'Nope', 'nope', 'NOPE', '\u00c9x', '\u00e9x', '\u00c9X',
];
const NOT_TEXT: readonly unknown[] = [1, null, undefined, {}, []];

function spell(cell: { letters: string; row: number }, lower: boolean, dc: boolean, dr: boolean): string {
  return `${dc ? '$' : ''}${lower ? cell.letters.toLowerCase() : cell.letters}${dr ? '$' : ''}${cell.row}`;
}

const arbValidAddress: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...CELLS), fc.boolean(), fc.boolean(), fc.boolean())
  .map(([cell, lower, dc, dr]) => spell(cell, lower, dc, dr));

const arbSheet: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom(...SHEET_SPELLINGS) },
  { weight: 1, arbitrary: fc.constantFrom(...NOT_TEXT) },
);
const arbAddress: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 8, arbitrary: arbValidAddress },
  { weight: 2, arbitrary: fc.constantFrom(...INVALID_ADDRESSES) },
);
const arbFinite = fc.double({ noNaN: true, noDefaultInfinity: true });

interface Item {
  sheet: unknown;
  address: unknown;
  value: number;
}
const arbItem: fc.Arbitrary<Item> = fc.record({ sheet: arbSheet, address: arbAddress, value: arbFinite });

// Several assignments to one cell in different spellings, mixed with noise.
const arbRepeated: fc.Arbitrary<Item[]> = fc
  .tuple(
    fc.constantFrom('Sheet1', '\u00c9a', 'Nope', '\u00c9x'),
    fc.constantFrom(...CELLS),
    fc.array(fc.tuple(fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean()), { minLength: 3, maxLength: 5 }),
    fc.array(arbItem, { maxLength: 3 }),
  )
  .map(([sheet, cell, spellings, noise]) => {
    const repeated = spellings.map(([sheetUpper, lower, dc, dr], i) => ({
      sheet: i % 2 === 0 ? sheet : sheetUpper ? sheet.toUpperCase() : sheet.toLowerCase(),
      address: spell(cell, lower, dc, dr),
      value: i,
    }));
    return [...noise.slice(0, 1), ...repeated, ...noise.slice(1)];
  });

function request(inputs: readonly Item[], outputs: readonly { sheet: unknown; address: unknown }[]): ScenarioRequest {
  return { inputs, outputs } as unknown as ScenarioRequest;
}

// Reference, written from 8.7 alone: the normalized form is the lower-cased sheet and the upper
// case address without dollar signs, and only for a text sheet and a valid address.
function normalForm(sheet: unknown, address: unknown): string | null {
  if (typeof sheet !== 'string' || typeof address !== 'string') return null;
  const match = /^\$?([A-Za-z]{1,3})\$?([1-9][0-9]*)$/.exec(address);
  if (match === null) return null;
  return `${sheet.toLowerCase()}!${(match[1] ?? '').toUpperCase()}${match[2] ?? ''}`;
}

// Position (1-based) of the first assignment for each assignment that is a later one, by group.
function expectedFirsts(inputs: readonly Item[]): (number | undefined)[] {
  const groups = new Map<string, number[]>();
  inputs.forEach((input, index) => {
    const key = normalForm(input.sheet, input.address);
    if (key === null) return;
    groups.set(key, [...(groups.get(key) ?? []), index + 1]);
  });
  const firsts: (number | undefined)[] = inputs.map(() => undefined);
  for (const positions of groups.values()) {
    const [first, ...later] = positions;
    for (const position of later) firsts[position - 1] = first;
  }
  return firsts;
}

describe('duplicate assignments', () => {
  // Feature: workbook-import-formula-runner, Property 30: Duplicate assignments are listed one by one, whatever the spelling
  it('Feature: workbook-import-formula-runner, Property 30: Duplicate assignments are listed one by one, whatever the spelling', () => {
    const loaded = load();
    const before = snapshot(loaded);
    let duplicates = 0;
    let largestGroup = 0;
    let accentDuplicates = 0;
    let unknownSheetDuplicates = 0;
    let invalidNextToValid = 0;
    let nonTextSameAddress = 0;

    // 1. Each assignment after the first has the reason and the right first position; the first, and
    // any item with no normalized form, has neither.
    fc.assert(
      fc.property(
        fc.oneof(fc.array(arbItem, { maxLength: 8 }), arbRepeated),
        fc.array(fc.record({ sheet: arbSheet, address: arbAddress }), { maxLength: 3 }),
        (inputs, outputs) => {
          const firsts = expectedFirsts(inputs);
          const rejection = rejectionOf(request(inputs, outputs), loaded);
          // No cell changes, whether the request was rejected or ran (task 17.3).
          expect(snapshot(loaded)).toEqual(before);
          const items = itemsOf(rejection);
          const sizes = new Map<string, number>();
          inputs.forEach((input, index) => {
            const key = normalForm(input.sheet, input.address);
            if (key !== null) sizes.set(key, (sizes.get(key) ?? 0) + 1);
            const position = index + 1;
            const item = items.find((candidate) => candidate.list === 'inputs' && candidate.position === position);
            const first = firsts[index];
            if (first === undefined) {
              expect(item === undefined ? false : item.reasons.includes('duplicate_assignment')).toBe(false);
              expect(item === undefined ? undefined : item.firstPosition).toBeUndefined();
              return;
            }
            duplicates += 1;
            if (typeof input.sheet === 'string' && /[\u00c9\u00e9]a/i.test(input.sheet)) accentDuplicates += 1;
            if (typeof input.sheet === 'string' && /^n|^.x$/i.test(input.sheet)) unknownSheetDuplicates += 1;
            if (item === undefined) throw new Error('duplicate not listed');
            expect(item.reasons.includes('duplicate_assignment')).toBe(true);
            expect(item.firstPosition).toBe(first);
            expect(item.position).toBe(position);
            expect(item.requestPosition).toBe(position);
            expect(item.sheet).toBe(input.sheet);
            expect(item.address).toBe(input.address);
          });
          largestGroup = Math.max(largestGroup, ...sizes.values(), 0);
          // An invalid address next to a valid spelling of the same text-free cell is not a duplicate.
          inputs.forEach((input, index) => {
            if (typeof input.address === 'string' && /^[a-z]+0[0-9]*$/i.test(input.address) && inputs.some((o) => o.address === 'A1')) {
              invalidNextToValid += 1;
              const item = items.find((c) => c.list === 'inputs' && c.position === index + 1);
              expect(item === undefined ? [] : item.reasons).not.toContain('duplicate_assignment');
            }
          });
          // Non-text sheet values with the same address are never duplicates of each other.
          const nonText = inputs.filter((input) => typeof input.sheet !== 'string');
          if (nonText.length >= 2) nonTextSameAddress += 1;
          for (const out of items.filter((candidate) => candidate.list === 'outputs')) {
            expect(out.reasons).not.toContain('duplicate_assignment');
          }
          if (firsts.some((first) => first !== undefined)) {
            expect(rejection === null ? 'none' : rejection.code).toBe('invalid_request');
          }
        },
      ),
      { numRuns: 400 },
    );
    expect(duplicates).toBeGreaterThan(0);
    expect(largestGroup).toBeGreaterThanOrEqual(3);
    expect(accentDuplicates).toBeGreaterThan(0);
    expect(unknownSheetDuplicates).toBeGreaterThan(0);
    expect(nonTextSameAddress).toBeGreaterThan(0);
    expect(invalidNextToValid).toBeGreaterThan(0);

    // 2. Named examples: A01 next to A1, a first that is itself invalid, and the same non-text sheet
    // with one address.
    const a01 = itemsOf(
      rejectionOf(
        request(
          [
            { sheet: 'Sheet1', address: 'A1', value: 1 },
            { sheet: 'Sheet1', address: 'A01', value: 1 },
          ],
          [],
        ),
        loaded,
      ),
    );
    expect(a01).toEqual([
      { list: 'inputs', position: 2, requestPosition: 2, sheet: 'Sheet1', address: 'A01', reasons: ['invalid_address'] },
    ]);
    const unknownTwice = itemsOf(
      rejectionOf(
        request(
          [
            { sheet: 'Nope', address: 'A1', value: 1 },
            { sheet: 'nope', address: '$a$1', value: 2 },
          ],
          [],
        ),
        loaded,
      ),
    );
    expect(unknownTwice).toEqual([
      { list: 'inputs', position: 1, requestPosition: 1, sheet: 'Nope', address: 'A1', reasons: ['unknown_sheet'] },
      {
        list: 'inputs',
        position: 2,
        requestPosition: 2,
        sheet: 'nope',
        address: '$a$1',
        reasons: ['unknown_sheet', 'duplicate_assignment'],
        firstPosition: 1,
      },
    ]);
    const nonTextTwice = itemsOf(
      rejectionOf(
        request(
          [
            { sheet: 1, address: 'A1', value: 1 },
            { sheet: 1, address: 'A1', value: 2 },
          ],
          [],
        ),
        loaded,
      ),
    );
    expect(nonTextTwice.map((item) => item.reasons)).toEqual([['unknown_sheet'], ['unknown_sheet']]);
    expect(nonTextTwice.map((item) => item.sheet)).toEqual(['sheet 1 is a number', 'sheet 2 is a number']);

    // 3. Inputs naming pairwise different cells never give the reason, however they are spelled.
    let distinctRuns = 0;
    fc.assert(
      fc.property(
        fc.uniqueArray(
          fc.tuple(
            fc.integer({ min: 0, max: 7 }),
            fc.constantFrom(...SHEET_SPELLINGS.slice(0, 8)),
            fc.boolean(),
            fc.boolean(),
            fc.boolean(),
          ),
          { selector: (entry) => entry[0], minLength: 2, maxLength: 8 },
        ),
        (entries) => {
          // Cell index 0..3 on Sheet1, 4..7 on the accented sheet: eight different cells.
          const inputs: Item[] = entries.map(([index, spelling, lower, dc, dr]) => {
            const sheet = index < 4 ? 'Sheet1' : '\u00c9a';
            return {
              sheet: spelling.toLowerCase() === sheet.toLowerCase() ? spelling : sheet,
              address: spell(CELLS[index % 4] ?? { letters: 'A', row: 1 }, lower, dc, dr),
              value: index,
            };
          });
          distinctRuns += 1;
          for (const item of itemsOf(rejectionOf(request(inputs, []), loaded))) {
            expect(item.reasons).not.toContain('duplicate_assignment');
            expect(item.firstPosition).toBeUndefined();
          }
        },
      ),
      { numRuns: 200 },
    );
    expect(distinctRuns).toBeGreaterThan(0);

    // 4. A repeated Output_Cell is never rejected for repeating, also when an input names it.
    let repeatedOutputs = 0;
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.constantFrom('Sheet1', 'SHEET1', 'sheet1'), fc.boolean(), fc.boolean(), fc.boolean(), fc.boolean()), {
          minLength: 2,
          maxLength: 6,
        }),
        (spellings) => {
          const outputs = spellings.map(([sheet, lower, dc, dr]) => ({ sheet, address: spell({ letters: 'A', row: 1 }, lower, dc, dr) }));
          repeatedOutputs += outputs.length;
          expect(rejectionOf(request([{ sheet: 'Sheet1', address: 'A1', value: 3 }], outputs), loaded)).toBeNull();
          expect(rejectionOf(request([], outputs), loaded)).toBeNull();
        },
      ),
      { numRuns: 100 },
    );
    expect(repeatedOutputs).toBeGreaterThan(0);

    // 5. No cell value changed through any of the above.
    expect(snapshot(loaded)).toEqual(before);
  });
});
