import { describe, expect, it } from 'vitest';
import { externalLinkFinding, macrosFinding, pivotTableFinding } from '../model/findings';
import { buildOle, buildZip, type PackagePart } from '../testing/packageBuilder';
import { importWorkbook } from './importWorkbook';

const encoder = new TextEncoder();
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

const SHEET_WITH_CELLS =
  `<worksheet xmlns="${NS}"><sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1"><f>A1*2</f></c></row></sheetData></worksheet>`;
const SHEET_EMPTY = `<worksheet xmlns="${NS}"><sheetData/></worksheet>`;

function rels(items: readonly { id: string; target: string }[]): string {
  const body = items
    .map((item) => {
      const kind = item.target.startsWith('worksheets/') ? 'worksheet' : 'x';
      return `<Relationship Id="${item.id}" Type="${REL_NS}/${kind}" Target="${item.target}"/>`;
    })
    .join('');
  return `<Relationships xmlns="${PKG_REL}">${body}</Relationships>`;
}

interface Options {
  readonly sheet?: string;
  readonly extra?: readonly PackagePart[];
  readonly workbookExtra?: string;
  readonly workbookRels?: readonly { id: string; target: string }[];
}

function workbookParts(options: Options = {}): PackagePart[] {
  return [
    { name: '[Content_Types].xml', text: `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>` },
    { name: '_rels/.rels', text: rels([{ id: 'rId1', target: 'xl/workbook.xml' }]) },
    {
      name: 'xl/workbook.xml',
      text: `<workbook xmlns="${NS}" xmlns:r="${REL_NS}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets>${options.workbookExtra ?? ''}</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: rels([{ id: 'rId1', target: 'worksheets/sheet1.xml' }, ...(options.workbookRels ?? [])]),
    },
    { name: 'xl/worksheets/sheet1.xml', text: options.sheet ?? SHEET_WITH_CELLS },
    ...(options.extra ?? []),
  ];
}

function workbookBytes(options: Options = {}): Uint8Array {
  return buildZip(workbookParts(options));
}

describe('importWorkbook', () => {
  it('imports a valid workbook with no notices', () => {
    const outcome = importWorkbook(workbookBytes(), 'book.xlsx');
    expect(outcome).toEqual({
      ok: true,
      notices: [],
      model: {
        fileName: 'book.xlsx',
        date1904: false,
        sheets: [
          {
            name: 'Data',
            visibility: 'visible',
            cells: [
              { address: 'A1', kind: 'constant', value: { type: 'number', value: 2 } },
              { address: 'B1', kind: 'formula', formula: 'A1*2' },
            ],
          },
        ],
        names: [],
        externalLinks: [],
      },
    });
  });

  it('rejects a bad extension and a name with no extension, before reading bytes', () => {
    expect(importWorkbook(workbookBytes(), 'book.csv')).toEqual({
      ok: false,
      rejection: { code: 'bad_extension', received: '.csv', accepted: ['.xlsx', '.xlsm'] },
    });
    expect(importWorkbook(workbookBytes(), 'book')).toEqual({
      ok: false,
      rejection: { code: 'bad_extension', received: 'no extension', accepted: ['.xlsx', '.xlsm'] },
    });
    expect(importWorkbook(workbookBytes(), 'BOOK.XLSM').ok).toBe(true);
  });

  it('rejects a file over 10 485 760 bytes with the actual size and accepts the limit in the size check', () => {
    const big = new Uint8Array(10485761);
    expect(importWorkbook(big, 'book.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'too_large', bytes: 10485761, limitBytes: 10485760 },
    });
    // At the limit the size check passes and the signature check decides.
    expect(importWorkbook(new Uint8Array(10485760), 'book.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'not_workbook' },
    });
  });

  it('reports password_protected for an OLE container with EncryptedPackage and EncryptionInfo', () => {
    expect(importWorkbook(buildOle(['EncryptionInfo', 'EncryptedPackage']), 'book.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'password_protected' },
    });
    expect(importWorkbook(buildOle(['EncryptedPackage']), 'book.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'password_protected' },
    });
  });

  it('reports not_workbook for a legacy OLE file', () => {
    expect(importWorkbook(buildOle(['Workbook']), 'old.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'not_workbook' },
    });
  });

  it('reports not_workbook for plain text, CSV and an empty buffer', () => {
    for (const text of ['hello world', 'a,b,c\n1,2,3\n', '']) {
      expect(importWorkbook(encoder.encode(text), 'book.xlsx')).toEqual({
        ok: false,
        rejection: { code: 'not_workbook' },
      });
    }
  });

  it('reports unreadable for a truncated zip', () => {
    const bytes = workbookBytes();
    expect(importWorkbook(bytes.slice(0, Math.floor(bytes.length / 2)), 'book.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'unreadable' },
    });
  });

  it('reports not_workbook for a Word-like zip', () => {
    const bytes = buildZip([
      { name: '[Content_Types].xml', text: '<Types/>' },
      { name: 'word/document.xml', text: '<document/>' },
    ]);
    expect(importWorkbook(bytes, 'book.xlsx')).toEqual({ ok: false, rejection: { code: 'not_workbook' } });
  });

  it('reports empty for a workbook with no cells', () => {
    expect(importWorkbook(workbookBytes({ sheet: SHEET_EMPTY }), 'book.xlsx')).toEqual({
      ok: false,
      rejection: { code: 'empty' },
    });
  });

  it('keeps the model and adds a macros notice', () => {
    const outcome = importWorkbook(workbookBytes({ extra: [{ name: 'xl/vbaProject.bin', text: 'x' }] }), 'book.xlsm');
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.notices).toEqual([macrosFinding()]);
      expect(outcome.model.sheets[0]?.cells).toHaveLength(2);
    }
  });

  it('keeps the model and adds a pivot table notice naming its sheet', () => {
    const outcome = importWorkbook(
      workbookBytes({
        extra: [
          { name: 'xl/pivotTables/pivotTable1.xml', text: '<pivotTableDefinition/>' },
          {
            name: 'xl/worksheets/_rels/sheet1.xml.rels',
            text: rels([{ id: 'rId1', target: '../pivotTables/pivotTable1.xml' }]),
          },
        ],
      }),
      'book.xlsx',
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.notices).toEqual([pivotTableFinding('Data')]);
      expect(outcome.model.sheets).toHaveLength(1);
    }
  });

  it('keeps the model, adds an external link notice and fills the link file name', () => {
    const outcome = importWorkbook(
      workbookBytes({
        workbookExtra: '<externalReferences><externalReference r:id="rId2"/></externalReferences>',
        workbookRels: [{ id: 'rId2', target: 'externalLinks/externalLink1.xml' }],
        extra: [
          { name: 'xl/externalLinks/externalLink1.xml', text: '<externalLink/>' },
          {
            name: 'xl/externalLinks/_rels/externalLink1.xml.rels',
            text: rels([{ id: 'rId1', target: 'Budget.xlsx' }]),
          },
        ],
      }),
      'book.xlsx',
    );
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.notices).toEqual([externalLinkFinding()]);
      expect(outcome.model.externalLinks).toEqual([{ index: 1, file: 'Budget.xlsx' }]);
    }
  });

  it('never throws on damaged input', () => {
    const bytes = workbookBytes();
    for (let at = 0; at < bytes.length; at += 37) {
      const damaged = bytes.slice();
      damaged[at] = (damaged[at] ?? 0) ^ 0xff;
      expect(() => importWorkbook(damaged, 'book.xlsx')).not.toThrow();
    }
  });
});
