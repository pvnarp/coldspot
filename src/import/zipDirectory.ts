import type { ImportRejection } from '../model/rejections';
import { MAX_UNCOMPRESSED_BYTES } from './constraints';

// Pure reader for the zip end-of-central-directory record and central directory (3.2, 3.3).
// It reads names, checksums and declared sizes, checks each local header against the central
// directory, and inflates nothing. SheetJS 0.20.3 takes the sizes for inflation from the local
// header and compares them with the central directory only afterwards (and writes a diagnostic to
// console.error for a signed data descriptor), so the checks that SheetJS makes late are made here,
// before anything is inflated.

export interface ZipEntry {
  readonly name: string;
  readonly uncompressedBytes: number;
}

// What the CRC check needs: the central directory CRC-32 and the name as raw bytes read as Latin-1,
// which is how SheetJS names an entry after it reads the local header.
export interface ZipEntryDetail extends ZipEntry {
  readonly rawName: string;
  readonly crc32: number;
}

export type ZipRejection = Extract<ImportRejection, { code: 'unreadable' | 'not_workbook' }>;

// A stored entry whose local header holds zero sizes and a zero CRC because a data descriptor carries
// them (ExcelJS streaming writer with `zip: { store: true }`). SheetJS takes the length of a stored
// entry from the local header, so it would read no data. The importer hands SheetJS a copy of the
// bytes with these three fields written into the local header at `offset` (see withLocalSizes).
export interface LocalSizeFix {
  readonly offset: number;
  readonly crc32: number;
  readonly compressed: number;
  readonly uncompressed: number;
}

export type ZipDirectoryResult =
  | { readonly ok: true; readonly entries: readonly ZipEntry[] }
  | { readonly ok: false; readonly rejection: ZipRejection };

export type ZipScanResult =
  | { readonly ok: true; readonly entries: readonly ZipEntryDetail[]; readonly fixes: readonly LocalSizeFix[] }
  | { readonly ok: false; readonly rejection: ZipRejection };

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const DESCRIPTOR_SIGNATURE = 0x08074b50;
const EOCD_BYTES = 22;
const LOCATOR_BYTES = 20;
const CENTRAL_FIXED_BYTES = 46;
const LOCAL_FIXED_BYTES = 30;
const DESCRIPTOR_BYTES = 12;
const MAX_COMMENT_BYTES = 65535;
const MARKER_16 = 0xffff;
const MARKER_32 = 0xffffffff;
const FLAG_DATA_DESCRIPTOR = 8;
const METHOD_DEFLATE = 8;
const METHOD_STORED = 0;
const ZIP64_EXTRA_ID = 0x0001;

const UNREADABLE: ZipScanResult = { ok: false, rejection: { code: 'unreadable' } };
const NOT_WORKBOOK: ZipScanResult = { ok: false, rejection: { code: 'not_workbook' } };

// True when the extra field area holds a zip64 record. SheetJS would replace the sizes with it.
function hasZip64Extra(view: DataView, start: number, length: number): boolean {
  let at = start;
  const stop = start + length;
  while (at + 4 <= stop) {
    if (view.getUint16(at, true) === ZIP64_EXTRA_ID) return true;
    at += 4 + view.getUint16(at + 2, true);
  }
  return false;
}

