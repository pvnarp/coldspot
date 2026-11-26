import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUNDLED_RULES } from './bundledRules';
import { AI_BUILT_CELLS, CORRECT_CELLS, PENDING, PLANTED_CELLS } from './sampleAddresses';
import type { CellInput } from '../types';

const samplesDir: string = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../public/samples');

/** The four new sample ids, as the bundled table names them (NEW_SAMPLE_IDS was removed in task 22.2). */
const NEW_SAMPLE_IDS: readonly string[] = BUNDLED_RULES.map((entry) => entry.sampleId);

function isPending(cell: CellInput): boolean {
  return cell.sheet === PENDING.sheet && cell.address === PENDING.address;
}

/** The real cell groups the guard reads. */
const CELL_GROUPS: readonly object[] = [AI_BUILT_CELLS, CORRECT_CELLS, PLANTED_CELLS];

/** True when any cell of the given groups is still PENDING. The default is the real three groups. */
function anyCellPending(groups: readonly object[] = CELL_GROUPS): boolean {
  return groups.flatMap((group) => Object.values(group) as CellInput[]).some(isPending);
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
    // The scan reads the real samples folder: a spec 1 sample is there (PR #50 review round 1,
    // should fix 4).
    expect(listing).toContain('commission-basic.xlsx');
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

  it('reads every real cell group, each one once (PR #50 review round 2, should fix 2)', () => {
    expect(CELL_GROUPS).toHaveLength(3);
    expect(CELL_GROUPS[0]).toBe(AI_BUILT_CELLS);
    expect(CELL_GROUPS[1]).toBe(CORRECT_CELLS);
    expect(CELL_GROUPS[2]).toBe(PLANTED_CELLS);
  });

  it('finds a PENDING cell among filled ones through the same check the real test uses', () => {
    const filled: CellInput = { sheet: 'Sheet1', address: 'A1' };
    expect(anyCellPending([{ a: filled }, { b: filled, c: PENDING }])).toBe(true);
    expect(anyCellPending([{ a: filled }, { b: filled }])).toBe(false);
    expect(guardViolations(['planted-clean.xlsx'], anyCellPending([{ c: PENDING }]))).toEqual(['planted-clean.xlsx']);
  });

  it('detects a PENDING cell and a filled cell', () => {
    expect(isPending(PENDING)).toBe(true);
    expect(isPending({ sheet: 'Sheet1', address: 'A1' })).toBe(false);
  });
});
