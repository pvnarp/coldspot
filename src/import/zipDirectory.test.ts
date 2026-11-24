import { describe, expect, it } from 'vitest';
import { buildOle, buildRawZip, buildZip, WORKBOOK_PARTS } from '../testing/packageBuilder';
import { MAX_UNCOMPRESSED_BYTES } from './constraints';
import { readZipDirectory } from './zipDirectory';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

const UNREADABLE = { ok: false, rejection: { code: 'unreadable' } } as const;
const NOT_WORKBOOK = { ok: false, rejection: { code: 'not_workbook' } } as const;

function rawWorkbook(workbookDeclared?: number): Uint8Array {
  return buildRawZip([
    { name: '[Content_Types].xml', data: bytes('<Types/>') },
    {
      name: 'xl/workbook.xml',
      data: bytes('<workbook/>'),
      ...(workbookDeclared === undefined ? {} : { declaredBytes: workbookDeclared }),
    },
  ]);
}

describe('readZipDirectory', () => {
  it('reads names and sizes from a zip written by SheetJS', () => {
    const result = readZipDirectory(buildZip([...WORKBOOK_PARTS, { name: 'xl/worksheets/sheet1.xml', text: 'abcde' }]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const sizes = new Map(result.entries.map((entry) => [entry.name, entry.uncompressedBytes]));
    expect(sizes).toEqual(
      new Map([
        ['[Content_Types].xml', 8],
        ['xl/workbook.xml', 11],
        ['xl/worksheets/sheet1.xml', 5],
      ]),
    );
  });

  it('reads a hand-built valid package and keeps entry order', () => {
    expect(readZipDirectory(rawWorkbook())).toEqual({
      ok: true,
      entries: [
        { name: '[Content_Types].xml', uncompressedBytes: 8 },
        { name: 'xl/workbook.xml', uncompressedBytes: 11 },
      ],
    });
  });

  it('gives unreadable for an empty buffer and for bytes with no end record', () => {
    expect(readZipDirectory(new Uint8Array(0))).toEqual(UNREADABLE);
    expect(readZipDirectory(bytes('PK\u0003\u0004 not really a zip, just some text of some length'))).toEqual(UNREADABLE);
  });

  it('gives unreadable for every truncation of a valid package', () => {
    for (const valid of [buildZip(WORKBOOK_PARTS), rawWorkbook()]) {
      for (let length = 0; length < valid.length; length += 1) {
        expect(readZipDirectory(valid.subarray(0, length))).toEqual(UNREADABLE);
      }
    }
  });

  it('gives unreadable when the central directory signature is damaged', () => {
    const valid = rawWorkbook();
    const at = Array.from(valid).findIndex((_, i) => valid[i] === 0x50 && valid[i + 1] === 0x4b && valid[i + 2] === 1);
    expect(at).toBeGreaterThan(0);
    const damaged = Uint8Array.from(valid);
    damaged[at + 2] = 9;
    expect(readZipDirectory(damaged)).toEqual(UNREADABLE);
  });

  it('gives unreadable when the directory offset or entry count lies', () => {
    const valid = rawWorkbook();
    const end = valid.length - 22;
    const view = (copy: Uint8Array): DataView => new DataView(copy.buffer, copy.byteOffset, copy.byteLength);

    const badOffset = Uint8Array.from(valid);
    view(badOffset).setUint32(end + 16, 3, true);
    expect(readZipDirectory(badOffset)).toEqual(UNREADABLE);

    const tooMany = Uint8Array.from(valid);
    view(tooMany).setUint16(end + 8, 3, true);
    view(tooMany).setUint16(end + 10, 3, true);
    expect(readZipDirectory(tooMany)).toEqual(UNREADABLE);

    const tooFew = Uint8Array.from(valid);
    view(tooFew).setUint16(end + 8, 1, true);
    view(tooFew).setUint16(end + 10, 1, true);
    expect(readZipDirectory(tooFew)).toEqual(UNREADABLE);

    const badComment = Uint8Array.from(valid);
    view(badComment).setUint16(end + 20, 5, true);
    expect(readZipDirectory(badComment)).toEqual(UNREADABLE);
  });

  it('gives unreadable when an entry points at a damaged local header', () => {
    const valid = rawWorkbook();
    const damaged = Uint8Array.from(valid);
    damaged[0] = 0;
    expect(readZipDirectory(damaged)).toEqual(UNREADABLE);
  });

  it('accepts a declared total of exactly the limit and refuses one byte more', () => {
    expect(readZipDirectory(rawWorkbook(MAX_UNCOMPRESSED_BYTES - 8)).ok).toBe(true);
    expect(readZipDirectory(rawWorkbook(MAX_UNCOMPRESSED_BYTES - 7))).toEqual(UNREADABLE);
  });

  it('gives unreadable for a declared total above the limit spread over entries', () => {
    const big = 150 * 1048576;
    const zip = buildRawZip([
      { name: '[Content_Types].xml', data: bytes('<Types/>'), declaredBytes: big },
      { name: 'xl/workbook.xml', data: bytes('<workbook/>'), declaredBytes: big },
    ]);
    expect(readZipDirectory(zip)).toEqual(UNREADABLE);
  });

  it('gives unreadable for a zip64 size marker', () => {
    expect(readZipDirectory(rawWorkbook(0xffffffff))).toEqual(UNREADABLE);
  });

  it('gives unreadable for a zip64 end-of-central-directory locator', () => {
    const valid = rawWorkbook();
    const locator = new Uint8Array(20);
    new DataView(locator.buffer).setUint32(0, 0x07064b50, true);
    const end = valid.length - 22;
    const withLocator = Uint8Array.from([...valid.subarray(0, end), ...locator, ...valid.subarray(end)]);
    expect(readZipDirectory(withLocator)).toEqual(UNREADABLE);
  });

  it('gives not_workbook for a Word-like zip', () => {
    const word = buildZip([
      { name: '[Content_Types].xml', text: '<Types/>' },
      { name: 'word/document.xml', text: '<document/>' },
    ]);
    expect(readZipDirectory(word)).toEqual(NOT_WORKBOOK);
  });

  it('gives not_workbook when only one of the two workbook parts is present', () => {
    expect(readZipDirectory(buildZip([WORKBOOK_PARTS[0] as (typeof WORKBOOK_PARTS)[number]]))).toEqual(NOT_WORKBOOK);
    expect(readZipDirectory(buildZip([WORKBOOK_PARTS[1] as (typeof WORKBOOK_PARTS)[number]]))).toEqual(NOT_WORKBOOK);
  });

  it('gives unreadable for an OLE container, which has no zip directory', () => {
    expect(readZipDirectory(buildOle(['Workbook']))).toEqual(UNREADABLE);
  });
});
