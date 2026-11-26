// PR #52 review round 1: the AI-built copy is the owner's package with only its inputs and title
// set (blocking 1), and the source reader refuses bytes it cannot trust (should fix 1).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SOURCE_SHA256, editSheet, readSource, readZipEntries } from './aiBuiltSource';
import { COMMISSION_AI_BUILT, COMMISSION_CORRECT } from './fixtures';
import { buildEntries, zipStored } from './package';

const SHEET = 'xl/worksheets/sheet1.xml';
const CORE = 'docProps/core.xml';
const decoder = new TextDecoder();
const text = (data: Uint8Array): string => decoder.decode(data);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// The sheet XML with the cells B19 to B30 taken out, so the rest can be compared.
function withoutInputs(xml: string): string {
  return xml.replace(/<c r="B(19|2[0-9]|30)"[^>]*?(?:\/>|>.*?<\/c>)/g, '');
}

function inputCell(xml: string, row: number): string {
  const match = new RegExp(`<c r="B${row}"[^>]*?(?:/>|>.*?</c>)`).exec(xml);
  if (match === null) throw new Error(`no B${row}`);
  return match[0];
}

describe('PR #52 review round 1, blocking 1: the AI-built copy keeps the owner package', () => {
  const source = readZipEntries(readSource());
  const built = buildEntries(COMMISSION_AI_BUILT);
  const part = (entries: { name: string; data: Uint8Array }[], name: string): string => {
    const entry = entries.find((e) => e.name === name);
    if (entry === undefined) throw new Error(`no ${name}`);
    return text(entry.data);
  };

  it('has the same parts in the same order, and every part but the sheet and the core properties is unchanged', () => {
    expect(built.map((e) => e.name)).toEqual(source.map((e) => e.name));
    for (const entry of source) {
      if (entry.name === SHEET || entry.name === CORE) continue;
      expect(text(built.find((e) => e.name === entry.name)?.data ?? new Uint8Array()), entry.name).toBe(text(entry.data));
    }
  });

  it('changes only the values of B19 to B30 in the sheet, keeping each cell style', () => {
    const before = part(source, SHEET);
    const after = part(built, SHEET);
    expect(withoutInputs(after)).toBe(withoutInputs(before));
    for (let row = 19; row <= 30; row++) {
      const style = /\ss="(\d+)"/.exec(inputCell(before, row))?.[1];
      expect(style, `B${row}`).toBeDefined();
      expect(inputCell(after, row)).toBe(`<c r="B${row}" s="${style ?? ''}" t="n"><v>${row === 19 ? 10_000_000 : 0}</v></c>`);
    }
  });

  it('adds only the title to the core properties', () => {
    const after = part(built, CORE);
    expect(after).toContain('<dc:title>Invented test material</dc:title>');
    const back = after
      .replace('<dc:title>Invented test material</dc:title>', '')
      .replace(' xmlns:dc="http://purl.org/dc/elements/1.1/"', '');
    expect(back).toBe(part(source, CORE));
  });

  it('builds the correct sheet on the same package, so its styles are the owner styles', () => {
    const correct = buildEntries(COMMISSION_CORRECT);
    expect(correct.map((e) => e.name)).toEqual(source.map((e) => e.name));
    expect(part(correct, 'xl/styles.xml')).toBe(part(source, 'xl/styles.xml'));
  });
});

describe('PR #52 review round 1, should fix 1: the source reader fails loudly', () => {
  it('pins the source digest', () => {
    expect(sha256(readSource())).toBe(SOURCE_SHA256);
  });

  it('refuses source bytes whose digest has changed', () => {
    const bytes = new Uint8Array(readSource());
    bytes[100] = (bytes[100] ?? 0) ^ 0xff;
    expect(() => readZipEntries(bytes)).toThrow(/changed/);
  });

  it('refuses an entry whose content does not match its CRC', () => {
    const zip = zipStored([{ name: 'a.xml', data: new TextEncoder().encode('<a>hello</a>') }]);
    zip[30 + 'a.xml'.length + 1] = 0x41;
    expect(() => readZipEntries(zip, sha256(zip))).toThrow(/CRC/);
  });

  it('refuses an edit of a cell the sheet does not have, or has twice', () => {
    const xml = '<sheetData><row r="1"><c r="A1" s="2"><v>1</v></c><c r="A1"><v>2</v></c></row></sheetData>';
    expect(() => editSheet(xml, new Map([['B1', { kind: 'number', value: 3 }]]))).toThrow(/B1/);
    expect(() => editSheet(xml, new Map([['A1', { kind: 'number', value: 3 }]]))).toThrow(/A1/);
  });

  it('keeps the style of an edited cell and writes a formula with an empty value, as the source does', () => {
    const xml = '<c r="A1" s="2" t="n"><v>1</v></c><c r="A2" s="3"><f>A1</f><v></v></c>';
    expect(editSheet(xml, new Map([['A1', { kind: 'formula', formula: 'A2<1' }], ['A2', { kind: 'number', value: 0.5 }]]))).toBe(
      '<c r="A1" s="2"><f>A2&lt;1</f><v></v></c><c r="A2" s="3" t="n"><v>0.5</v></c>',
    );
  });
});