function latin1(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

// Reads the directory of the end record found at `end`. Any inconsistency gives UNREADABLE, so that
// the caller can try an earlier candidate.
function scanAt(bytes: Uint8Array, view: DataView, end: number): ZipScanResult {
  const diskNumber = view.getUint16(end + 4, true);
  const directoryDisk = view.getUint16(end + 6, true);
  const entriesOnDisk = view.getUint16(end + 8, true);
  const entryCount = view.getUint16(end + 10, true);
  const directoryBytes = view.getUint32(end + 12, true);
  const directoryOffset = view.getUint32(end + 16, true);
  const commentBytes = view.getUint16(end + 20, true);

  // zip64 markers, a zip64 locator, a multi-disk archive or a comment past the end of the file.
  if (entryCount === MARKER_16 || entriesOnDisk === MARKER_16) return UNREADABLE;
  if (directoryBytes === MARKER_32 || directoryOffset === MARKER_32) return UNREADABLE;
  if (end >= LOCATOR_BYTES && view.getUint32(end - LOCATOR_BYTES, true) === ZIP64_LOCATOR_SIGNATURE) {
    return UNREADABLE;
  }
  if (diskNumber !== 0 || directoryDisk !== 0 || entriesOnDisk !== entryCount) return UNREADABLE;
  if (end + EOCD_BYTES + commentBytes !== view.byteLength) return UNREADABLE;
  if (directoryOffset + directoryBytes !== end) return UNREADABLE;

  const decoder = new TextDecoder('utf-8');
  const entries: ZipEntryDetail[] = [];
  const fixes: LocalSizeFix[] = [];
  let at = directoryOffset;
  let total = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (at + CENTRAL_FIXED_BYTES > end) return UNREADABLE;
    if (view.getUint32(at, true) !== CENTRAL_SIGNATURE) return UNREADABLE;
    const crc = view.getUint32(at + 16, true);
    const compressed = view.getUint32(at + 20, true);
    const uncompressed = view.getUint32(at + 24, true);
    const nameBytes = view.getUint16(at + 28, true);
    const extraBytes = view.getUint16(at + 30, true);
    const entryCommentBytes = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    if (compressed === MARKER_32 || uncompressed === MARKER_32 || localOffset === MARKER_32) {
      return UNREADABLE;
    }
    const next = at + CENTRAL_FIXED_BYTES + nameBytes + extraBytes + entryCommentBytes;
    if (next > end) return UNREADABLE;
    if (hasZip64Extra(view, at + CENTRAL_FIXED_BYTES + nameBytes, extraBytes)) return UNREADABLE;

    // The local header: signature, then the sizes SheetJS would use.
    if (localOffset + LOCAL_FIXED_BYTES > directoryOffset) return UNREADABLE;
    if (view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) return UNREADABLE;
    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localCompressed = view.getUint32(localOffset + 18, true);
    const localUncompressed = view.getUint32(localOffset + 22, true);
    const localNameBytes = view.getUint16(localOffset + 26, true);
    const localExtraBytes = view.getUint16(localOffset + 28, true);
    if (localCompressed === MARKER_32 || localUncompressed === MARKER_32) return UNREADABLE;
    const dataStart = localOffset + LOCAL_FIXED_BYTES + localNameBytes + localExtraBytes;
    if (dataStart + compressed > directoryOffset) return UNREADABLE;
    if (hasZip64Extra(view, localOffset + LOCAL_FIXED_BYTES + localNameBytes, localExtraBytes)) return UNREADABLE;

    const sizesAgree = localCompressed === compressed && localUncompressed === uncompressed;
    const hasDescriptor = (localFlags & FLAG_DATA_DESCRIPTOR) !== 0;
    // Local sizes of zero are valid for an entry that carries a data descriptor. A deflated entry ends
    // at its own end marker. A stored entry has none, so SheetJS would read zero bytes from a zero
    // local size: the entry is listed in `fixes`, and its sizes are written into a copy of the bytes.
    const zeroedForDescriptor =
      hasDescriptor &&
      (localMethod === METHOD_DEFLATE || localMethod === METHOD_STORED) &&
      localCompressed === 0 &&
      localUncompressed === 0;
    if (!sizesAgree && !zeroedForDescriptor) return UNREADABLE;
    if (!sizesAgree && localMethod === METHOD_STORED) {
      if (compressed !== uncompressed) return UNREADABLE;
      fixes.push({ offset: localOffset, crc32: crc, compressed, uncompressed });
    }
    // Without a descriptor the local header holds the CRC, and it must be the central one.
    if (!hasDescriptor && localCrc !== crc) return UNREADABLE;

    if (hasDescriptor) {
      // The descriptor follows the data, with or without its signature, as SheetJS reads it.
      let descriptor = dataStart + compressed;
      if (descriptor + 4 > directoryOffset) return UNREADABLE;
      if (view.getUint32(descriptor, true) === DESCRIPTOR_SIGNATURE) descriptor += 4;
      if (descriptor + DESCRIPTOR_BYTES > directoryOffset) return UNREADABLE;
      if (view.getUint32(descriptor, true) !== crc) return UNREADABLE;
      if (view.getUint32(descriptor + 4, true) !== compressed) return UNREADABLE;
      if (view.getUint32(descriptor + 8, true) !== uncompressed) return UNREADABLE;
    }

    const nameStart = at + CENTRAL_FIXED_BYTES;
    const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameBytes));
    entries.push({
      name,
      uncompressedBytes: uncompressed,
      rawName: latin1(bytes.subarray(nameStart, nameStart + nameBytes)),
      crc32: crc,
    });
    total += uncompressed;
    at = next;
  }
  if (at !== end) return UNREADABLE;
  if (total > MAX_UNCOMPRESSED_BYTES) return UNREADABLE;

  const names = new Set(entries.map((entry) => entry.name));
  if (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) return NOT_WORKBOOK;
  return { ok: true, entries, fixes };
}

// The bytes SheetJS should read: a copy with the sizes and CRC of each fixed entry written into its
// local header, or the same array when there is nothing to fix. The data of a stored entry is
// contiguous after its header, so nothing else moves.
export function withLocalSizes(bytes: Uint8Array, fixes: readonly LocalSizeFix[]): Uint8Array {
  if (fixes.length === 0) return bytes;
  const copy = Uint8Array.from(bytes);
  const view = new DataView(copy.buffer, copy.byteOffset, copy.byteLength);
  for (const fix of fixes) {
    view.setUint32(fix.offset + 14, fix.crc32, true);
    view.setUint32(fix.offset + 18, fix.compressed, true);
    view.setUint32(fix.offset + 22, fix.uncompressed, true);
  }
  return copy;
}

// Finds the end record by scanning backward. A candidate that fails validation (a binary archive
// comment can hold the signature) is skipped and the scan goes on to an earlier one.
export function scanZipDirectory(bytes: Uint8Array): ZipScanResult {
  if (bytes.length < EOCD_BYTES) return UNREADABLE;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lowest = Math.max(0, view.byteLength - EOCD_BYTES - MAX_COMMENT_BYTES);
  for (let at = view.byteLength - EOCD_BYTES; at >= lowest; at -= 1) {
    if (view.getUint32(at, true) !== EOCD_SIGNATURE) continue;
    const result = scanAt(bytes, view, at);
    if (result.ok || result.rejection.code !== 'unreadable') return result;
  }
  return UNREADABLE;
}

export function readZipDirectory(bytes: Uint8Array): ZipDirectoryResult {
  const result = scanZipDirectory(bytes);
  if (!result.ok) return result;
  return {
    ok: true,
    entries: result.entries.map((entry) => ({ name: entry.name, uncompressedBytes: entry.uncompressedBytes })),
  };
}
