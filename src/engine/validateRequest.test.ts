import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { ItemReasonCode, RejectedItem, ScenarioRejection } from '../model/rejections';
import { describeRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import { arbRequest, arbValidRequest } from '../testing/arbRequest';
import type { RequestWorld } from '../testing/arbRequest';
import { referenceValidation } from '../testing/referenceValidation';
import type { ReferenceWorld } from '../testing/referenceValidation';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';
import { ScenarioRejectedError, validateRequest } from './validateRequest';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function text(address: string, value: string): CellModel {
  return { address, kind: 'constant', value: { type: 'text', value } };
}
function f(address: string, formula: string, arrayRange?: string): CellModel {
  return arrayRange === undefined
    ? { address, kind: 'formula', formula }
    : { address, kind: 'formula', formula, arrayRange };
}

// Sheet1 holds constants at A1 (number) and B1 (zero-length text), formulas at A2 and C1, and an
// annotated array range D1:D2. Hidden holds one constant. The sheet "\u00c9a" has a non-ASCII name.
const MODEL: WorkbookModel = {
  fileName: 'x.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible',
      cells: [num('A1', 1), text('B1', ''), f('C1', 'A1+1'), f('D1', 'A1*2', 'D1:D2'), f('A2', 'A1+1')],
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

// The rejection that `validateRequest` throws, or null when it does not throw.
function rejectionOf(request: unknown, loaded: LoadedWorkbook | undefined): ScenarioRejection | null {
  try {
    validateRequest(request as ScenarioRequest, loaded);
  } catch (error) {
    if (error instanceof ScenarioRejectedError) return error.rejection;
    throw error;
  }
  return null;
}

function req(inputs: unknown[], outputs: unknown[] = []): unknown {
  return { inputs, outputs };
}

function items(rejection: ScenarioRejection | null): RejectedItem[] {
  if (rejection === null || rejection.code !== 'invalid_request') throw new Error('expected invalid_request');
  return rejection.items;
}

function summary(rejection: ScenarioRejection | null): [string, number, ItemReasonCode[], number | undefined][] {
  return items(rejection).map((item) => [item.list, item.position, item.reasons, item.firstPosition]);
}

describe('validateRequest: examples from the design', () => {
  it('lists an unknown sheet, an input on a formula cell, a duplicate and an invalid output in request order', () => {
    const rejection = rejectionOf(
      req(
        [
          { sheet: 'Nope', address: 'A1', value: 1 },
          { sheet: 'Sheet1', address: 'C1', value: 1 },
          { sheet: 'Sheet1', address: 'A1', value: 1 },
          { sheet: 'Sheet1', address: 'A1', value: 2 },
        ],
        [{ sheet: 'Sheet1', address: 'A1' }, { sheet: 'Sheet1', address: 'A01' }],
      ),
      load(),
    );
    expect(rejection).toEqual({
      code: 'invalid_request',
      items: [
        {
          list: 'inputs',
          position: 1,
          requestPosition: 1,
          sheet: 'Nope',
          address: 'A1',
          reasons: ['unknown_sheet'],
        },
        {
          list: 'inputs',
          position: 2,
          requestPosition: 2,
          sheet: 'Sheet1',
          address: 'C1',
          reasons: ['formula_cell'],
        },
        {
          list: 'inputs',
          position: 4,
          requestPosition: 4,
          sheet: 'Sheet1',
          address: 'A1',
          reasons: ['duplicate_assignment'],
          firstPosition: 3,
        },
        {
          list: 'outputs',
          position: 2,
          requestPosition: 6,
          sheet: 'Sheet1',
          address: 'A01',
          reasons: ['invalid_address'],
        },
      ],
    });
  });

  it('gives A1:B2 on an unknown sheet unknown_sheet and invalid_address', () => {
    const rejection = rejectionOf(req([{ sheet: 'Nope', address: 'A1:B2', value: 1 }]), load());
    expect(summary(rejection)).toEqual([['inputs', 1, ['unknown_sheet', 'invalid_address'], undefined]]);
  });

  it('gives a formula cell with an object value formula_cell then invalid_value', () => {
    const rejection = rejectionOf(req([{ sheet: 'Sheet1', address: 'C1', value: {} }]), load());
    expect(summary(rejection)).toEqual([['inputs', 1, ['formula_cell', 'invalid_value'], undefined]]);
  });

  it('gives a formula cell with a second assignment carrying NaN the reasons of the design', () => {
    const rejection = rejectionOf(
      req([
        { sheet: 'Sheet1', address: 'C1', value: 1 },
        { sheet: 'Sheet1', address: 'C1', value: NaN },
      ]),
      load(),
    );
    expect(summary(rejection)).toEqual([
      ['inputs', 1, ['formula_cell'], undefined],
      ['inputs', 2, ['formula_cell', 'duplicate_assignment', 'non_finite_number'], 1],
    ]);
  });

  it('gives an empty cell with Infinity empty_cell and non_finite_number, not invalid_value', () => {
    const rejection = rejectionOf(req([{ sheet: 'Sheet1', address: 'H8', value: Infinity }]), load());
    expect(summary(rejection)).toEqual([['inputs', 1, ['empty_cell', 'non_finite_number'], undefined]]);
  });

  it('treats Nope!A1 and nope!$a$1 as duplicates', () => {
    const rejection = rejectionOf(
      req([
        { sheet: 'Nope', address: 'A1', value: 1 },
        { sheet: 'nope', address: '$a$1', value: 1 },
      ]),
      load(),
    );
    expect(summary(rejection)).toEqual([
      ['inputs', 1, ['unknown_sheet'], undefined],
      ['inputs', 2, ['unknown_sheet', 'duplicate_assignment'], 1],
    ]);
  });

  it('does not treat A01 after A1 as a duplicate: the second is invalid_address only', () => {
    const rejection = rejectionOf(
      req([
        { sheet: 'Sheet1', address: 'A1', value: 1 },
        { sheet: 'Sheet1', address: 'A01', value: 1 },
      ]),
      load(),
    );
    expect(summary(rejection)).toEqual([['inputs', 2, ['invalid_address'], undefined]]);
  });

  it('gives A01 on an unknown sheet both reasons', () => {
    const rejection = rejectionOf(req([{ sheet: 'Nope', address: 'A01', value: 1 }]), load());
    expect(summary(rejection)).toEqual([['inputs', 1, ['unknown_sheet', 'invalid_address'], undefined]]);
  });

  it('lists two duplicate entries for one cell spelled three ways, with first position 1', () => {
    const rejection = rejectionOf(
      req([
        { sheet: 'Sheet1', address: 'A1', value: 1 },
        { sheet: 'sheet1', address: '$a$1', value: 2 },
        { sheet: 'SHEET1', address: 'A$1', value: 3 },
      ]),
      load(),
    );
    expect(items(rejection)).toEqual([
      {
        list: 'inputs',
        position: 2,
        requestPosition: 2,
        sheet: 'sheet1',
        address: '$a$1',
        reasons: ['duplicate_assignment'],
        firstPosition: 1,
      },
      {
        list: 'inputs',
        position: 3,
        requestPosition: 3,
        sheet: 'SHEET1',
        address: 'A$1',
        reasons: ['duplicate_assignment'],
        firstPosition: 1,
      },
    ]);
  });

  it('compares sheet names by toLowerCase, so \u00c9a and \u00e9a are one sheet and duplicates', () => {
    const rejection = rejectionOf(
      req([
        { sheet: '\u00c9a', address: 'A1', value: 1 },
        { sheet: '\u00e9a', address: 'a1', value: 1 },
      ]),
      load(),
    );
    expect(summary(rejection)).toEqual([['inputs', 2, ['duplicate_assignment'], 1]]);
  });

  it('returns no_workbook with no entries when no workbook is loaded', () => {
    const rejection = rejectionOf(req([{ sheet: 'Sheet1', address: 'A1', value: 1 }]), undefined);
    expect(rejection).toEqual({ code: 'no_workbook' });
    expect(describeRejection(rejection as ScenarioRejection)).toEqual(['No workbook is loaded.']);
  });

  it('rejects a cell beyond the used range as an empty cell, and accepts a zero-length text constant', () => {
    const loaded = load();
    expect(summary(rejectionOf(req([{ sheet: 'Sheet1', address: 'XFD1048576', value: 1 }]), loaded))).toEqual([
      ['inputs', 1, ['empty_cell'], undefined],
    ]);
    expect(rejectionOf(req([{ sheet: 'Sheet1', address: 'B1', value: 'x' }]), loaded)).toBeNull();
    expect(rejectionOf(req([{ sheet: 'Hidden', address: 'A1', value: null }]), loaded)).toBeNull();
  });

  it('reads every cell of an annotated array range as a formula cell', () => {
    const rejection = rejectionOf(req([{ sheet: 'Sheet1', address: 'D2', value: 1 }]), load());
    expect(summary(rejection)).toEqual([['inputs', 1, ['formula_cell'], undefined]]);
  });

  it('names a sheet value that is not text as sheet N is a TYPE, with N the position in the whole request', () => {
    const loaded = load();
    const a = items(rejectionOf(req([{ sheet: 1, address: 'A1', value: 1 }]), loaded));
    expect(a[0]?.sheet).toBe('sheet 1 is a number');
    expect(a[0]?.reasons).toEqual(['unknown_sheet']);

    const b = items(
      rejectionOf(
        req([
          { sheet: 'Sheet1', address: 'A1', value: 1 },
          { sheet: 'Sheet1', address: 'B1', value: 1 },
          { sheet: {}, address: 'A1', value: 1 },
        ]),
        loaded,
      ),
    );
    expect(b.map((item) => item.sheet)).toEqual(['sheet 3 is an object']);

    const c = items(rejectionOf(req([{ sheet: undefined, address: 'A1', value: 1 }]), loaded));
    expect(c[0]?.sheet).toBe('sheet 1 is an undefined');

    const d = items(rejectionOf(req([{ sheet: null, address: 'A1', value: 1 }]), loaded));
    expect(d[0]?.sheet).toBe('sheet 1 is null');

    const e = items(
      rejectionOf(
        req(
          [
            { sheet: 'Sheet1', address: 'A1', value: 1 },
            { sheet: 'Sheet1', address: 'B1', value: 1 },
          ],
          [{ sheet: null, address: 'A1' }],
        ),
        loaded,
      ),
    );
    expect(e[0]?.sheet).toBe('sheet 3 is null');
    expect(e[0]?.list).toBe('outputs');
    expect(e[0]?.position).toBe(1);
    expect(e[0]?.requestPosition).toBe(3);

    const g = items(rejectionOf(req([], [{ sheet: 'Sheet1', address: 'A1' }, { sheet: [], address: 'A1' }]), loaded));
    expect(g[0]?.sheet).toBe('sheet 2 is an array');
  });

  it('does not treat two inputs with the same non-text sheet and address as duplicates', () => {
    const rejection = rejectionOf(
      req([
        { sheet: 1, address: 'A1', value: 1 },
        { sheet: 1, address: 'A1', value: 1 },
      ]),
      load(),
    );
    expect(summary(rejection)).toEqual([
      ['inputs', 1, ['unknown_sheet'], undefined],
      ['inputs', 2, ['unknown_sheet'], undefined],
    ]);
  });

  it('writes an address that is not text as <typeof> and copies no object into the rejection', () => {
    const rejection = rejectionOf(req([{ sheet: 'Sheet1', address: { a: 1 }, value: 1 }]), load());
    expect(items(rejection)[0]?.address).toBe('<object>');
  });

  it('gives NaN and the infinities non_finite_number and not invalid_value, and rejects invalid values', () => {
    const loaded = load();
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(summary(rejectionOf(req([{ sheet: 'Sheet1', address: 'A1', value }]), loaded))).toEqual([
        ['inputs', 1, ['non_finite_number'], undefined],
      ]);
    }
    for (const value of [undefined, {}, [], 10n]) {
      expect(summary(rejectionOf(req([{ sheet: 'Sheet1', address: 'A1', value }]), loaded))).toEqual([
        ['inputs', 1, ['invalid_value'], undefined],
      ]);
    }
  });

  it('accepts repeated outputs, outputs on formula and empty cells, and sheet names in another case', () => {
    const rejection = rejectionOf(
      req(
        [{ sheet: 'sheet1', address: '$a$1', value: 3 }],
        [
          { sheet: 'SHEET1', address: 'C1' },
          { sheet: 'Sheet1', address: 'H8' },
          { sheet: 'Sheet1', address: 'A1' },
          { sheet: 'Sheet1', address: 'A1' },
        ],
      ),
      load(),
    );
    expect(rejection).toBeNull();
  });

  it('does not change the request', () => {
    const request = req(
      [{ sheet: 'Nope', address: 'A01', value: NaN }],
      [{ sheet: 3, address: 'A1' }],
    );
    const before = structuredClone(request);
    rejectionOf(request, load());
    expect(request).toEqual(before);
  });
});

describe('validateRequest: agreement with the separate reference on generated requests', () => {
  // This is a check that the generator and the reference agree with the implementation. It is not
  // Property 14, which task 17.2 writes through the facade.
  it('matches the reference and the generator reaches every reason', () => {
    const loaded = load();
    const seen = new Map<ItemReasonCode, number>();
    let multiReason = 0;
    let rejections = 0;
    let accepted = 0;
    fc.assert(
      fc.property(fc.oneof(arbRequest(WORLD), arbValidRequest(WORLD)), (request) => {
        const expected = referenceValidation(request, REFERENCE_WORLD);
        const actual = rejectionOf(request, loaded);
        expect(actual).toEqual(expected);
        if (expected === null) accepted += 1;
        if (expected?.code === 'invalid_request') {
          rejections += 1;
          for (const item of expected.items) {
            if (item.reasons.length > 1) multiReason += 1;
            for (const reason of item.reasons) seen.set(reason, (seen.get(reason) ?? 0) + 1);
          }
        }
      }),
      { numRuns: 500 },
    );
    const reasons: ItemReasonCode[] = [
      'unknown_sheet',
      'invalid_address',
      'formula_cell',
      'invalid_value',
      'duplicate_assignment',
      'empty_cell',
      'non_finite_number',
    ];
    for (const reason of reasons) expect(seen.get(reason) ?? 0).toBeGreaterThan(0);
    expect(multiReason).toBeGreaterThan(0);
    expect(rejections).toBeGreaterThan(0);
    expect(accepted).toBeGreaterThan(0);
  });

  it('never rejects a valid request from arbValidRequest', () => {
    const loaded = load();
    fc.assert(
      fc.property(arbValidRequest(WORLD), (request) => {
        const rejected = rejectionOf(request, loaded);
        // arbValidRequest may name a formula cell as an input only if the world lists it as a
        // constant, which it does not, so a rejection here is a bug in the generator or the code.
        expect(rejected).toBeNull();
      }),
      { numRuns: 200 },
    );
  });
});
