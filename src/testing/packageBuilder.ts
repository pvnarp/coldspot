import { writeContainer } from '../import/sheetjsAdapter';

// Test helper: builds small zips and OLE containers in memory. Valid containers go through SheetJS
// CFB.write (via the adapter, the only file allowed to import xlsx). Damaged or lying zips are
// written by hand, because CFB.write always writes a consistent directory.

const encoder = new TextEncoder();

export interface PackagePart {
  readonly name: string;
  readonly text: string;
}

export const WORKBOOK_PARTS: readonly PackagePart[] = [
  { name: '[Content_Types].xml', text: '<Types/>' },
  { name: 'xl/workbook.xml', text: '<workbook/>' },
];

// A zip written by SheetJS CFB.write.
export function buildZip(parts: readonly PackagePart[]): Uint8Array {
  return writeContainer(parts.map((part) => ({ path: part.name, bytes: encoder.encode(part.text) })), 'zip');
}

// An OLE container written by SheetJS CFB.write, with one stream per name.
export function buildOle(streamNames: readonly string[]): Uint8Array {
  return writeContainer(
    streamNames.map((name) => ({ path: `/${name}`, bytes: encoder.encode('x') })),
    'cfb',
  );
}

export interface RawZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
  // Size written in the central directory when it differs from data.length.
  readonly declaredBytes?: number;
}

function put16(target: number[], value: number): void {
  target.push(value & 0xff, (value >>> 8) & 0xff);
}

function put32(target: number[], value: number): void {
  target.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

// A stored (not compressed) zip with a consistent directory, except for any declared size given.
export function buildRawZip(entries: readonly RawZipEntry[]): Uint8Array {
  const body: number[] = [];
  const directory: number[] = [];
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const offset = body.length;
    put32(body, 0x04034b50);
    put16(body, 20);
    put16(body, 0);
    put16(body, 0);
    put32(body, 0);
    put32(body, 0);
    put32(body, entry.data.length);
    put32(body, entry.data.length);
    put16(body, name.length);
    put16(body, 0);
    body.push(...name, ...entry.data);

    put32(directory, 0x02014b50);
    put16(directory, 20);
    put16(directory, 20);
    put16(directory, 0);
    put16(directory, 0);
    put32(directory, 0);
    put32(directory, 0);
    put32(directory, entry.data.length);
    put32(directory, entry.declaredBytes ?? entry.data.length);
    put16(directory, name.length);
    put16(directory, 0);
    put16(directory, 0);
    put16(directory, 0);
    put16(directory, 0);
    put32(directory, 0);
    put32(directory, offset);
    directory.push(...name);
  }
  const end: number[] = [];
  put32(end, 0x06054b50);
  put16(end, 0);
  put16(end, 0);
  put16(end, entries.length);
  put16(end, entries.length);
  put32(end, directory.length);
  put32(end, body.length);
  put16(end, 0);
  return Uint8Array.from([...body, ...directory, ...end]);
}
