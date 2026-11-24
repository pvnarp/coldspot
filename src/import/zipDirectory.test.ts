import { describe, expect, it } from 'vitest';
import { buildOle, buildRawZip, buildZip, WORKBOOK_PARTS, type RawZipEntry } from '../testing/packageBuilder';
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

describe('PR #26 review round 1, blocking 6: local headers agree with the central directory', () => {
  const content = bytes('<workbook/>');
  const entry = (extra: Partial<RawZipEntry>): Uint8Array =>
    buildRawZip([{ name: '[Content_Types].xml', data: bytes('<Types/>') }, { name: 'xl/workbook.xml', data: content, ...extra }]);

  it('gives unreadable when a local uncompressed size differs from the central one', () => {
    for (const method of ['stored', 'deflated'] as const) {
      expect(readZipDirectory(entry({ method, localBytes: content.length + 1 }))).toEqual(UNREADABLE);
    }
  });

  it('gives unreadable when a local compressed size differs from the central one', () => {
    for (const method of ['stored', 'deflated'] as const) {
      expect(readZipDirectory(entry({ method, localCompressedBytes: 3 }))).toEqual(UNREADABLE);
    }
  });

  it('counts the sizes the inflater would use: a local size above the limit gives unreadable', () => {
    expect(readZipDirectory(entry({ method: 'deflated', localBytes: MAX_UNCOMPRESSED_BYTES + 1 }))).toEqual(UNREADABLE);
  });

  it('accepts a data descriptor entry whose local sizes are zero and whose descriptor agrees', () => {
    for (const descriptor of ['signed', 'unsigned'] as const) {
      expect(readZipDirectory(entry({ method: 'deflated', descriptor })).ok).toBe(true);
    }
  });

  it('gives unreadable for a data descriptor entry with local sizes that are not zero and not the central sizes', () => {
    expect(readZipDirectory(entry({ method: 'deflated', descriptor: 'signed', localBytes: 77 }))).toEqual(UNREADABLE);
  });

  it('gives unreadable when the descriptor sizes disagree with the central directory', () => {
    for (const descriptor of ['signed', 'unsigned'] as const) {
      expect(
        readZipDirectory(entry({ method: 'deflated', descriptor, descriptorBytes: content.length + 1 })),
      ).toEqual(UNREADABLE);
    }
  });

  it('accepts a stored data descriptor entry whose local sizes are zero and whose descriptor agrees (ExcelJS streaming writer, store: true)', () => {
    // Round 1 test name: "gives unreadable for a stored data descriptor entry, whose local size SheetJS
    // would read as zero". Old expectation: UNREADABLE. New expectation: ok. Why: round 2 blocking 3,
    // the entry is valid and the importer hands SheetJS a copy with the local sizes filled in.
    for (const descriptor of ['signed', 'unsigned'] as const) {
      expect(readZipDirectory(entry({ method: 'stored', descriptor })).ok).toBe(true);
    }
  });

  it('gives unreadable for a stored data descriptor entry whose descriptor disagrees with the central directory', () => {
    for (const descriptor of ['signed', 'unsigned'] as const) {
      expect(
        readZipDirectory(entry({ method: 'stored', descriptor, descriptorBytes: content.length + 1 })),
      ).toEqual(UNREADABLE);
    }
  });

  it('gives unreadable for a stored data descriptor entry whose central sizes differ from each other', () => {
    expect(readZipDirectory(entry({ method: 'stored', descriptor: 'signed', declaredCompressedBytes: 3 }))).toEqual(
      UNREADABLE,
    );
  });

  it('gives unreadable when an entry claims more data than lies before the central directory', () => {
    expect(readZipDirectory(entry({ declaredCompressedBytes: 0x00ffffff }))).toEqual(UNREADABLE);
  });

  it('gives unreadable for a zip64 extra field in either header', () => {
    const zip64 = Uint8Array.from([1, 0, 16, 0, ...new Array<number>(16).fill(0)]);
    expect(readZipDirectory(entry({ extraField: zip64 }))).toEqual(UNREADABLE);
  });

  it('PR #26 review round 2, nit 10: a zip64 extra field in the local header only is unreadable', () => {
    const zip64 = Uint8Array.from([1, 0, 16, 0, ...new Array<number>(16).fill(0)]);
    expect(readZipDirectory(entry({ localExtraField: zip64 }))).toEqual(UNREADABLE);
  });

  it('PR #26 review round 2, nit 10: a zip64 extra field in the central directory only is unreadable', () => {
    const zip64 = Uint8Array.from([1, 0, 16, 0, ...new Array<number>(16).fill(0)]);
    expect(readZipDirectory(entry({ centralExtraField: zip64 }))).toEqual(UNREADABLE);
  });

  it('accepts an extra field that is not zip64', () => {
    const timestamp = Uint8Array.from([0x55, 0x54, 5, 0, 1, 0, 0, 0, 0]);
    expect(readZipDirectory(entry({ extraField: timestamp })).ok).toBe(true);
  });
});

describe('PR #26 review round 1, should fix 13: the end record scan keeps going past a false candidate', () => {
  const entries = [
    { name: '[Content_Types].xml', data: bytes('<Types/>') },
    { name: 'xl/workbook.xml', data: bytes('<workbook/>') },
  ];
  const signature = [0x50, 0x4b, 0x05, 0x06];

  it('reads the real end record when the archive comment holds the signature', () => {
    for (const comment of [
      Uint8Array.from([...signature, ...new Array<number>(18).fill(0)]),
      Uint8Array.from([...signature, 1, 2, 3]),
      Uint8Array.from([7, 7, ...signature, ...new Array<number>(18).fill(9), 7]),
      Uint8Array.from([...signature, ...signature, ...signature]),
    ]) {
      const result = readZipDirectory(buildRawZip(entries, comment));
      expect(result.ok).toBe(true);
    }
  });

  it('still gives unreadable when no candidate is valid', () => {
    const valid = buildRawZip(entries, Uint8Array.from([...signature, 1, 2, 3]));
    const damaged = Uint8Array.from(valid);
    const at = valid.length - 3 - 4 - 22;
    damaged[at + 16] = 0xee;
    expect(readZipDirectory(damaged)).toEqual(UNREADABLE);
  });
});

describe('PR #26 review round 2, blocking 4: the CRC fields of the local header and the descriptor match the directory', () => {
  const content = bytes('<workbook/>');
  const entry = (extra: Partial<RawZipEntry>): Uint8Array =>
    buildRawZip([{ name: '[Content_Types].xml', data: bytes('<Types/>') }, { name: 'xl/workbook.xml', data: content, ...extra }]);

  it('gives unreadable when the local header CRC differs from the central one (no descriptor)', () => {
    for (const method of ['stored', 'deflated'] as const) {
      expect(readZipDirectory(entry({ method, localCrc32: 0x12345678 }))).toEqual(UNREADABLE);
    }
  });

  it('gives unreadable when the descriptor CRC differs from the central one', () => {
    for (const method of ['stored', 'deflated'] as const) {
      for (const descriptor of ['signed', 'unsigned'] as const) {
        expect(readZipDirectory(entry({ method, descriptor, descriptorCrc32: 0x12345678 }))).toEqual(UNREADABLE);
      }
    }
  });

  it('control: matching CRC fields are accepted', () => {
    expect(readZipDirectory(entry({ method: 'deflated' })).ok).toBe(true);
    expect(readZipDirectory(entry({ method: 'deflated', descriptor: 'signed' })).ok).toBe(true);
  });
});
