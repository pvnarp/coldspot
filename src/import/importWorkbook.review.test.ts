import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { externalLinkFinding, pivotTableFinding } from '../model/findings';
import { buildOle, buildRawPackage, buildZip, type PackagePart } from '../testing/packageBuilder';
import { relationshipsXml, worksheetXml, xlsxParts, type BookSheet } from '../testing/xlsxParts';
import { summarize } from '../model/summary';
import { crc32 } from './crc32';
import { restoreDataTables } from './dataTables';
import { importWorkbook, type ImportOutcome } from './importWorkbook';
import { readContainerEntries, readWorkbook } from './sheetjsAdapter';

// Tests for the review of pull request 26, round 1. Each name starts with the item of the review.
// The packages are built in memory from invented XML.

const encoder = new TextEncoder();
const OLE_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function cell(address: string, value: number): string {
  return `<c r="${address}"><v>${String(value)}</v></c>`;
}

function formulaCell(address: string, formula: string): string {
  return `<c r="${address}"><f>${formula}</f><v>0</v></c>`;
}

function master(address: string, si: number, ref: string, formula: string): string {
  return `<c r="${address}"><f t="shared" ref="${ref}" si="${String(si)}">${formula}</f><v>0</v></c>`;
}

function follower(address: string, si: number): string {
  return `<c r="${address}"><f t="shared" si="${String(si)}"/><v>0</v></c>`;
}

function row(index: number, cells: string): string {
  return `<row r="${String(index)}">${cells}</row>`;
}

function book(sheets: readonly BookSheet[], extra: readonly PackagePart[] = []): Uint8Array {
  return buildZip(xlsxParts(sheets, { extra }));
}

function oneSheet(rows: string): Uint8Array {
  return book([{ name: 'Data', xml: worksheetXml(rows) }]);
}

function formulasOf(outcome: ImportOutcome, sheet = 'Data'): Record<string, string> {
  if (!outcome.ok) throw new Error(`rejected with ${outcome.rejection.code}`);
  const found = outcome.model.sheets.find((candidate) => candidate.name === sheet);
  const result: Record<string, string> = {};
  for (const item of found?.cells ?? []) if (item.kind === 'formula') result[item.address] = item.formula;
  return result;
}

const UNREADABLE = { ok: false, rejection: { code: 'unreadable' } } as const;

