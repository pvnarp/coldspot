import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SAMPLE_WORKBOOKS } from './manifest';

const samplesDir: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../public/samples');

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
