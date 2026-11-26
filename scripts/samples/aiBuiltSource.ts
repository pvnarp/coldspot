// Reads the committed AI-built commission workbook (scripts/samples/ai-built-commission.xlsx) and
// writes copies of its package with only named cells changed. Requirement 18, criterion 21 lets the
// AI-built copy set only its input values and its file title, so every other part, style and number
// format is the owner's (PR #52 review round 1, blocking 1). Node built-ins only, no clock, so the
// result is the same on every run.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';
import { TITLE, escapeXml } from './package.ts';
import type { ZipEntry } from './package.ts';

/** The digest of the owner's file. Any other bytes are refused (PR #52 review round 1, should fix 1). */
export const SOURCE_SHA256 = '51377f2cadb5463d97fd51b284579eefb8a5bdc1fbb53281568905642dfc35e4';
const SOURCE_PATH = fileURLToPath(new URL('./ai-built-commission.xlsx', import.meta.url));
const SHEET_PART = 'xl/worksheets/sheet1.xml';
const CORE_PART = 'docProps/core.xml';
const DC_NAMESPACE = 'http://purl.org/dc/elements/1.1/';

export type CellEdit = { kind: 'number'; value: number } | { kind: 'formula'; formula: string };

export function readSource(): Uint8Array {
  return new Uint8Array(readFileSync(SOURCE_PATH));
}

/** Every entry of a zip, in central directory order. Throws on a digest, signature, method, size or CRC it does not expect. */
export function readZipEntries(bytes: Uint8Array, digest: string = SOURCE_SHA256): ZipEntry[] {
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw new Error('The AI-built source has changed: its sha256 is not the committed one');
  }
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('The AI-built source is not a zip file');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('The AI-built source has a broken central directory');
    const method = zip.readUInt16LE(at + 10);
    const crc = zip.readUInt32LE(at + 16);
    const compressed = zip.readUInt32LE(at + 20);
    const size = zip.readUInt32LE(at + 24);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error(`The AI-built source has a broken entry ${name}`);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + compressed);
    let data: Buffer;
    if (method === 0) data = raw;
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`Unsupported zip method ${method} for ${name} in the AI-built source`);
    if (data.length !== size) throw new Error(`The size of ${name} in the AI-built source does not match`);
    if (crc32(data) !== crc) throw new Error(`The CRC of ${name} in the AI-built source does not match`);
    entries.push({ name, data: new Uint8Array(data) });
  }
  return entries;
}

/** The sheet XML with each named cell rewritten, keeping its style. Throws unless each cell is there exactly once. */
export function editSheet(xml: string, edits: ReadonlyMap<string, CellEdit>): string {
  let out = xml;
  for (const [ref, edit] of edits) {
    const pattern = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>.*?</c>)`, 'g');
    const found = [...out.matchAll(pattern)];
    if (found.length !== 1) throw new Error(`Cell ${ref} appears ${found.length} times in the AI-built sheet, not once`);
    const style = /\ss="\d+"/.exec(found[0]?.[1] ?? '')?.[0] ?? '';
    const cell =
      edit.kind === 'number'
        ? `<c r="${ref}"${style} t="n"><v>${String(edit.value)}</v></c>`
        : `<c r="${ref}"${style}><f>${escapeXml(edit.formula)}</f><v></v></c>`;
    out = out.replace(pattern, () => cell);
  }
  return out;
}

// The core properties with the title added. The source declares the dc prefix only on its creator
// element, so the root declares it too.
function withTitle(xml: string): string {
  if (xml.includes('<dc:title')) throw new Error('The AI-built source already has a title');
  const root = /<cp:coreProperties\b[^>]*>/.exec(xml);
  if (root === null) throw new Error('The AI-built source has no core properties element');
  const opening = root[0].includes('xmlns:dc=') ? root[0] : root[0].replace(/>$/, ` xmlns:dc="${DC_NAMESPACE}">`);
  return xml.replace(root[0], () => `${opening}<dc:title>${escapeXml(TITLE)}</dc:title>`);
}

/** The owner's package with the named cells of sheet `Tracker` changed and the title set. */
export function sourceCopy(edits: ReadonlyMap<string, CellEdit>): ZipEntry[] {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const entries = readZipEntries(readSource());
  if (!entries.some((e) => e.name === SHEET_PART) || !entries.some((e) => e.name === CORE_PART)) {
    throw new Error('The AI-built source has no sheet or no core properties part');
  }
  return entries.map((entry) => {
    if (entry.name === SHEET_PART) return { name: entry.name, data: encoder.encode(editSheet(decoder.decode(entry.data), edits)) };
    if (entry.name === CORE_PART) return { name: entry.name, data: encoder.encode(withTitle(decoder.decode(entry.data))) };
    return entry;
  });
}
