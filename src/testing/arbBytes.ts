import fc from 'fast-check';
import { buildZip, type PackagePart } from './packageBuilder';

// Test helper for Property 25: workbook bytes built in memory (never stored in the repo), plus
// truncation, byte damage, random bytes, text and zips without workbook parts. Byte counts for the
// size check are plain numbers, so no 10 MiB file is built.

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const encoder = new TextEncoder();

export const LIMIT_BYTES = 10485760;

export type SpecCell =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'formula'; readonly formula: string }
  // A styled cell with no value: present in the XML, but not a non-empty cell.
  | { readonly kind: 'styledEmpty' };

export interface SpecSheet {
  readonly name: string;
  readonly cells: readonly SpecCell[];
}

export interface BookSpec {
  readonly sheets: readonly SpecSheet[];
}

const isNonEmpty = (cell: SpecCell): boolean => cell.kind !== 'styledEmpty';

// Number of cells that count as non-empty across the workbook.
export function nonEmptyCellCount(spec: BookSpec): number {
  return spec.sheets.reduce((sum, sheet) => sum + sheet.cells.filter(isNonEmpty).length, 0);
}

function rels(items: readonly { id: string; type: string; target: string }[]): string {
  const body = items
    .map((item) => `<Relationship Id="${item.id}" Type="${REL_NS}/${item.type}" Target="${item.target}"/>`)
    .join('');
  return `<Relationships xmlns="${PKG_REL}">${body}</Relationships>`;
}

function sheetXml(sheet: SpecSheet): string {
  const rows = sheet.cells
    .map((cell, index) => {
      const address = `A${index + 1}`;
      switch (cell.kind) {
        case 'number':
          return `<row r="${index + 1}"><c r="${address}"><v>${cell.value}</v></c></row>`;
        case 'text':
          return `<row r="${index + 1}"><c r="${address}" t="inlineStr"><is><t>${cell.value}</t></is></c></row>`;
        case 'formula':
          return `<row r="${index + 1}"><c r="${address}"><f>${cell.formula}</f></c></row>`;
        case 'styledEmpty':
          return `<row r="${index + 1}"><c r="${address}" s="0"/></row>`;
      }
    })
    .join('');
  return `<worksheet xmlns="${NS}"><sheetData>${rows}</sheetData></worksheet>`;
}

