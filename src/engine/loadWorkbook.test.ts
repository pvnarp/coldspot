import { describe, expect, it } from 'vitest';
import { nameConflictFinding } from '../model/findings';
import type {
  CellModel,
  DefinedNameModel,
  ErrorLiteral,
  SheetModel,
  WorkbookModel,
} from '../model/workbook';
import { loadWorkbook } from './loadWorkbook';
import type { LoadedWorkbook } from './loadWorkbook';

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function text(address: string, value: string): CellModel {
  return { address, kind: 'constant', value: { type: 'text', value } };
}
function err(address: string, code: ErrorLiteral): CellModel {
  return { address, kind: 'constant', value: { type: 'error', code } };
}
function f(address: string, formula: string): CellModel {
  return { address, kind: 'formula', formula };
}
function sheet(name: string, cells: CellModel[]): SheetModel {
  return { name, visibility: 'visible', cells };
}
function model(sheets: SheetModel[], names: DefinedNameModel[] = []): WorkbookModel {
  return { fileName: 'x.xlsx', date1904: false, sheets, names, externalLinks: [] };
}
function value(loaded: LoadedWorkbook, sheetName: string, row: number, col: number): unknown {
  const id = loaded.engine.sheetId(sheetName);
  if (id === undefined) throw new Error('no sheet');
  return loaded.engine.cellValue({ sheet: id, row, col });
}

describe('loadWorkbook: bare TRUE and FALSE', () => {
  it('evaluates bare TRUE and FALSE as booleans in operands and function arguments', () => {
    const loaded = loadWorkbook(
      model([
        sheet('S', [
          num('A1', 1),
          num('A2', 2),
          num('A3', 3),
          num('B1', 10),
          num('B2', 20),
          num('B3', 30),
          f('D1', 'TRUE'),
          f('D2', 'false'),
          f('D3', 'IF(TRUE,1,2)'),
          f('D4', 'AND(TRUE,false)'),
          f('D5', 'MATCH(2,A1:A3,FALSE)'),
          f('D6', 'VLOOKUP(2,A1:B3,2,false)'),
        ]),
      ]),
    );
    expect([0, 1, 2, 3, 4, 5].map((r) => value(loaded, 'S', r, 3))).toEqual([
      true,
      false,
      1,
      false,
      2,
      20,
    ]);
  });
});

describe('loadWorkbook: workbook names TRUE and FALSE (6.3)', () => {
  it('skips the definitions, reports each, and keeps the built-in values in dependents', () => {
    const cells = [f('A1', 'TRUE'), f('A2', 'IF(TRUE,1,2)'), f('A3', 'A1'), f('A4', 'NOT(FALSE)')];
    const loaded = loadWorkbook(
      model(
        [sheet('S', cells)],
        [
          { name: 'TRUE', scope: null, reference: '0' },
          { name: 'false', scope: 'S', reference: '1' },
        ],
      ),
    );
    expect([0, 1, 2, 3].map((r) => value(loaded, 'S', r, 0))).toEqual([true, 1, true, true]);
    expect(loaded.findings).toEqual([nameConflictFinding('TRUE', null), nameConflictFinding('FALSE', 'S')]);
    expect(loaded.names).toEqual([]);
  });
});

describe('loadWorkbook: constants', () => {
  it('reads text back unchanged, including text that looks like other things', () => {
    const texts = ['123', '007', 'TRUE', '=1+1', '1/2/2020', '#N/A', '', "'lead"];
    const loaded = loadWorkbook(model([sheet('S', texts.map((t, i) => text('A' + String(i + 1), t)))]));
    expect(texts.map((_, i) => value(loaded, 'S', i, 0))).toEqual(texts);
  });

  it('keeps numbers, booleans and typed errors', () => {
    const loaded = loadWorkbook(
      model([
        sheet('S', [
          num('A1', 0.1 + 0.2),
          { address: 'A2', kind: 'constant', value: { type: 'boolean', value: true } },
          err('A3', '#N/A'),
        ]),
      ]),
    );
    expect(value(loaded, 'S', 0, 0)).toBeCloseTo(0.3, 10);
    expect(value(loaded, 'S', 1, 0)).toBe(true);
    expect(value(loaded, 'S', 2, 0)).toEqual({ errorType: 'NA' });
  });

  it('observed: typed #NULL! and #GETTING_DATA constants load as their own text', () => {
    const loaded = loadWorkbook(model([sheet('S', [err('A1', '#NULL!'), err('A2', '#GETTING_DATA')])]));
    expect(value(loaded, 'S', 0, 0)).toBe('#NULL!');
    expect(value(loaded, 'S', 1, 0)).toBe('#GETTING_DATA');
  });
});

