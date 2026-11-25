import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { loadWorkbook } from '../engine/loadWorkbook';
import { isPlainData } from '../model/isPlainData';
import type { CellModel, SheetModel, WorkbookModel } from '../model/workbook';
import { buildCellIndex, sheetKey } from './cellIndex';

function sheet(name: string, cells: CellModel[] = []): SheetModel {
  return { name, visibility: 'visible', cells };
}

function workbook(sheets: SheetModel[]): WorkbookModel {
  return { fileName: 'test.xlsx', date1904: false, sheets, names: [], externalLinks: [] };
}

describe('buildCellIndex', () => {
  it('reports each constant type', () => {
    const index = buildCellIndex(
      workbook([
        sheet('Sheet1', [
          { address: 'A1', kind: 'constant', value: { type: 'number', value: 4.5 } },
          { address: 'A2', kind: 'constant', value: { type: 'text', value: 'x' } },
          { address: 'A3', kind: 'constant', value: { type: 'boolean', value: false } },
          { address: 'A4', kind: 'constant', value: { type: 'error', code: '#N/A' } },
        ]),
      ]),
    );
    expect(index.entryAt('sheet1', 'A1')).toEqual({ kind: 'constant', value: { type: 'number', value: 4.5 } });
    expect(index.entryAt('sheet1', 'A2')).toEqual({ kind: 'constant', value: { type: 'text', value: 'x' } });
    expect(index.entryAt('sheet1', 'A3')).toEqual({ kind: 'constant', value: { type: 'boolean', value: false } });
    expect(index.entryAt('sheet1', 'A4')).toEqual({ kind: 'constant', value: { type: 'error', code: '#N/A' } });
  });

  it('treats a zero-length text constant as a constant, not empty', () => {
    const index = buildCellIndex(
      workbook([sheet('Sheet1', [{ address: 'A1', kind: 'constant', value: { type: 'text', value: '' } }])]),
    );
    expect(index.entryAt('sheet1', 'A1')).toEqual({ kind: 'constant', value: { type: 'text', value: '' } });
  });

  it('reports formulas and empty cells, including cells beyond the used range', () => {
    const index = buildCellIndex(
      workbook([sheet('Sheet1', [{ address: 'B2', kind: 'formula', formula: 'A1+1' }])]),
    );
    expect(index.entryAt('sheet1', 'B2')).toEqual({ kind: 'formula' });
    expect(index.entryAt('sheet1', 'A1')).toEqual({ kind: 'empty' });
    expect(index.entryAt('sheet1', 'XFD1048576')).toEqual({ kind: 'empty' });
  });

  it('reads every cell of an array range as a formula, including cells with no entry', () => {
    const index = buildCellIndex(
      workbook([
        sheet('Sheet1', [{ address: 'F1', kind: 'formula', formula: 'A1:A3', arrayRange: 'F1:F3' }]),
      ]),
    );
    expect(index.entryAt('sheet1', 'F1')).toEqual({ kind: 'formula' });
    expect(index.entryAt('sheet1', 'F2')).toEqual({ kind: 'formula' });
    expect(index.entryAt('sheet1', 'F3')).toEqual({ kind: 'formula' });
    expect(index.entryAt('sheet1', 'F4')).toEqual({ kind: 'empty' });
    expect(index.entryAt('sheet1', 'G2')).toEqual({ kind: 'empty' });
  });

  it('returns undefined only for an unknown sheet', () => {
    const index = buildCellIndex(workbook([sheet('Sheet1')]));
    expect(index.entryAt('nope', 'A1')).toBeUndefined();
    expect(index.sheetNameOf('nope')).toBeUndefined();
    expect(index.entryAt('sheet1', 'A1')).toEqual({ kind: 'empty' });
  });

  it('keys sheets by lower-cased name and keeps the model name', () => {
    const index = buildCellIndex(
      workbook([
        sheet('Sales', [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } }]),
        sheet('Costs', [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 2 } }]),
      ]),
    );
    expect(sheetKey('Sales')).toBe('sales');
    expect(index.sheetNameOf('sales')).toBe('Sales');
    expect(index.sheetNameOf('Sales')).toBeUndefined();
    expect(index.entryAt('costs', 'A1')).toEqual({ kind: 'constant', value: { type: 'number', value: 2 } });
    expect(index.sheetNames).toEqual(['Sales', 'Costs']);
  });

  it('handles integer-like sheet names', () => {
    const index = buildCellIndex(
      workbook([
        sheet('2024', [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 7 } }]),
        sheet('Sheet1'),
      ]),
    );
    expect(index.sheetNameOf('2024')).toBe('2024');
    expect(index.entryAt('2024', 'A1')).toEqual({ kind: 'constant', value: { type: 'number', value: 7 } });
  });

  it('handles a model with no sheets', () => {
    const index = buildCellIndex(workbook([]));
    expect(index.sheetNames).toEqual([]);
    expect(index.entryAt('sheet1', 'A1')).toBeUndefined();
  });

  it('does not change the model', () => {
    const model = workbook([
      sheet('Sheet1', [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
        { address: 'F1', kind: 'formula', formula: 'A1:A2', arrayRange: 'F1:F2' },
      ]),
    ]);
    const before = structuredClone(model);
    const index = buildCellIndex(model);
    index.entryAt('sheet1', 'F2');
    expect(model).toEqual(before);
    expect(isPlainData(model)).toBe(true);
  });
});

describe('buildCellIndex sheet keys agree with loadWorkbook sheetKeys', () => {
  const nameArb = fc.stringMatching(/^[A-Za-z0-9]{1,8}$/);
  const namesArb = fc
    .uniqueArray(nameArb, { minLength: 1, maxLength: 5, selector: (name) => name.toLowerCase() })
    .filter((names) => names.length > 0);

  it('has the same key set and maps each key back to the same model name', () => {
    fc.assert(
      fc.property(namesArb, (names) => {
        const model = workbook(
          names.map((name) =>
            sheet(name, [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } }]),
          ),
        );
        const index = buildCellIndex(model);
        const loaded = loadWorkbook(model);
        try {
          const indexKeys = names.map((name) => sheetKey(name)).sort();
          expect([...loaded.sheetKeys.keys()].sort()).toEqual(indexKeys);
          for (const [key, modelName] of loaded.sheetKeys) {
            expect(index.sheetNameOf(key)).toBe(modelName);
          }
        } finally {
          loaded.engine.destroy();
        }
      }),
      { numRuns: 100 },
    );
  });
});