function spyOnEveryConsoleWriter(): MockInstance[] {
  const spies: MockInstance[] = [];
  for (const [key, value] of Object.entries(console)) {
    if (typeof value === 'function') spies.push(vi.spyOn(console, key as 'log').mockImplementation(() => undefined));
  }
  return spies;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PR #26 review round 1, blocking 1: a sheet SheetJS dropped is unreadable', () => {
  const two = (secondXml: string): PackagePart[] =>
    xlsxParts([
      { name: 'Data', xml: worksheetXml(row(1, cell('A1', 5))) },
      { name: 'Other', xml: secondXml },
    ]);

  it('the adapter reports unreadable when a listed sheet is missing from Sheets', () => {
    const parts = two(worksheetXml('')).filter((part) => part.name !== 'xl/worksheets/sheet2.xml');
    expect(readWorkbook(buildZip(parts))).toEqual({ ok: false, code: 'unreadable' });
  });

  it('importWorkbook gives unreadable, not a model with an empty sheet', () => {
    const parts = two(worksheetXml('')).filter((part) => part.name !== 'xl/worksheets/sheet2.xml');
    expect(importWorkbook(buildZip(parts), 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('a genuinely blank sheet that SheetJS returns stays a sheet with no cells', () => {
    const outcome = importWorkbook(buildZip(two(worksheetXml(''))), 'book.xlsx');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.model.sheets.map((sheet) => [sheet.name, sheet.cells.length])).toEqual([
      ['Data', 1],
      ['Other', 0],
    ]);
  });
});

describe('PR #26 review round 1, blocking 2: shared formulas leave text inside strings alone', () => {
  it('pin: SheetJS 0.20.3 itself shifts address-shaped text inside a string (the claim)', () => {
    const rows =
      row(1, cell('A1', 1) + master('B1', 0, 'B1:B3', 'IF(A1="A1",1,0)')) + row(2, follower('B2', 0));
    const parsed = readWorkbook(oneSheet(rows));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const sheet = parsed.workbook.Sheets['Data'] as Record<string, { f?: string }>;
    expect(sheet['B2']?.f).toBe('IF(A2="A2",1,0)');
  });

  it('IF(A1="A1",1,0) filled down keeps the string "A1"', () => {
    const rows =
      row(1, cell('A1', 1) + master('B1', 0, 'B1:B3', 'IF(A1="A1",1,0)')) +
      row(2, cell('A2', 1) + follower('B2', 0)) +
      row(3, cell('A3', 1) + follower('B3', 0));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'IF(A1="A1",1,0)',
      B2: 'IF(A2="A1",1,0)',
      B3: 'IF(A3="A1",1,0)',
    });
  });

  it('IF(B2="Q1",1,0) filled down keeps the string "Q1"', () => {
    const rows =
      row(1, cell('B1', 1) + master('C1', 0, 'C1:C3', 'IF(B2="Q1",1,0)')) +
      row(2, follower('C2', 0)) +
      row(3, follower('C3', 0));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      C1: 'IF(B2="Q1",1,0)',
      C2: 'IF(B3="Q1",1,0)',
      C3: 'IF(B4="Q1",1,0)',
    });
  });

  it('shifts only the relative parts of $A$1, A$1:A3, $A1:B$2 and sheet-qualified references', () => {
    const formula = `SUM($A$1,A$1:A3,$A1:B$2,Data!A1,'Q1 Data'!B1,"B1")`;
    const rows = row(1, master('D1', 0, 'D1:D3', formula)) + row(2, follower('D2', 0)) + row(3, follower('D3', 0));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      D1: formula,
      D2: `SUM($A$1,A$1:A4,$A2:B$2,Data!A2,'Q1 Data'!B2,"B1")`,
      D3: `SUM($A$1,A$1:A5,$A3:B$2,Data!A3,'Q1 Data'!B3,"B1")`,
    });
  });

  it('shifts columns when the group runs across, and leaves function names that look like cells', () => {
    const formula = 'LOG10(A1)+SUM(A:A)+$A1+A$1+"C3"';
    const rows = row(1, master('C1', 0, 'C1:E1', formula) + follower('D1', 0) + follower('E1', 0));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      C1: formula,
      D1: 'LOG10(B1)+SUM(B:B)+$A1+B$1+"C3"',
      E1: 'LOG10(C1)+SUM(C:C)+$A1+C$1+"C3"',
    });
  });

  it('shifts whole-row ranges down', () => {
    const rows = row(1, master('B1', 0, 'B1:B2', 'SUM(1:2)')) + row(2, follower('B2', 0));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({ B1: 'SUM(1:2)', B2: 'SUM(2:3)' });
  });

  it('keeps two groups apart and an ordinary formula between them untouched', () => {
    const rows =
      row(1, master('B1', 0, 'B1:B2', 'IF(A1="A1",1,0)') + master('C1', 1, 'C1:C2', 'A1&"B2"')) +
      row(2, follower('B2', 0) + follower('C2', 1) + formulaCell('D2', 'IF(A2="A2",1,0)'));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'IF(A1="A1",1,0)',
      C1: 'A1&"B2"',
      B2: 'IF(A2="A1",1,0)',
      C2: 'A2&"B2"',
      D2: 'IF(A2="A2",1,0)',
    });
  });
});

