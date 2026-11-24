import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Finding } from '../model/findings';
import type { CellModel, SheetModel, WorkbookModel } from '../model/workbook';
import { importWorkbook, type ImportOutcome } from './importWorkbook';
import { readContainerEntries, readWorkbook, writeContainer } from './sheetjsAdapter';

// Checks the pinned SheetJS 0.20.3 build, through sheetjsAdapter.ts and importWorkbook, against the
// bundled sample workbooks. Limit: this runs in Node under Vitest. It does not cover the Vite worker
// bundle or a file near 10 MiB (task 25.6).

function sampleBytes(file: string): Uint8Array {
  return Uint8Array.from(readFileSync(resolve(process.cwd(), 'public', 'samples', file)));
}

function imported(file: string): { model: WorkbookModel; notices: Finding[] } {
  const outcome: ImportOutcome = importWorkbook(sampleBytes(file), file);
  if (!outcome.ok) throw new Error(`sample ${file} was rejected with ${outcome.rejection.code}`);
  return { model: outcome.model, notices: outcome.notices };
}

function sheetOf(model: WorkbookModel, name: string): SheetModel {
  const sheet = model.sheets.find((candidate) => candidate.name === name);
  if (sheet === undefined) throw new Error(`no sheet ${name}`);
  return sheet;
}

function cellOf(sheet: SheetModel, address: string): CellModel | undefined {
  return sheet.cells.find((cell) => cell.address === address);
}

function formulaOf(sheet: SheetModel, address: string): string | undefined {
  const cell = cellOf(sheet, address);
  return cell !== undefined && cell.kind === 'formula' ? cell.formula : undefined;
}