// The parts of a valid package for the spec. Sheet names are plain letters and digits, so no escaping.
export function bookParts(spec: BookSpec): PackagePart[] {
  const sheetTags = spec.sheets
    .map((sheet, index) => `<sheet name="${sheet.name}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`)
    .join('');
  return [
    {
      name: '[Content_Types].xml',
      text: `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
    },
    { name: '_rels/.rels', text: rels([{ id: 'rId1', type: 'officeDocument', target: 'xl/workbook.xml' }]) },
    { name: 'xl/workbook.xml', text: `<workbook xmlns="${NS}" xmlns:r="${REL_NS}"><sheets>${sheetTags}</sheets></workbook>` },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: rels(
        spec.sheets.map((_, index) => ({
          id: `rId${index + 1}`,
          type: 'worksheet',
          target: `worksheets/sheet${index + 1}.xml`,
        })),
      ),
    },
    ...spec.sheets.map((sheet, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, text: sheetXml(sheet) })),
  ];
}

export function buildBook(spec: BookSpec): Uint8Array {
  return buildZip(bookParts(spec));
}

const arbSpecCell: fc.Arbitrary<SpecCell> = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }).map((value): SpecCell => ({ kind: 'number', value })),
  fc.stringMatching(/^[A-Za-z0-9]{1,8}$/).map((value): SpecCell => ({ kind: 'text', value })),
  fc.constantFrom('A1+1', 'SUM(A1:A3)', 'IF(A1>0,1,2)').map((formula): SpecCell => ({ kind: 'formula', formula })),
  fc.constant<SpecCell>({ kind: 'styledEmpty' }),
);

const arbSheetNames: fc.Arbitrary<string[]> = fc.uniqueArray(fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{0,5}$/), {
  minLength: 1,
  maxLength: 3,
  selector: (name) => name.toLowerCase(),
});

// A workbook with at least one non-empty cell.
export const arbNonEmptyBook: fc.Arbitrary<BookSpec> = arbSheetNames
  .chain((names) =>
    fc.tuple(...names.map((name) => fc.array(arbSpecCell, { maxLength: 6 }).map((cells): SpecSheet => ({ name, cells })))),
  )
  .map((sheets): BookSpec => ({ sheets }))
  .filter((spec) => nonEmptyCellCount(spec) > 0);

// A workbook with sheets but no non-empty cell (no cells, or only styled empty cells).
export const arbEmptyBook: fc.Arbitrary<BookSpec> = arbSheetNames.chain((names) =>
  fc
    .tuple(
      ...names.map((name) =>
        fc
          .array(fc.constant<SpecCell>({ kind: 'styledEmpty' }), { maxLength: 4 })
          .map((cells): SpecSheet => ({ name, cells })),
      ),
    )
    .map((sheets): BookSpec => ({ sheets })),
);

// A truncation: keep `keep` bytes of a valid file, where keep is a fraction of the length in [0, 1).
export const arbTruncationFraction: fc.Arbitrary<number> = fc.double({ min: 0, max: 0.999999, noNaN: true });

export interface ByteDamage {
  readonly fraction: number; // position as a fraction of the length, in [0, 1)
  readonly mask: number; // 1 to 255, XORed into the byte
}

export const arbByteDamage: fc.Arbitrary<ByteDamage[]> = fc.array(
  fc.record({ fraction: fc.double({ min: 0, max: 0.999999, noNaN: true }), mask: fc.integer({ min: 1, max: 255 }) }),
  { minLength: 1, maxLength: 6 },
);

export function applyDamage(bytes: Uint8Array, damage: readonly ByteDamage[]): Uint8Array {
  const copy = bytes.slice();
  for (const item of damage) {
    const at = Math.floor(item.fraction * copy.length);
    copy[at] = (copy[at] ?? 0) ^ item.mask;
  }
  return copy;
}

export const ZIP_SIGNATURE: readonly number[] = [0x50, 0x4b, 0x03, 0x04];
export const OLE_SIGNATURE: readonly number[] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

export function startsWithBytes(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length && signature.every((value, index) => bytes[index] === value);
}

export const arbRandomBytes: fc.Arbitrary<Uint8Array> = fc.uint8Array({ maxLength: 200 });

// Random bytes behind a zip signature: a zip that has no readable directory.
export const arbZipPrefixedBytes: fc.Arbitrary<Uint8Array> = fc
  .uint8Array({ maxLength: 200 })
  .map((rest) => Uint8Array.from([...ZIP_SIGNATURE, ...rest]));

// Random bytes behind the OLE signature: a container that holds no encryption stream.
export const arbOlePrefixedBytes: fc.Arbitrary<Uint8Array> = fc
  .uint8Array({ maxLength: 200 })
  .map((rest) => Uint8Array.from([...OLE_SIGNATURE, ...rest]));

export const arbTextBytes: fc.Arbitrary<Uint8Array> = fc
  .oneof(fc.string({ maxLength: 80 }), fc.constantFrom('a,b,c\n1,2,3\n', '<html></html>', '{"a":1}', '%PDF-1.4'))
  .map((text) => encoder.encode(text));

// A valid zip that lacks [Content_Types].xml or xl/workbook.xml (or both).
export const arbNonWorkbookZip: fc.Arbitrary<Uint8Array> = fc
  .record({
    contentTypes: fc.boolean(),
    workbook: fc.boolean(),
    others: fc.uniqueArray(fc.constantFrom('word/document.xml', 'ppt/presentation.xml', 'docProps/app.xml', 'a.txt'), {
      maxLength: 3,
    }),
  })
  .filter((spec) => !(spec.contentTypes && spec.workbook))
  .map((spec) => {
    const parts: PackagePart[] = [
      ...(spec.contentTypes ? [{ name: '[Content_Types].xml', text: '<Types/>' }] : []),
      ...(spec.workbook ? [{ name: 'xl/workbook.xml', text: '<workbook/>' }] : []),
      ...spec.others.map((name) => ({ name, text: '<x/>' })),
    ];
    // CFB.write needs at least one entry.
    return buildZip(parts.length > 0 ? parts : [{ name: 'a.txt', text: 'x' }]);
  });

// File names that do not end in .xlsx or .xlsm in any case.
export const arbBadFileName: fc.Arbitrary<string> = fc
  .tuple(
    fc.stringMatching(/^[A-Za-z0-9 _.-]{0,10}$/),
    fc.constantFrom('', '.', '.xls', '.XLS', '.csv', '.PDF', '.xlsxx', '.xlsx.txt', '.txt', '.xlsb', '.docx', '.xlsm '),
  )
  .map(([base, ext]) => base + ext)
  .filter((name) => !/\.xls[xm]$/i.test(name));

// Byte counts around the limit and across a wide range, for the pure size check.
export const arbByteCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: LIMIT_BYTES - 3, max: LIMIT_BYTES + 3 }),
  fc.integer({ min: 0, max: 2 * LIMIT_BYTES }),
  fc.integer({ min: LIMIT_BYTES, max: Number.MAX_SAFE_INTEGER }),
);
