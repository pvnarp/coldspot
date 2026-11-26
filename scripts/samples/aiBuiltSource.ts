// Reads the committed AI-built commission workbook (scripts/samples/ai-built-commission.xlsx) and
// returns its cells as fixtures. Formulas are copied exactly; the caller sets input values. Node
// built-ins only, no clock, so the result is the same on every run.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import type { CellFixture } from './fixtures';

const SOURCE_PATH = fileURLToPath(new URL('./ai-built-commission.xlsx', import.meta.url));
const SHEET_PART = 'xl/worksheets/sheet1.xml';

// Finds one entry in the zip through its central directory and returns its bytes.
function readZipEntry(zip: Buffer, wanted: string): Buffer {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('The AI-built source is not a zip file');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const compressed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extraLength + commentLength;
    if (name !== wanted) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + compressed);
    if (method === 0) return data;
    if (method === 8) return inflateRawSync(data);
    throw new Error(`Unsupported zip method ${method} in the AI-built source`);
  }
  throw new Error(`The AI-built source has no ${wanted}`);
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** The cells of sheet `Tracker` in the AI-built source, in file order. Empty cells are left out. */
export function readAiBuiltCells(): CellFixture[] {
  const xml = readZipEntry(readFileSync(SOURCE_PATH), SHEET_PART).toString('utf8');
  const cells: CellFixture[] = [];
  for (const match of xml.matchAll(/<c r="([A-Z]+[0-9]+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)) {
    const ref = match[1] ?? '';
    const body = match[3] ?? '';
    const formula = /<f>(.*?)<\/f>/.exec(body)?.[1];
    const inline = /<is><t>(.*?)<\/t><\/is>/.exec(body)?.[1];
    const value = /<v>(.+?)<\/v>/.exec(body)?.[1];
    if (formula !== undefined) {
      cells.push({ kind: 'formula', ref, formula: unescapeXml(formula), cached: null });
    } else if (inline !== undefined) {
      cells.push({ kind: 'text', ref, text: unescapeXml(inline) });
    } else if (value !== undefined) {
      cells.push({ kind: 'number', ref, value: Number(value) });
    }
  }
  return cells;
}
