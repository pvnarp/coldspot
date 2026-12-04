// Task 27.3: each bundled rule validates against its own sample, and the manifest labels hold
// (Requirement 5 criterion 7, Requirement 18 criteria 1 and 2). Reads the real sample files.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { importWorkbook } from '../../import/importWorkbook';
import type { CellModel, WorkbookModel } from '../../model/workbook';
import { SAMPLE_WORKBOOKS, SOURCE_NOTES, type SampleId } from '../../samples/manifest';
import { validateBinding } from '../binding/validate';
import { buildCellIndex } from '../cellIndex';
import { BUNDLED_RULES } from './bundledRules';

const root: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../..');

function manifestEntry(id: SampleId): (typeof SAMPLE_WORKBOOKS)[number] {
  const entry = SAMPLE_WORKBOOKS.find((s) => s.id === id);
  if (entry === undefined) throw new Error(`no manifest entry for ${id}`);
  return entry;
}

function sampleModel(id: SampleId): WorkbookModel {
  const fileName = manifestEntry(id).fileName;
  const outcome = importWorkbook(new Uint8Array(readFileSync(resolve(root, 'public/samples', fileName))), fileName);
  if (!outcome.ok) throw new Error(`${fileName} did not import`);
  return outcome.model;
}

function cellOf(model: WorkbookModel, sheet: string, address: string): CellModel | undefined {
  return model.sheets.find((s) => s.name === sheet)?.cells.find((c) => c.address === address);
}

describe('Property 32 (sample part): each bundled rule validates against its own sample', () => {
  for (const entry of BUNDLED_RULES) {
    it(`${entry.sampleId}: validateBinding accepts the rule`, () => {
      const result = validateBinding(entry.spec, buildCellIndex(sampleModel(entry.sampleId)));
      expect(result.ok ? 'ok' : result.issues).toBe('ok');
    });
  }

  it('has a bundled rule for exactly the four new samples', () => {
    expect(BUNDLED_RULES.map((e) => e.sampleId)).toEqual([
      'commission-ai-built',
      'commission-correct',
      'planted-more-sales-less-pay',
      'planted-clean',
    ]);
  });
});

describe('manifest labels of the four bundled samples (Requirement 18, criteria 1 and 2)', () => {
  for (const entry of BUNDLED_RULES) {
    it(`${entry.sampleId} is labelled invented test material`, () => {
      expect(manifestEntry(entry.sampleId).description).toMatch(/^Invented test material:/);
    });
  }

  for (const id of ['commission-ai-built', 'commission-correct'] as const) {
    it(`${id} carries the Source_Plan credit and the date it was read in SOURCE_NOTES (K1)`, () => {
      const text = SOURCE_NOTES[id] ?? '';
      expect(text).toContain('Exhibit 10.7');
      expect(text).toContain('"2008 Sales Commission Plan"');
      expect(text).toContain('EX-10.7');
      expect(text).toContain('filed 2008-05-09 with a Form 10-Q');
      expect(text).toContain('accession number 0001193125-08-109389');
      expect(text).toContain('read 2026-11-13 from sec.gov');
      expect(text).toContain("Not a real user's sheet.");
    });
  }
});

describe('the planted pair uses a three-tier table', () => {
  for (const id of ['planted-more-sales-less-pay', 'planted-clean'] as const) {
    it(`${id}: Plan rows 2 to 4 hold tiers 1, 2 and 3, each with a rate, and no fourth tier`, () => {
      const model = sampleModel(id);
      const numberAt = (address: string): number | undefined => {
        const cell = cellOf(model, 'Plan', address);
        return cell?.kind === 'constant' && cell.value.type === 'number' ? cell.value.value : undefined;
      };
      expect([numberAt('A2'), numberAt('A3'), numberAt('A4')]).toEqual([1, 2, 3]);
      expect([numberAt('D2'), numberAt('D3'), numberAt('D4')]).toEqual([0.08, 0.1, 0.12]);
      expect(cellOf(model, 'Plan', 'A5')).toBeUndefined();
    });
  }
});