describe('SheetJS 0.20.3 build against the sample workbooks', () => {
  const tour = imported('findings-tour.xlsx');
  const tourSheet = sheetOf(tour.model, 'Tour');

  it('keeps a formula cell that has no cached value (sheetStubs)', () => {
    expect(cellOf(tourSheet, 'B15')).toEqual({ address: 'B15', kind: 'formula', formula: 'SUM(Data!B2:B4)' });
  });

  it('keeps the _xlfn. prefix (xlfn: true)', () => {
    expect(formulaOf(tourSheet, 'B16')).toBe('_xlfn.IFS(Data!A2>20,"high",TRUE,"low")');
  });

  it('keeps a trailing argument comma', () => {
    expect(formulaOf(tourSheet, 'B17')).toBe('MATCH(2,Data!A2:A4,)');
  });

  it('expands a shared formula to one formula per cell', () => {
    expect(formulaOf(tourSheet, 'G2')).toBe('Data!A2*3');
    expect(formulaOf(tourSheet, 'G3')).toBe('Data!A3*3');
    expect(formulaOf(tourSheet, 'G4')).toBe('Data!A4*3');
  });

  it('reads visible, hidden and very hidden sheets in file order', () => {
    expect(tour.model.sheets.map((sheet) => [sheet.name, sheet.visibility])).toEqual([
      ['Tour', 'visible'],
      ['Data', 'visible'],
      ['Archive', 'hidden'],
      ['Scratch', 'veryHidden'],
    ]);
  });

  it('reads a sheet-local defined name with its scope, and workbook names with no scope', () => {
    const byName = (name: string): unknown => tour.model.names.find((entry) => entry.name === name);
    expect(byName('LocalRate')).toEqual({ name: 'LocalRate', scope: 'Tour', reference: 'Data!$B$2' });
    expect(byName('TRUE')).toEqual({ name: 'TRUE', scope: null, reference: 'Data!$A$2' });
    expect(byName('LastKey')).toEqual({ name: 'LastKey', scope: null, reference: 'LOOKUP(9.99E+307,Data!$A$2:$A$4)' });
    expect(byName('NameA')).toEqual({ name: 'NameA', scope: null, reference: 'NameB+1' });
    expect(byName('NameB')).toEqual({ name: 'NameB', scope: null, reference: 'NameA+1' });
    expect(tour.model.names).toHaveLength(5);
  });

  it('loads an array formula as one anchor and never loads its range cells as constants', () => {
    expect(cellOf(tourSheet, 'E2')).toEqual({
      address: 'E2',
      kind: 'formula',
      formula: 'Data!A2:A4*2',
      arrayRange: 'E2:E4',
    });
    // The file stores 20 and 40 in E3 and E4 as cached array results.
    expect(cellOf(tourSheet, 'E3')).toBeUndefined();
    expect(cellOf(tourSheet, 'E4')).toBeUndefined();
  });

  it('ignores cached values of formula cells', () => {
    expect(cellOf(tourSheet, 'B8')).toEqual({ address: 'B8', kind: 'formula', formula: '100/0' });
    expect(cellOf(tourSheet, 'B9')).toEqual({ address: 'B9', kind: 'formula', formula: 'TRUE' });
  });

  it('finds the macro, pivot table and external link parts through CFB.read entry names', () => {
    const entries = readContainerEntries(sampleBytes('findings-tour.xlsx'));
    const names = entries?.names ?? [];
    expect(names).toContain('xl/vbaProject.bin');
    expect(names).toContain('xl/pivotTables/pivotTable1.xml');
    expect(names).toContain('xl/externalLinks/externalLink1.xml');
    expect(names).toContain('xl/externalLinks/_rels/externalLink1.xml.rels');
    expect(names.some((name) => name.startsWith('Root Entry/'))).toBe(false);
    expect(names.some((name) => name.includes('Sh33tJ5'))).toBe(false);
  });

  it('turns those parts into the three out-of-scope notices and one external link', () => {
    expect(tour.notices.map((notice) => (notice.kind === 'outOfScope' ? notice.feature : notice.kind))).toEqual([
      'macros',
      'pivotTable',
      'externalLink',
    ]);
    const pivot = tour.notices.find((notice) => notice.kind === 'outOfScope' && notice.feature === 'pivotTable');
    expect(pivot !== undefined && pivot.kind === 'outOfScope' ? pivot.sheet : undefined).toBe('Data');
    expect(tour.model.externalLinks).toEqual([{ index: 1, file: 'invented-prices.xlsx' }]);
  });

  it('reads the file title "Invented test material" from both samples', () => {
    for (const file of ['commission-basic.xlsx', 'findings-tour.xlsx']) {
      const core = readContainerEntries(sampleBytes(file))?.readText('docProps/core.xml');
      expect(core).toContain('<dc:title>Invented test material</dc:title>');
    }
  });

  it('imports commission-basic with its formulas, constants and no notices', () => {
    const basic = imported('commission-basic.xlsx');
    expect(basic.notices).toEqual([]);
    expect(basic.model.externalLinks).toEqual([]);
    expect(basic.model.sheets.map((sheet) => [sheet.name, sheet.visibility])).toEqual([
      ['Commission', 'visible'],
      ['Rates', 'visible'],
    ]);
    const commission = sheetOf(basic.model, 'Commission');
    expect(formulaOf(commission, 'C2')).toBe('VLOOKUP(B2,Rates!$A$2:$B$4,2,TRUE)');
    expect(cellOf(commission, 'B2')).toEqual({ address: 'B2', kind: 'constant', value: { type: 'number', value: 12000 } });
    expect(cellOf(commission, 'A2')).toEqual({ address: 'A2', kind: 'constant', value: { type: 'text', value: 'Rep 1' } });
  });

  it('reports a password-protected container', () => {
    const encrypted = writeContainer(
      [
        { path: '/EncryptionInfo', bytes: Uint8Array.from([4, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0]) },
        { path: '/EncryptedPackage', bytes: Uint8Array.from([1, 2, 3, 4]) },
      ],
      'cfb',
    );
    expect(readWorkbook(encrypted)).toEqual({ ok: false, code: 'password_protected' });
    expect(importWorkbook(encrypted, 'locked.xlsx')).toEqual({ ok: false, rejection: { code: 'password_protected' } });
  });

  it('rejects a truncated sample, text and empty input without throwing', () => {
    const whole = sampleBytes('findings-tour.xlsx');
    const encoder = new TextEncoder();
    expect(importWorkbook(whole.slice(0, Math.floor(whole.length / 2)), 'cut.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'unreadable' },
    });
    expect(importWorkbook(encoder.encode('a,b\n1,2\n'), 'data.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'not_workbook' },
    });
    expect(importWorkbook(new Uint8Array(0), 'empty.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'not_workbook' },
    });
  });
});
