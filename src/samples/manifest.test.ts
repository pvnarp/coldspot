import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SAMPLE_WORKBOOKS, SOURCE_NOTES } from './manifest';

const samplesDir: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../public/samples');

describe('rules-check sample entries (task 22.2, Requirement 18, criterion 2)', () => {
  const ids = ['commission-ai-built', 'commission-correct', 'planted-more-sales-less-pay', 'planted-clean'];
  const entry = (id: string): (typeof SAMPLE_WORKBOOKS)[number] | undefined =>
    SAMPLE_WORKBOOKS.find((s) => s.id === id);

  it('lists the four new ids', () => {
    for (const id of ids) expect(entry(id), id).toBeDefined();
  });

  it('labels each new entry as invented test material', () => {
    for (const id of ids) expect(entry(id)?.description.startsWith('Invented test material'), id).toBe(true);
  });

  it('keeps the Source_Plan credit and the date read in SOURCE_NOTES, not on the card (K1)', () => {
    for (const id of ['commission-ai-built', 'commission-correct']) {
      const note = SOURCE_NOTES[id] ?? '';
      expect(note).toContain('Exhibit 10.7, "2008 Sales Commission Plan"');
      expect(note).toContain('document type EX-10.7');
      expect(note).toContain('filed 2008-05-09 with a Form 10-Q');
      expect(note).toContain('accession number 0001193125-08-109389');
      expect(note).toContain('read 2026-11-13 from sec.gov');
      expect(note).toContain("Not a real user's sheet.");
      const description = entry(id)?.description ?? '';
      expect(description).not.toMatch(/Exhibit|accession|EX-10|sec\.gov/i);
      expect(description.length).toBeLessThanOrEqual(100);
    }
  });
});

describe('sample manifest', () => {
  it('lists at least one sample workbook (2.1)', () => {
    expect(SAMPLE_WORKBOOKS.length).toBeGreaterThanOrEqual(1);
  });

  it.each(SAMPLE_WORKBOOKS.map((s) => [s.id, s] as const))(
    'entry %s has a non-empty id, label, description and file name',
    (_id, sample) => {
      expect(sample.id.trim()).not.toBe('');
      expect(sample.label.trim()).not.toBe('');
      expect(sample.description.trim()).not.toBe('');
      expect(sample.fileName.trim()).not.toBe('');
    },
  );

  it.each(SAMPLE_WORKBOOKS.map((s) => [s.id, s] as const))(
    'entry %s file exists under public/samples and is not empty',
    (_id, sample) => {
      expect(sample.fileName).toMatch(/^[A-Za-z0-9_-]+\.xlsx$/);
      const path: string = resolve(samplesDir, sample.fileName);
      expect(existsSync(path)).toBe(true);
      expect(statSync(path).size).toBeGreaterThan(0);
    },
  );

  it.each(SAMPLE_WORKBOOKS.map((s) => [s.id, s] as const))(
    'PR #25 review round 2, nit: entry %s label or description contains "Invented test material" (2.2, 12.2)',
    (_id, sample) => {
      const phrase = 'Invented test material';
      expect(sample.label.includes(phrase) || sample.description.includes(phrase)).toBe(true);
    },
  );

  it('has unique ids and unique file names', () => {
    const ids: string[] = SAMPLE_WORKBOOKS.map((s) => s.id);
    const files: string[] = SAMPLE_WORKBOOKS.map((s) => s.fileName);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(files).size).toBe(files.length);
  });
});
