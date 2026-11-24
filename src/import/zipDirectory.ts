import type { ImportRejection } from '../model/rejections';
import { MAX_UNCOMPRESSED_BYTES } from './constraints';

// Pure reader for the zip end-of-central-directory record and central directory (3.2, 3.3).
// It reads names and declared uncompressed sizes only and inflates nothing.

export interface ZipEntry {
  readonly name: string;
  readonly uncompressedBytes: number;
}

export type ZipRejection = Extract<ImportRejection, { code: 'unreadable' | 'not_workbook' }>;

export type ZipDirectoryResult =
  | { readonly ok: true; readonly entries: readonly ZipEntry[] }
  | { readonly ok: false; readonly rejection: ZipRejection };

const EOCD_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_BYTES = 22;
const LOCATOR_BYTES = 20;
const CENTRAL_FIXED_BYTES = 46;
const LOCAL_FIXED_BYTES = 30;
const MAX_COMMENT_BYTES = 65535;
const MARKER_16 = 0xffff;
const MARKER_32 = 0xffffffff;

const UNREADABLE: ZipDirectoryResult = { ok: false, rejection: { code: 'unreadable' } };
const NOT_WORKBOOK: ZipDirectoryResult = { ok: false, rejection: { code: 'not_workbook' } };

function findEndRecord(view: DataView): number {
  const lowest = Math.max(0, view.byteLength - EOCD_BYTES - MAX_COMMENT_BYTES);
  for (let at = view.byteLength - EOCD_BYTES; at >= lowest; at -= 1) {
    if (view.getUint32(at, true) === EOCD_SIGNATURE) return at;
  }
  return -1;
}

export function readZipDirectory(bytes: Uint8Array): ZipDirectoryResult {
  if (bytes.length < EOCD_BYTES) return UNREADABLE;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEndRecord(view);
  if (end < 0) return UNREADABLE;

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
  const entries: ZipEntry[] = [];
  let at = directoryOffset;
  let total = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (at + CENTRAL_FIXED_BYTES > end) return UNREADABLE;
    if (view.getUint32(at, true) !== CENTRAL_SIGNATURE) return UNREADABLE;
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
    if (localOffset + LOCAL_FIXED_BYTES > directoryOffset) return UNREADABLE;
    if (view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) return UNREADABLE;
    const name = decoder.decode(bytes.subarray(at + CENTRAL_FIXED_BYTES, at + CENTRAL_FIXED_BYTES + nameBytes));
    entries.push({ name, uncompressedBytes: uncompressed });
    total += uncompressed;
    at = next;
  }
  if (at !== end) return UNREADABLE;
  if (total > MAX_UNCOMPRESSED_BYTES) return UNREADABLE;

  const names = new Set(entries.map((entry) => entry.name));
  if (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml')) return NOT_WORKBOOK;
  return { ok: true, entries };
}