describe('loadWorkbook: sheets', () => {
  it('keeps the right ids for sheet-scoped names when sheet names are integer-like', () => {
    const order = ['b', '2020', 'a', '1'];
    const loaded = loadWorkbook(
      model(
        order.map((n, i) => sheet(n, [num('A1', (i + 1) * 100), f('B1', 'Local')])),
        order.map((n) => ({ name: 'Local', scope: n, reference: `'${n}'!$A$1` })),
      ),
    );
    order.forEach((n, i) => {
      expect(value(loaded, n, 0, 1)).toBe((i + 1) * 100);
    });
    expect(loaded.names.every((n) => n.usable)).toBe(true);
  });

  it('finds sheets by lower-cased name', () => {
    const loaded = loadWorkbook(model([sheet('Sheet1', []), sheet('Éa', []), sheet('straße', [])]));
    expect(loaded.sheetKeys.get('sheet1')).toBe('Sheet1');
    expect(loaded.sheetKeys.get('éa')).toBe('Éa');
    expect(loaded.sheetKeys.get('STRASSE'.toLowerCase())).toBeUndefined();
    expect(loaded.engine.sheetId('sheet1')).toBeDefined();
  });

  it('records cell kinds, with every cell of an array range as a formula', () => {
    const array: CellModel = { address: 'F1', kind: 'formula', formula: 'A1:A2', arrayRange: 'F1:F2' };
    const loaded = loadWorkbook(model([sheet('S', [num('A1', 1), array])]));
    expect(loaded.cellKinds.get('S')).toEqual(
      new Map([
        ['A1', 'constant'],
        ['F1', 'formula'],
        ['F2', 'formula'],
      ]),
    );
  });
});

describe('loadWorkbook: defined names', () => {
  const base = [num('A1', 5), f('B1', 'Rate*2')];

  it('adds names after the build and re-evaluates the cells that use them', () => {
    const loaded = loadWorkbook(model([sheet('Sheet1', base)], [{ name: 'Rate', scope: null, reference: 'Sheet1!$A$1' }]));
    expect(value(loaded, 'Sheet1', 0, 1)).toBe(10);
    expect(loaded.names).toEqual([{ name: 'Rate', scope: null, text: 'Sheet1!$A$1', usable: true }]);
  });

  it('does not load a definition that does not parse or a name the engine refuses', () => {
    const loaded = loadWorkbook(
      model(
        [sheet('Sheet1', base)],
        [
          { name: 'Broken', scope: null, reference: '1+' },
          { name: '1abc', scope: null, reference: 'Sheet1!$A$1' },
        ],
      ),
    );
    expect(loaded.names.map((n) => n.usable)).toEqual([false, false]);
  });

  it('loads a definition that refers to a missing sheet, and its value is #REF!', () => {
    const loaded = loadWorkbook(
      model([sheet('Sheet1', base)], [{ name: 'Rate', scope: null, reference: 'Nope!$A$1' }]),
    );
    expect(loaded.names[0]?.usable).toBe(true);
    expect(value(loaded, 'Sheet1', 0, 1)).toEqual({ errorType: 'REF' });
  });

  it('refuses a name that differs only in letter case from an earlier one', () => {
    const loaded = loadWorkbook(
      model(
        [sheet('Sheet1', base)],
        [
          { name: 'Rate', scope: null, reference: 'Sheet1!$A$1' },
          { name: 'rate', scope: null, reference: 'Sheet1!$A$1' },
        ],
      ),
    );
    expect(loaded.names.map((n) => n.usable)).toEqual([true, false]);
  });

  it('does not load a name scoped to a sheet that is not in the workbook', () => {
    const loaded = loadWorkbook(
      model([sheet('Sheet1', base)], [{ name: 'Rate', scope: 'Gone', reference: 'Sheet1!$A$1' }]),
    );
    expect(loaded.names[0]?.usable).toBe(false);
  });
});

describe('loadWorkbook: formulas', () => {
  it('strips _xlfn. from function names before loading', () => {
    const loaded = loadWorkbook(
      model([sheet('S', [num('A1', 1), num('A2', 2), f('B1', '_xlfn.XLOOKUP(2,A1:A2,A1:A2)')])]),
    );
    expect(value(loaded, 'S', 0, 1)).toBe(2);
  });

  it('uses the 1904 date system when the model says so', () => {
    const m = { ...model([sheet('S', [f('A1', 'DATE(2020,1,1)')])]), date1904: true };
    expect(value(loadWorkbook(m), 'S', 0, 0)).toBe(42369);
  });
});
