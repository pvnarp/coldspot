import { describe, expect, it } from 'vitest';
import { describePartialLoad, summarize } from './summary';
import type { WorkbookModel } from './workbook';

const model: WorkbookModel = {
  fileName: 'book.xlsx',
  date1904: false,
  names: [],
  externalLinks: [],
  sheets: [
    {
      name: 'Visible',
      visibility: 'visible',
      cells: [
        { address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } },
        { address: 'B1', kind: 'formula', formula: 'A1+1' },
        { address: 'F1', kind: 'formula', formula: 'A1*2', arrayRange: 'F1:F3' },
      ],
    },
    { name: 'Secret', visibility: 'hidden', cells: [] },
    {
      name: 'Deep',
      visibility: 'veryHidden',
      cells: [{ address: 'A1', kind: 'formula', formula: '1' }],
    },
  ],
};

describe('summarize (1.4)', () => {
  it('lists every sheet in model order, hidden sheets included', () => {
    const summary = summarize(model);
    expect(summary.fileName).toBe('book.xlsx');
    expect(summary.sheets.map((s) => [s.name, s.visibility])).toEqual([
      ['Visible', 'visible'],
      ['Secret', 'hidden'],
      ['Deep', 'veryHidden'],
    ]);
  });

  it('counts an array formula once and constants not at all', () => {
    const counts = summarize(model).sheets.map((s) => s.formulaCellCount);
    expect(counts).toEqual([2, 0, 1]);
  });
});

describe('describePartialLoad (1.6, 14.6)', () => {
  it('names the file and every failed sheet with its reason', () => {
    const message = describePartialLoad('book.xlsx', [
      { name: 'Big', reason: 'too_large' },
      { name: 'sheet', reason: 'duplicate_name' },
      { name: 'Far', reason: 'out_of_range' },
    ]);
    expect(message.kind).toBe('partialLoad');
    expect(message.fileName).toBe('book.xlsx');
    expect(message.failedSheets.map((s) => s.name)).toEqual(['Big', 'sheet', 'Far']);
    for (const name of ['Big', 'sheet', 'Far']) expect(message.text).toContain(`"${name}"`);
    expect(message.text).toContain('book.xlsx');
    expect(message.text).toContain('too large');
    expect(message.text).toContain('letter case');
    expect(message.text).toContain('outside columns A to XFD');
  });

  it('uses singular wording for one sheet', () => {
    const message = describePartialLoad('a.xlsx', [{ name: 'S', reason: 'too_large' }]);
    expect(message.text).toBe(
      'The file "a.xlsx" was loaded only in part, so it was not opened. This sheet did not load: "S" (the sheet is too large to load).',
    );
  });

  it('contains no em dash or en dash', () => {
    const message = describePartialLoad('a.xlsx', [{ name: 'S', reason: 'out_of_range' }]);
    expect(message.text).not.toMatch(/[\u2013\u2014]/);
  });
});
