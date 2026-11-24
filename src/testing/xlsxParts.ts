import type { PackagePart } from './packageBuilder';

// Test helper: the parts of a small, valid .xlsx package, with the worksheet XML given by the test.
// Names and XML are written as given, so a test can put a prefix, an entity or a lie in any part.

export const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
export const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';

export interface BookSheet {
  readonly name: string;
  // The whole worksheet part, for example from worksheetXml.
  readonly xml: string;
}

// A worksheet with the given `<row>` elements.
export function worksheetXml(rows: string): string {
  return `<worksheet xmlns="${MAIN_NS}"><sheetData>${rows}</sheetData></worksheet>`;
}

export function relationshipsXml(items: readonly { id: string; type: string; target: string }[]): string {
  const body = items
    .map((item) => `<Relationship Id="${item.id}" Type="${REL_NS}/${item.type}" Target="${item.target}"/>`)
    .join('');
  return `<Relationships xmlns="${PKG_REL_NS}">${body}</Relationships>`;
}

export interface XlsxOptions {
  // Added inside <workbook> after <sheets>.
  readonly workbookExtra?: string;
  // Relationships added to xl/_rels/workbook.xml.rels after the sheet relationships.
  readonly workbookRels?: readonly { id: string; type: string; target: string }[];
  readonly extra?: readonly PackagePart[];
}

export function xlsxParts(sheets: readonly BookSheet[], options: XlsxOptions = {}): PackagePart[] {
  const sheetTags = sheets
    .map((sheet, index) => `<sheet name="${sheet.name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('');
  return [
    {
      name: '[Content_Types].xml',
      text: `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
    },
    { name: '_rels/.rels', text: relationshipsXml([{ id: 'rId1', type: 'officeDocument', target: 'xl/workbook.xml' }]) },
    {
      name: 'xl/workbook.xml',
      text: `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheetTags}</sheets>${options.workbookExtra ?? ''}</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: relationshipsXml([
        ...sheets.map((_sheet, index) => ({
          id: `rId${index + 1}`,
          type: 'worksheet',
          target: `worksheets/sheet${index + 1}.xml`,
        })),
        ...(options.workbookRels ?? []),
      ]),
    },
    ...sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, text: sheet.xml })),
    ...(options.extra ?? []),
  ];
}
