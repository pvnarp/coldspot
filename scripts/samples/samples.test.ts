import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SAMPLE_WORKBOOKS } from '../../src/samples/manifest';
import { WORKBOOKS } from './fixtures';
import { TITLE, buildEntries, buildWorkbook } from './package';

const samplesDir = fileURLToPath(new URL('../../public/samples/', import.meta.url));
const decoder = new TextDecoder();

function entryText(fileName: string, part: string): string {
  const fixture = WORKBOOKS.find((w) => w.fileName === fileName);
  if (fixture === undefined) throw new Error(`No fixture for ${fileName}`);
  const entry = buildEntries(fixture).find((e) => e.name === part);
  if (entry === undefined) throw new Error(`No part ${part} in ${fileName}`);
  return decoder.decode(entry.data);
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
    const names = (file: string): string[] => {
      const fixture = WORKBOOKS.find((w) => w.fileName === file);
      return fixture === undefined ? [] : buildEntries(fixture).map((e) => e.name);
    };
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
});