describe('PR #26 review round 1, blocking 5: an entry whose content does not match its CRC-32 is unreadable', () => {
  const sheetXml = worksheetXml(row(1, cell('A1', 12000)));
  const damagedXml = sheetXml.replace('12000', '12001');
  const parts = xlsxParts([{ name: 'Data', xml: sheetXml }]);

  it('pin: SheetJS 0.20.3 does not check the CRC (the claim): the altered stored value is read', () => {
    const bytes = buildZip(parts);
    const at = indexOf(bytes, encoder.encode('12000'));
    expect(at).toBeGreaterThan(0);
    bytes[at + 4] = '1'.charCodeAt(0);
    const parsed = readWorkbook(bytes);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // PR #26 review round 2, nit 11: old form asserted only parsed.ok; new form also asserts the read value.
    const sheet = parsed.workbook.Sheets['Data'] as Record<string, { v?: unknown }>;
    expect(sheet['A1']?.v).toBe(12001);
  });

  it('a stored entry with one changed byte gives unreadable', () => {
    const bytes = buildZip(parts);
    bytes[indexOf(bytes, encoder.encode('12000')) + 4] = '1'.charCodeAt(0);
    expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('a deflated entry whose content does not match its CRC gives unreadable', () => {
    const staleCrc = crcOf(sheetXml);
    const bytes = buildRawPackage(
      parts.map((part) => (part.name === 'xl/worksheets/sheet1.xml' ? { ...part, text: damagedXml } : part)),
      { 'xl/worksheets/sheet1.xml': { method: 'deflated', crc32: staleCrc } },
    );
    expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('control: the same hand-built package with its own CRC imports', () => {
    const bytes = buildRawPackage(parts, { 'xl/worksheets/sheet1.xml': { method: 'deflated' } });
    expect(importWorkbook(bytes, 'book.xlsx').ok).toBe(true);
  });

  it('an entry SheetJS does not use (a picture) is checked too', () => {
    const withPicture = [...parts, { name: 'xl/media/image1.png', text: 'picture bytes' }];
    const bytes = buildZip(withPicture);
    bytes[indexOf(bytes, encoder.encode('picture bytes'))] = 'P'.charCodeAt(0) + 1;
    expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
  });
});

describe('PR #26 review round 1, blocking 6: sizes are checked before anything is inflated', () => {
  const sheetXml = worksheetXml(row(1, cell('A1', 7)));
  const parts = xlsxParts([{ name: 'Data', xml: sheetXml }]);
  const SHEET = 'xl/worksheets/sheet1.xml';

  it('control: a valid package with data descriptor entries (local sizes zero) imports quietly', () => {
    const spies = spyOnEveryConsoleWriter();
    for (const descriptor of ['signed', 'unsigned'] as const) {
      const bytes = buildRawPackage(parts, { [SHEET]: { method: 'deflated', descriptor } });
      expect(importWorkbook(bytes, 'book.xlsx').ok).toBe(true);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('pin: SheetJS 0.20.3 writes a size diagnostic to console.error, and to no other console writer, for a signed descriptor (the claim)', () => {
    const spies = new Map<string, MockInstance>();
    for (const name of Object.getOwnPropertyNames(console)) {
      const value: unknown = Reflect.get(console, name);
      if (typeof value === 'function') spies.set(name, vi.spyOn(console, name as 'log').mockImplementation(() => undefined));
    }
    expect(spies.has('error')).toBe(true);
    const bytes = buildRawPackage(parts, {
      [SHEET]: { method: 'deflated', descriptor: 'signed', descriptorBytes: sheetXml.length + 9 },
    });
    readWorkbook(bytes);
    const called = [...spies.entries()].filter(([, spy]) => spy.mock.calls.length > 0).map(([name]) => name);
    expect(called).toStrictEqual(['error']);
    const text = (spies.get('error')?.mock.calls ?? []).flat().map(String).join('\n');
    expect(text).toContain('Bad uncompressed size');
  });

  it('a signed descriptor that disagrees with the central directory gives unreadable and no console record', () => {
    const spies = spyOnEveryConsoleWriter();
    const bytes = buildRawPackage(parts, {
      [SHEET]: { method: 'deflated', descriptor: 'signed', descriptorBytes: sheetXml.length + 9 },
    });
    expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('a local header size that disagrees with the central directory gives unreadable and no console record', () => {
    const spies = spyOnEveryConsoleWriter();
    for (const override of [
      { localBytes: sheetXml.length + 1 },
      { localCompressedBytes: sheetXml.length },
      { localBytes: 300 * 1048576 },
    ]) {
      const bytes = buildRawPackage(parts, { [SHEET]: { method: 'deflated', ...override } });
      expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('PR #26 review round 1, blocking 8: an OLE signature with an unreadable directory is unreadable', () => {
  it('a truncated encrypted container gives unreadable', () => {
    const whole = buildOle(['EncryptionInfo', 'EncryptedPackage']);
    const cut = whole.slice(0, 200);
    expect(readContainerEntries(cut)).toBeUndefined();
    expect(importWorkbook(cut, 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('the signature alone gives unreadable', () => {
    const bytes = Uint8Array.from(OLE_SIGNATURE);
    expect(readContainerEntries(bytes)).toBeUndefined();
    expect(importWorkbook(bytes, 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('a readable directory without the encryption streams stays not_workbook, and with them password_protected', () => {
    expect(importWorkbook(buildOle(['Workbook']), 'old.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'not_workbook' },
    });
    expect(importWorkbook(buildOle(['EncryptionInfo', 'EncryptedPackage']), 'locked.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'password_protected' },
    });
  });
});

describe('PR #26 review round 1, blocking 9: every line break in a formula becomes one LF', () => {
  it('pin: SheetJS 0.20.3 leaves a lone decoded CR, and a CRLF in a shared follower (the claim)', () => {
    const rows =
      row(1, formulaCell('A1', 'SUM(1,&#13;2)') + master('B1', 0, 'B1:B2', 'SUM(1,&#13;&#10;2)')) +
      row(2, follower('B2', 0));
    const parsed = readWorkbook(oneSheet(rows));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const sheet = parsed.workbook.Sheets['Data'] as Record<string, { f?: string }>;
    expect(sheet['A1']?.f).toBe('SUM(1,\r2)');
    expect(sheet['B1']?.f).toBe('SUM(1,\n2)');
    expect(sheet['B2']?.f).toContain('\r');
  });

  it('CRLF, a lone CR and a lone LF in an ordinary formula each become one LF', () => {
    const rows = row(
      1,
      formulaCell('A1', 'SUM(1,&#13;&#10;2)') + formulaCell('B1', 'SUM(1,&#13;2)') + formulaCell('C1', 'SUM(1,&#10;2)'),
    );
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      A1: 'SUM(1,\n2)',
      B1: 'SUM(1,\n2)',
      C1: 'SUM(1,\n2)',
    });
  });

  it('a multiline shared formula has the same single LF in its master and its followers', () => {
    const formula = 'IF(A1&gt;0,&#13;&#10;1,&#13;2)';
    const rows =
      row(1, cell('A1', 1) + master('B1', 0, 'B1:B3', formula)) +
      row(2, cell('A2', 1) + follower('B2', 0)) +
      row(3, cell('A3', 1) + follower('B3', 0));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({
      B1: 'IF(A1>0,\n1,\n2)',
      B2: 'IF(A2>0,\n1,\n2)',
      B3: 'IF(A3>0,\n1,\n2)',
    });
  });
});

describe('PR #26 review round 1, should fix 10: an external link file comes from the relationship its book names', () => {
  function linked(order: 'first' | 'second'): ImportOutcome {
    const items = [
      { id: 'rId1', type: 'externalLinkPath', target: 'Chosen.xlsx' },
      { id: 'rId2', type: 'externalLinkPath', target: 'Other.xlsx' },
    ];
    const rels = relationshipsXml(order === 'first' ? items : [...items].reverse());
    const bytes = buildZip(
      xlsxParts([{ name: 'Data', xml: worksheetXml(row(1, cell('A1', 1))) }], {
        workbookExtra: '<externalReferences><externalReference r:id="rId5"/></externalReferences>',
        workbookRels: [{ id: 'rId5', type: 'externalLink', target: 'externalLinks/externalLink1.xml' }],
        extra: [
          {
            name: 'xl/externalLinks/externalLink1.xml',
            text: `<externalLink xmlns="x" xmlns:r="y"><externalBook r:id="rId1"/></externalLink>`,
          },
          { name: 'xl/externalLinks/_rels/externalLink1.xml.rels', text: rels },
        ],
      }),
    );
    return importWorkbook(bytes, 'book.xlsx');
  }

  it('picks the relationship the book names, whichever order the rels file lists them in', () => {
    for (const order of ['first', 'second'] as const) {
      const outcome = linked(order);
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) continue;
      expect(outcome.notices).toEqual([externalLinkFinding()]);
      expect(outcome.model.externalLinks).toEqual([{ index: 1, file: 'Chosen.xlsx' }]);
    }
  });
});

describe('PR #26 review round 1, blocking 4: prefixed XML elements, through importWorkbook', () => {
  it('names the sheet of a pivot table in a package whose rels elements carry a prefix', () => {
    const rels = (items: { id: string; type: string; target: string }[]): string =>
      `<p:Relationships xmlns:p="http://schemas.openxmlformats.org/package/2006/relationships">${items
        .map((i) => `<p:Relationship Id="${i.id}" Type="${i.type}" Target="${i.target}"/>`)
        .join('')}</p:Relationships>`;
    const parts = xlsxParts([{ name: 'Data', xml: worksheetXml(row(1, cell('A1', 1))) }], {
      extra: [
        { name: 'xl/pivotTables/pivotTable1.xml', text: '<pivotTableDefinition/>' },
        {
          name: 'xl/worksheets/_rels/sheet1.xml.rels',
          text: rels([{ id: 'rId1', type: 't', target: '../pivotTables/pivotTable1.xml' }]),
        },
      ],
    });
    const outcome = importWorkbook(buildZip(parts), 'book.xlsx');
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.notices).toEqual([pivotTableFinding('Data')]);
  });
});

describe('PR #26 review round 1, blocking 3: an Excel data table is loaded as TABLE() formula cells', () => {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

  function table(address: string, attributes: string, cached: number, tag = 'f'): string {
    const xmlns = tag === 'f' ? '' : ` xmlns:${tag.split(':')[0] ?? ''}="${main}"`;
    return `<c r="${address}"><${tag}${xmlns} t="dataTable" ${attributes}/><v>${String(cached)}</v></c>`;
  }

  // Row 5 holds the first cell of each table, rows 6 and 7 the rest of each range. Every cell of a
  // range carries a cached number, as Excel writes it.
  function sheetRows(): string {
    return (
      row(1, cell('A1', 5)) +
      row(2, cell('A2', 7)) +
      row(
        5,
        table('B5', 'ref="B5:B7" dt2D="0" dtr="0" r1="A1"', 2) +
          table('D5', 'ref="D5:F5" dt2D="0" dtr="1" r1="A2"', 3) +
          cell('E5', 4) +
          cell('F5', 5) +
          table('H5', 'ref="H5:I6" dt2D="1" dtr="1" r1="A2" r2="A1"', 6) +
          cell('I5', 7) +
          table('K5', 'ref="K5:K6" dtr="0" r1="A1" del1="1"', 8) +
          table('M5', 'ref="M5:M6" dt2D="1" dtr="1" r1="A2" r2="A1" del2="1"', 9) +
          table('O5', 'ref="O5:O6" dt2D="1" dtr="1" r1="A1" r2="A2" del1="1"', 10) +
          table('Q5', 'ref="Q5:R5" dtr="1" r1="A1" del1="1"', 11) +
          cell('R5', 12) +
          table('T5', 'ref="T5:T6" dtr="0" r1="A1"', 13, 'x:f'),
      ) +
      row(
        6,
        cell('B6', 20) + cell('H6', 21) + cell('I6', 22) + cell('K6', 23) + cell('M6', 24) + cell('O6', 25) + cell('T6', 26),
      ) +
      row(7, cell('B7', 30))
    );
  }

  const EXPECTED: Record<string, string> = {
    B5: 'TABLE(,A1)',
    B6: 'TABLE(,A1)',
    B7: 'TABLE(,A1)',
    D5: 'TABLE(A2,)',
    E5: 'TABLE(A2,)',
    F5: 'TABLE(A2,)',
    H5: 'TABLE(A2,A1)',
    I5: 'TABLE(A2,A1)',
    H6: 'TABLE(A2,A1)',
    I6: 'TABLE(A2,A1)',
    K5: 'TABLE(,#REF!)',
    K6: 'TABLE(,#REF!)',
    M5: 'TABLE(A2,#REF!)',
    M6: 'TABLE(A2,#REF!)',
    O5: 'TABLE(#REF!,A2)',
    O6: 'TABLE(#REF!,A2)',
    Q5: 'TABLE(#REF!,)',
    R5: 'TABLE(#REF!,)',
    T5: 'TABLE(,A1)',
    T6: 'TABLE(,A1)',
  };

  it('gives every cell of every range the formula text Excel shows, and loads no constant for it', () => {
    const outcome = importWorkbook(oneSheet(sheetRows()), 'book.xlsx');
    expect(formulasOf(outcome)).toEqual(EXPECTED);
    if (!outcome.ok) return;
    const cells = outcome.model.sheets[0]?.cells ?? [];
    expect(cells.filter((item) => item.kind === 'constant').map((item) => item.address)).toEqual(['A1', 'A2']);
    for (const item of cells) expect(item).not.toHaveProperty('arrayRange');
  });

  it('keeps the model in the shape Property 2 checks: formula cells sorted by row then column, no cached value', () => {
    const outcome = importWorkbook(oneSheet(sheetRows()), 'book.xlsx');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const expected = Object.entries(EXPECTED).map(([address, formula]) => ({ address, kind: 'formula', formula }));
    const found = (outcome.model.sheets[0]?.cells ?? []).filter((item) => item.kind === 'formula');
    const order = (address: string): [number, number] => {
      const parsed = /^([A-Z]+)(\d+)$/.exec(address);
      return [Number(parsed?.[2]), (parsed?.[1] ?? '').charCodeAt(0)];
    };
    expected.sort((a, b) => order(a.address)[0] - order(b.address)[0] || order(a.address)[1] - order(b.address)[1]);
    expect(found).toStrictEqual(expected);
  });

  it('counts every data table cell as a formula cell in the summary', () => {
    const outcome = importWorkbook(oneSheet(sheetRows()), 'book.xlsx');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(summarize(outcome.model).sheets).toEqual([
      { name: 'Data', visibility: 'visible', formulaCellCount: Object.keys(EXPECTED).length },
    ]);
  });

  it('reads the attributes from a worksheet whose elements all carry a prefix', () => {
    const sheet = {
      Sheets: { Data: { B5: { t: 'n', v: 2 }, B6: { t: 'n', v: 3 } } },
      SheetNames: ['Data'],
    };
    const xml =
      `<x:worksheet xmlns:x="${main}"><x:sheetData><x:row r="5"><x:c r="B5"><x:f t="dataTable" ref="B5:B6" dtr="1" r1="A1"></x:f><x:v>2</x:v></x:c></x:row></x:sheetData></x:worksheet>`;
    const names = ['xl/worksheets/sheet1.xml'];
    const restored = restoreDataTables(sheet, names, (name) => (name === names[0] ? xml : undefined));
    expect(restored?.Sheets['Data']).toEqual({
      B5: { t: 'n', v: 2, f: 'TABLE(A1,)' },
      B6: { t: 'n', v: 3, f: 'TABLE(A1,)' },
    });
  });

  it('gives unreadable for a data table that names no input, or covers a range past the sheet limits', () => {
    const noInput = row(5, table('B5', 'ref="B5:B6" dtr="0"', 1) + cell('B6', 2));
    expect(importWorkbook(oneSheet(noInput), 'book.xlsx')).toEqual(UNREADABLE);
    const tooBig = row(5, table('B5', 'ref="B5:XFD1048576" dtr="0" r1="A1"', 1));
    expect(importWorkbook(oneSheet(tooBig), 'book.xlsx')).toEqual(UNREADABLE);
  });

  it('leaves a workbook with no data table as it was', () => {
    const rows = row(1, cell('A1', 5) + formulaCell('B1', 'A1*2'));
    expect(formulasOf(importWorkbook(oneSheet(rows), 'book.xlsx'))).toEqual({ B1: 'A1*2' });
  });
});

function indexOf(haystack: Uint8Array, needle: Uint8Array): number {
  for (let at = 0; at + needle.length <= haystack.length; at += 1) {
    if (needle.every((value, i) => haystack[at + i] === value)) return at;
  }
  return -1;
}

function crcOf(text: string): number {
  return crc32(encoder.encode(text));
}
