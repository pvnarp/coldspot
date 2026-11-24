import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SAMPLE_WORKBOOKS } from '../../src/samples/manifest';
import { WORKBOOKS } from './fixtures';
import type { WorkbookFixture } from './fixtures';
import { TITLE, buildEntries, buildWorkbook, escapeXml } from './package';

const samplesDir = fileURLToPath(new URL('../../public/samples/', import.meta.url));
const decoder = new TextDecoder();

function fixtureFor(fileName: string): WorkbookFixture {
  const fixture = WORKBOOKS.find((w) => w.fileName === fileName);
  if (fixture === undefined) throw new Error(`No fixture for ${fileName}`);
  return fixture;
}

function partNames(fileName: string): string[] {
  return buildEntries(fixtureFor(fileName)).map((e) => e.name);
}

// The <f> element of one cell as written in the sheet XML: its text (XML-escaped) and its attributes.
function formulaOf(sheetXml: string, ref: string): { attrs: string; text: string } {
  const match = new RegExp(`<c r="${ref}"[^>]*>(?:<f([^>]*?)(?:/>|>([^<]*)</f>))`).exec(sheetXml);
  if (match === null) throw new Error(`No formula in ${ref}`);
  return { attrs: match[1] ?? '', text: match[2] ?? '' };
}

function entryText(fileName: string, part: string): string {
  const fixture = fixtureFor(fileName);
  const entry = buildEntries(fixture).find((e) => e.name === part);
  if (entry === undefined) throw new Error(`No part ${part} in ${fileName}`);
  return decoder.decode(entry.data);
}

// The part name of the worksheet called sheetName, found through workbook.xml and its relationships.
function sheetPart(fileName: string, sheetName: string): string {
  const workbook = entryText(fileName, 'xl/workbook.xml');
  const id = new RegExp(`<sheet name="${sheetName}"[^>]* r:id="(rId\\d+)"`).exec(workbook)?.[1];
  if (id === undefined) throw new Error(`No sheet ${sheetName} in ${fileName}`);
  const rels = entryText(fileName, 'xl/_rels/workbook.xml.rels');
  const target = new RegExp(`<Relationship Id="${id}" [^>]*Target="([^"]+)"`).exec(rels)?.[1];
  if (target === undefined) throw new Error(`No relationship ${id} in ${fileName}`);
  return `xl/${target}`;
}

// The numeric values of a single-column range such as A2:A4 on the named sheet, in cell order.
function numericKeys(fileName: string, sheetName: string, range: string): number[] {
  const bounds = /^([A-Z]+)(\d+):\1(\d+)$/.exec(range);
  if (bounds === null) throw new Error(`Not a single-column range: ${range}`);
  const column = bounds[1] ?? '';
  const sheet = entryText(fileName, sheetPart(fileName, sheetName));
  const keys: number[] = [];
  for (let row = Number(bounds[2]); row <= Number(bounds[3]); row++) {
    const match = new RegExp(`<c r="${column}${row}"[^>]*><v>([^<]*)</v>`).exec(sheet);
    const value = Number(match?.[1]);
    if (match === null || Number.isNaN(value)) throw new Error(`No numeric key in ${sheetName}!${column}${row}`);
    keys.push(value);
  }
  return keys;
}

function hasDescendingPair(keys: number[]): boolean {
  return keys.some((key, i) => i > 0 && key < (keys[i - 1] ?? Number.NEGATIVE_INFINITY));
}

