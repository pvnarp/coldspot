import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../src/import/crc32';
import type { PackagePart } from '../src/testing/packageBuilder';
import { worksheetXml, xlsxParts } from '../src/testing/xlsxParts';

// A generated workbook near the 10 MiB on-disk limit whose entries are compressed with deflate
// (method 8), for the cost check of task 25.6 (PR #61 review round 1, blocking 5). It is built at
// test time and never stored in the repo. Everything in it is invented test material.
//
// The sheet `Big` holds a block of numeric cells, then one long text cell per row. The text is
// pseudo-random letters and digits from a fixed seed, so deflate cannot shrink it much and the
// compressed file stays near the limit while the inflate passes have real work to do. Plain ASCII
// with no `&`, `<` or `>`, so no XML escaping is needed.

const NUMERIC_ROWS = 3000;
const NUMERIC_COLUMNS = 10;
const TEXT_LENGTH = 32000;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export interface DeflatedWorkbook {
  readonly bytes: Uint8Array;
  /** Sum of the uncompressed entry sizes. */
  readonly uncompressedBytes: number;
  /** Number of non-empty cells in `Big`. */
  readonly cellCount: number;
  /** The last cell of `Big`, as the importer should give it. */
  readonly lastCell: { address: string; kind: 'constant'; value: { type: 'text'; value: string } };
  /** A numeric cell at the end of the numeric block. */
  readonly lastNumber: { address: string; kind: 'constant'; value: { type: 'number'; value: number } };
}

function textFor(row: number): string {
  // xorshift32 seeded by the row, so each row's text is fixed and differs from the others.
  let state = (row * 2654435761) >>> 0 || 1;
  let out = '';
  for (let index = 0; index < TEXT_LENGTH; index += 1) {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    out += ALPHABET[state % ALPHABET.length] ?? 'A';
  }
  return out;
}

function numericRows(): string {
  let rows = '';
  for (let row = 1; row <= NUMERIC_ROWS; row += 1) {
    let cells = '';
    for (let column = 0; column < NUMERIC_COLUMNS; column += 1) {
      cells += `<c r="${String.fromCharCode(65 + column)}${String(row)}"><v>${String(row * 7 + column)}</v></c>`;
    }
    rows += `<row r="${String(row)}">${cells}</row>`;
  }
  return rows;
}

function textRow(row: number): string {
  return `<row r="${String(row)}"><c r="A${String(row)}" t="inlineStr"><is><t>${textFor(row)}</t></is></c></row>`;
}

interface Entry {
  readonly name: Buffer;
  readonly data: Buffer;
  readonly compressed: Buffer;
  readonly crc: number;
}

function header(size: number): Buffer {
  return Buffer.alloc(size);
}

// A plain zip: one local header and deflated data per entry, the central directory, the end record.
function zip(parts: readonly PackagePart[]): { bytes: Uint8Array; uncompressedBytes: number } {
  const entries: Entry[] = parts.map((part) => {
    const data = Buffer.from(part.text, 'utf8');
    return { name: Buffer.from(part.name, 'utf8'), data, compressed: deflateRawSync(data, { level: 9 }), crc: crc32(data) };
  });
  const chunks: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const local = header(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(0, 10);
    local.writeUInt32LE(entry.crc, 14);
    local.writeUInt32LE(entry.compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(entry.name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, entry.name, entry.compressed);

    const central = header(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(entry.crc, 16);
    central.writeUInt32LE(entry.compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(entry.name.length, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, entry.name);
    offset += local.length + entry.name.length + entry.compressed.length;
  }
  const directoryBytes = directory.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = header(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directoryBytes, 12);
  end.writeUInt32LE(offset, 16);
  const bytes = Buffer.concat([...chunks, ...directory, end]);
  return {
    bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length),
    uncompressedBytes: entries.reduce((sum, entry) => sum + entry.data.length, 0),
  };
}

// The largest such workbook whose compressed size is at most `maxBytes`. The text row count is
// estimated from the compressed size of one row, then lowered until the file fits.
export function deflatedWorkbook(maxBytes: number): DeflatedWorkbook {
  const numeric = numericRows();
  const perRow = deflateRawSync(Buffer.from(textRow(NUMERIC_ROWS + 1), 'utf8'), { level: 9 }).length;
  const fixed = deflateRawSync(Buffer.from(numeric, 'utf8'), { level: 9 }).length + 4096;
  let textRows = Math.floor((maxBytes - fixed) / perRow);
  let text = '';
  for (let row = NUMERIC_ROWS + 1; row <= NUMERIC_ROWS + textRows; row += 1) text += textRow(row);
  for (;;) {
    const built = zip(xlsxParts([{ name: 'Big', xml: worksheetXml(numeric + text) }]));
    if (built.bytes.length <= maxBytes) {
      const lastRow = NUMERIC_ROWS + textRows;
      return {
        ...built,
        cellCount: NUMERIC_ROWS * NUMERIC_COLUMNS + textRows,
        lastCell: { address: `A${String(lastRow)}`, kind: 'constant', value: { type: 'text', value: textFor(lastRow) } },
        lastNumber: {
          address: `J${String(NUMERIC_ROWS)}`,
          kind: 'constant',
          value: { type: 'number', value: NUMERIC_ROWS * 7 + NUMERIC_COLUMNS - 1 },
        },
      };
    }
    text = text.slice(0, text.length - textRow(NUMERIC_ROWS + textRows).length);
    textRows -= 1;
  }
}
