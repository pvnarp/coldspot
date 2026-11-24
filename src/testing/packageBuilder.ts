import { crc32 } from '../import/crc32';
import { writeContainer } from '../import/sheetjsAdapter';

// Test helper: builds small zips and OLE containers in memory. Valid containers go through SheetJS
// CFB.write (via the adapter, the only file allowed to import xlsx). Damaged or lying zips are
// written by hand, because CFB.write always writes a consistent directory.

const encoder = new TextEncoder();

export interface PackagePart {
  readonly name: string;
  readonly text: string;
  // Raw bytes written instead of the UTF-8 encoding of `text` (for a UTF-16 part).
  readonly bytes?: Uint8Array;
}

export const WORKBOOK_PARTS: readonly PackagePart[] = [
  { name: '[Content_Types].xml', text: '<Types/>' },
  { name: 'xl/workbook.xml', text: '<workbook/>' },
];

// A zip written by SheetJS CFB.write.
export function buildZip(parts: readonly PackagePart[]): Uint8Array {
  return writeContainer(
    parts.map((part) => ({ path: part.name, bytes: part.bytes ?? encoder.encode(part.text) })),
    'zip',
  );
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
  // The content of the entry, before any compression.
  readonly data: Uint8Array;
  // 'stored' (default) writes the content as is. 'deflated' writes it as one final stored deflate
  // block (at most 65 535 bytes), which a real inflater reads back to the same bytes.
  readonly method?: 'stored' | 'deflated';
  // Uncompressed size written in the local header and the central directory when it differs from
  // data.length. The two headers agree with each other.
  readonly declaredBytes?: number;
  // Local header sizes, when they must differ from the central directory.
  readonly localBytes?: number;
  readonly localCompressedBytes?: number;
  // Compressed size written in the local header and the central directory when it differs from the
  // stored data (the entry then claims more bytes than the file holds).
  readonly declaredCompressedBytes?: number;
  // CRC-32 written in the local header and the central directory (default: the CRC of data).
  readonly crc32?: number;
  // Sets the data descriptor flag. The local header then holds zero for the CRC and both sizes
  // (unless localBytes or localCompressedBytes say otherwise) and a descriptor follows the data.
  readonly descriptor?: 'signed' | 'unsigned';
  // Uncompressed size written in the descriptor when it differs from the central directory.
  readonly descriptorBytes?: number;
  // Extra field bytes written after the name in the local header and the central directory.
  readonly extraField?: Uint8Array;
  // Extra field bytes for one header only. Each overrides `extraField` for its header.
  readonly localExtraField?: Uint8Array;
  readonly centralExtraField?: Uint8Array;
  // CRC-32 written in the local header only (used when there is no data descriptor).
  readonly localCrc32?: number;
  // CRC-32 written in the data descriptor only.
  readonly descriptorCrc32?: number;
}

function put16(target: number[], value: number): void {
  target.push(value & 0xff, (value >>> 8) & 0xff);
}

function put32(target: number[], value: number): void {
  target.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff);
}

function deflatedBlock(data: Uint8Array): Uint8Array {
  if (data.length > 0xffff) throw new Error('a deflated test entry holds at most 65 535 bytes');
  const length = data.length;
  return Uint8Array.from([1, length & 0xff, length >>> 8, ~length & 0xff, (~length >>> 8) & 0xff, ...data]);
}

// A zip with a consistent directory, except for the sizes and checksums the entries override. The
// optional comment is the archive comment after the end record.
export function buildRawZip(entries: readonly RawZipEntry[], comment: Uint8Array = new Uint8Array(0)): Uint8Array {
  const body: number[] = [];
  const directory: number[] = [];
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const offset = body.length;
    const deflated = entry.method === 'deflated';
    const payload = deflated ? deflatedBlock(entry.data) : entry.data;
    const usedFlag = entry.descriptor === undefined ? 0 : 8;
    const localExtra = entry.localExtraField ?? entry.extraField ?? new Uint8Array(0);
    const centralExtra = entry.centralExtraField ?? entry.extraField ?? new Uint8Array(0);
    const crc = entry.crc32 ?? crc32(entry.data);
    const uncompressed = entry.declaredBytes ?? entry.data.length;
    const compressed = entry.declaredCompressedBytes ?? payload.length;
    const localCompressed = entry.localCompressedBytes ?? (usedFlag === 0 ? compressed : 0);
    const localUncompressed = entry.localBytes ?? (usedFlag === 0 ? uncompressed : 0);

    put32(body, 0x04034b50);
    put16(body, 20);
    put16(body, usedFlag);
    put16(body, deflated ? 8 : 0);
    put32(body, 0);
    put32(body, usedFlag === 0 ? (entry.localCrc32 ?? crc) : 0);
    put32(body, localCompressed);
    put32(body, localUncompressed);
    put16(body, name.length);
    put16(body, localExtra.length);
    body.push(...name, ...localExtra, ...payload);
    if (entry.descriptor !== undefined) {
      if (entry.descriptor === 'signed') put32(body, 0x08074b50);
      put32(body, entry.descriptorCrc32 ?? crc);
      put32(body, payload.length);
      put32(body, entry.descriptorBytes ?? uncompressed);
    }

    put32(directory, 0x02014b50);
    put16(directory, 20);
    put16(directory, 20);
    put16(directory, usedFlag);
    put16(directory, deflated ? 8 : 0);
    put32(directory, 0);
    put32(directory, crc);
    put32(directory, compressed);
    put32(directory, uncompressed);
    put16(directory, name.length);
    put16(directory, centralExtra.length);
    put16(directory, 0);
    put16(directory, 0);
    put16(directory, 0);
    put32(directory, 0);
    put32(directory, offset);
    directory.push(...name, ...centralExtra);
  }
  const end: number[] = [];
  put32(end, 0x06054b50);
  put16(end, 0);
  put16(end, 0);
  put16(end, entries.length);
  put16(end, entries.length);
  put32(end, directory.length);
  put32(end, body.length);
  put16(end, comment.length);
  return Uint8Array.from([...body, ...directory, ...end, ...comment]);
}

// The same entries as a hand-built zip, one RawZipEntry per package part. `overrides` changes the
// entry of one part.
export function buildRawPackage(
  parts: readonly PackagePart[],
  overrides: Readonly<Record<string, Partial<Omit<RawZipEntry, 'name' | 'data'>>>> = {},
): Uint8Array {
  return buildRawZip(
    parts.map((part) => ({
      name: part.name,
      data: part.bytes ?? encoder.encode(part.text),
      ...(overrides[part.name] ?? {}),
    })),
  );
}