describe('sample workbooks', () => {
  it('lists one fixture for each manifest entry', () => {
    expect(WORKBOOKS.map((w) => w.fileName).sort()).toEqual(SAMPLE_WORKBOOKS.map((s) => s.fileName).sort());
  });

  it('commits the same bytes the generator produces', () => {
    for (const fixture of WORKBOOKS) {
      const committed = readFileSync(`${samplesDir}${fixture.fileName}`);
      expect(Buffer.compare(committed, Buffer.from(buildWorkbook(fixture)))).toBe(0);
    }
  });

  it('builds the same bytes twice', () => {
    for (const fixture of WORKBOOKS) {
      expect(Buffer.compare(Buffer.from(buildWorkbook(fixture)), Buffer.from(buildWorkbook(fixture)))).toBe(0);
    }
  });

  it('sets the title property to "Invented test material" in every workbook', () => {
    expect(TITLE).toBe('Invented test material');
    for (const fixture of WORKBOOKS) {
      expect(entryText(fixture.fileName, 'docProps/core.xml')).toContain('<dc:title>Invented test material</dc:title>');
    }
  });

  it('starts every file with a zip signature', () => {
    for (const fixture of WORKBOOKS) {
      const bytes = readFileSync(`${samplesDir}${fixture.fileName}`);
      expect(bytes.subarray(0, 4).toString('hex')).toBe('504b0304');
    }
  });

  it('writes the raw parts the tour needs and none for the commission sheet', () => {
    const names = (file: string): string[] => partNames(file);
    const tour = names('findings-tour.xlsx');
    expect(tour).toContain('xl/vbaProject.bin');
    expect(tour).toContain('xl/externalLinks/externalLink1.xml');
    expect(tour).toContain('xl/pivotTables/pivotTable1.xml');
    const basic = names('commission-basic.xlsx');
    expect(basic.some((n) => /vbaProject|externalLink|pivot/.test(n))).toBe(false);
  });

  it('writes the array formula with its range cells', () => {
    const sheet = entryText('findings-tour.xlsx', 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<f t="array" ref="E2:E4">Data!A2:A4*2</f>');
    expect(sheet).toContain('<c r="E3"><v>20</v></c>');
    expect(sheet).toContain('<c r="E4"><v>40</v></c>');
  });

  it('PR #25 review round 1, should fix 4: links the workbook to the external link part and the link to its file', () => {
    const rels = entryText('findings-tour.xlsx', 'xl/_rels/workbook.xml.rels');
    expect(rels).toMatch(
      /<Relationship Id="(rId\d+)" Type="[^"]*\/externalLink" Target="externalLinks\/externalLink1\.xml"\/>/,
    );
    const id = /Id="(rId\d+)" Type="[^"]*\/externalLink" /.exec(rels)?.[1];
    expect(entryText('findings-tour.xlsx', 'xl/workbook.xml')).toContain(`<externalReference r:id="${id}"/>`);
    const linkRels = entryText('findings-tour.xlsx', 'xl/externalLinks/_rels/externalLink1.xml.rels');
    expect(linkRels).toContain('Target="invented-prices.xlsx" TargetMode="External"');
    expect(linkRels).toContain('/externalLinkPath"');
  });

  it('PR #25 review round 1, should fix 4: writes every formula and defined name task 12.1 lists on the tour', () => {
    const sheet = entryText('findings-tour.xlsx', 'xl/worksheets/sheet1.xml');
    const expected: Record<string, string> = {
      B2: 'VLOOKUP(15,Data!A2:B4,2,TRUE)',
      B3: 'RANK(Data!A2,Data!A2:A4)',
      B4: 'LOOKUP(15,Data!A2:A4,Data!B2:B4)',
      B5: '[1]Prices!$B$2*2',
      B6: 'B7+1',
      B7: 'B6+1',
      B8: '100/0',
      B9: 'TRUE',
      B10: 'NOW()',
      B11: 'MATCH(20,Data!A2:A4,"")',
      B12: 'LastKey+1',
      B13: 'NameA',
      B14: 'VLOOKUP(30,Data!A2:A2,1,FALSE)',
    };
    for (const [ref, text] of Object.entries(expected)) {
      expect(formulaOf(sheet, ref).text, ref).toBe(escapeXml(text));
    }
    const workbook = entryText('findings-tour.xlsx', 'xl/workbook.xml');
    expect(workbook).toContain('<definedName name="TRUE">Data!$A$2</definedName>');
    expect(workbook).toContain('<definedName name="LastKey">LOOKUP(9.99E+307,Data!$A$2:$A$4)</definedName>');
    expect(workbook).toContain('<definedName name="NameA">NameB+1</definedName>');
    expect(workbook).toContain('<definedName name="NameB">NameA+1</definedName>');
  });

  it('PR #25 review round 1, should fix 4: writes the commission lookups', () => {
    const sheet = entryText('commission-basic.xlsx', 'xl/worksheets/sheet1.xml');
    expect(formulaOf(sheet, 'C2').text).toBe('VLOOKUP(B2,Rates!$A$2:$B$4,2,TRUE)');
    expect(formulaOf(sheet, 'E4').text).toBe('MIN(D4,$F$2)');
  });

  it('PR #25 review round 2, should fix 1: the lookup keys used by Tour!B2 and Tour!B4 contain a descending pair', () => {
    const tour = entryText('findings-tour.xlsx', 'xl/worksheets/sheet1.xml');
    const approximate = /^VLOOKUP\([^,]+,Data!(A\d+:A\d+|[A-Z]+\d+:[A-Z]+\d+),\d+,TRUE\)$/.exec(formulaOf(tour, 'B2').text);
    const lookup = /^LOOKUP\([^,]+,Data!([A-Z]+\d+:[A-Z]+\d+),/.exec(formulaOf(tour, 'B4').text);
    expect(approximate, 'B2 is an approximate VLOOKUP over Data').not.toBeNull();
    expect(lookup, 'B4 is a LOOKUP over Data').not.toBeNull();
    // The first column of the VLOOKUP table holds its keys.
    const tableRange = /^([A-Z]+)(\d+):[A-Z]+(\d+)$/.exec(approximate?.[1] ?? '');
    const vlookupKeys = numericKeys('findings-tour.xlsx', 'Data', `${tableRange?.[1]}${tableRange?.[2]}:${tableRange?.[1]}${tableRange?.[3]}`);
    const lookupKeys = numericKeys('findings-tour.xlsx', 'Data', lookup?.[1] ?? '');
    expect(hasDescendingPair(vlookupKeys), `B2 keys ${vlookupKeys.join(',')}`).toBe(true);
    expect(hasDescendingPair(lookupKeys), `B4 keys ${lookupKeys.join(',')}`).toBe(true);
  });

  it('PR #25 review round 2, should fix 2: the external book id matches the relationship to invented-prices.xlsx', () => {
    const link = entryText('findings-tour.xlsx', 'xl/externalLinks/externalLink1.xml');
    const bookId = /<externalBook [^>]*r:id="(rId\d+)"/.exec(link)?.[1];
    expect(bookId, 'externalBook has an r:id').toBeDefined();
    const rels = entryText('findings-tour.xlsx', 'xl/externalLinks/_rels/externalLink1.xml.rels');
    const target = new RegExp(`<Relationship Id="${bookId}" [^>]*Target="invented-prices\\.xlsx"`);
    expect(rels).toMatch(target);
  });

  it('PR #25 review round 2, should fix 2: the Data worksheet relates to the pivot table and the cache source names Data', () => {
    const dataPart = sheetPart('findings-tour.xlsx', 'Data');
    const relsPart = dataPart.replace('worksheets/', 'worksheets/_rels/') + '.rels';
    const rels = entryText('findings-tour.xlsx', relsPart);
    expect(rels).toMatch(/Type="[^"]*\/pivotTable" Target="\.\.\/pivotTables\/pivotTable1\.xml"/);
    expect(partNames('findings-tour.xlsx')).toContain('xl/pivotTables/pivotTable1.xml');
    const cache = entryText('findings-tour.xlsx', 'xl/pivotCache/pivotCacheDefinition1.xml');
    expect(cache).toMatch(/<worksheetSource [^>]*sheet="Data"/);
  });

  it('PR #25 review round 1, blocking 2: writes a formula cell with no cached value', () => {
    const sheet = entryText('findings-tour.xlsx', 'xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<c r="B15"><f>SUM(Data!B2:B4)</f></c>');
  });

  it('PR #25 review round 1, blocking 2: stores an _xlfn. prefix in the formula XML', () => {
    const sheet = entryText('findings-tour.xlsx', 'xl/worksheets/sheet1.xml');
    expect(formulaOf(sheet, 'B16').text).toMatch(/^_xlfn\.IFS\(/);
  });

  it('PR #25 review round 1, blocking 2: keeps a trailing argument comma', () => {
    const sheet = entryText('findings-tour.xlsx', 'xl/worksheets/sheet1.xml');
    expect(formulaOf(sheet, 'B17').text).toBe('MATCH(2,Data!A2:A4,)');
  });

  it('PR #25 review round 1, blocking 2: writes a shared formula master and dependents that carry only si', () => {
    const sheet = entryText('findings-tour.xlsx', 'xl/worksheets/sheet1.xml');
    const master = formulaOf(sheet, 'G2');
    expect(master.attrs).toContain('t="shared"');
    expect(master.attrs).toContain('ref="G2:G4"');
    expect(master.attrs).toContain('si="0"');
    expect(master.text).not.toBe('');
    for (const ref of ['G3', 'G4']) {
      const dependent = formulaOf(sheet, ref);
      expect(dependent.attrs.trim()).toBe('t="shared" si="0"');
      expect(dependent.text).toBe('');
    }
  });

  it('PR #25 review round 1, blocking 2: writes a hidden sheet and a very hidden sheet', () => {
    const workbook = entryText('findings-tour.xlsx', 'xl/workbook.xml');
    expect(workbook).toMatch(/<sheet name="[^"]+" sheetId="\d+" state="hidden" r:id="rId\d+"\/>/);
    expect(workbook).toMatch(/<sheet name="[^"]+" sheetId="\d+" state="veryHidden" r:id="rId\d+"\/>/);
  });

  it('PR #25 review round 1, blocking 2: writes a sheet-local defined name', () => {
    const workbook = entryText('findings-tour.xlsx', 'xl/workbook.xml');
    expect(workbook).toMatch(/<definedName name="[^"]+" localSheetId="0">[^<]+<\/definedName>/);
  });

  it('PR #25 review round 1, nit 5: throws when a fixture is missing', () => {
    expect(() => partNames('no-such-sample.xlsx')).toThrow(/No fixture/);
  });
});
