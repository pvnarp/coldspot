import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { NEW_SAMPLE_IDS } from './bundledRules';
import { AI_BUILT_CELLS, CORRECT_CELLS, PENDING, PLANTED_CELLS } from './sampleAddresses';
import type { CellInput } from '../types';

const samplesDir: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../public/samples');

function isPending(cell: CellInput): boolean {
  return cell.sheet === PENDING.sheet && cell.address === PENDING.address;
}

function anyCellPending(): boolean {
  const cells: CellInput[] = [
    ...Object.values(AI_BUILT_CELLS),
    ...Object.values(CORRECT_CELLS),
    ...Object.values(PLANTED_CELLS),
  ];
  return cells.some(isPending);
}

/** Files in a directory listing that belong to one of the four new sample ids. */
function newSampleFiles(listing: readonly string[]): string[] {
  return listing.filter((name) => NEW_SAMPLE_IDS.some((id) => name === id || name.startsWith(`${id}.`)));
}

/** The guard rule: a violation is a new sample file while a placeholder remains. */
function guardViolations(listing: readonly string[], placeholderRemains: boolean): string[] {
  return placeholderRemains ? newSampleFiles(listing) : [];
}

describe('placeholder guard', () => {
  it('finds no file for a new sample id while a cell is still PENDING (18.1)', () => {
    const listing: string[] = readdirSync(samplesDir);
    expect(guardViolations(listing, anyCellPending())).toEqual([]);
  });

  describe('self-test with a fake directory listing', () => {
    it('reports a planted violation: a new id file while a cell is PENDING', () => {
      const listing = ['commission-basic.xlsx', 'findings-tour.xlsx', 'planted-clean.xlsx'];
      expect(guardViolations(listing, true)).toEqual(['planted-clean.xlsx']);
    });

    it('reports a file for each of the four new ids', () => {
      const listing = NEW_SAMPLE_IDS.map((id) => `${id}.xlsx`);
      expect(guardViolations(listing, true)).toEqual(listing);
    });

    it('reports nothing when only the spec 1 samples exist', () => {
      expect(guardViolations(['commission-basic.xlsx', 'findings-tour.xlsx'], true)).toEqual([]);
    });

    it('reports nothing once no cell is PENDING', () => {
      expect(guardViolations(['planted-clean.xlsx'], false)).toEqual([]);
    });

    it('does not match an id that is only a prefix of another name', () => {
      expect(newSampleFiles(['planted-clean-extra.xlsx'])).toEqual([]);
    });
  });

  it('detects a PENDING cell and a filled cell', () => {
    expect(isPending(PENDING)).toBe(true);
    expect(isPending({ sheet: 'Sheet1', address: 'A1' })).toBe(false);
  });
});
