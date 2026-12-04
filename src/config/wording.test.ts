import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Guided check UI, task 21.1 (Requirement 19). Scans README.md and .kiro/steering/product.md for
// the claims Coldspot must not make and for the statements it must make. Limits: this is a text
// scan of two files, not a review of every doc; the search of AGENTS.md, CLAUDE.md, docs/ and the
// other steering files was done by reading the task's report.

const ROOT = process.cwd();
const TAGLINE = 'AI writes the sheet, Coldspot tests it.';
const OLD_TAGLINE = 'AI writes the sheet, Coldspot proves it.';

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

const FILES: ReadonlyArray<readonly [string, string]> = [
  ['README.md', read('README.md')],
  ['.kiro/steering/product.md', read('.kiro/steering/product.md')],
];

// Sentences (split on . ! ? and line breaks) that name Coldspot or "we" and a banned verb.
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 0);
}

const PROVE_WORDS = /\b(proves?|proved|proven|proving)\b/i;
const CLAIM_WORDS = /\b(verif(?:y|ies|ied)|guarantee[sd]?|proves?|proved|proven)\b/i;
// The README may say what Coldspot does not do ("does not prove a sheet correct").
const NEGATED = /\b(does not|doesn't|do not|never|cannot|can't|not)\b[^.]*$/i;

function claimsAbout(text: string, words: RegExp): string[] {
  return sentences(text).filter((s) => {
    const m = words.exec(s);
    if (m === null) return false;
    if (!/coldspot/i.test(s)) return false;
    return !NEGATED.test(s.slice(0, m.index + m[0].length));
  });
}

describe('wording scan (Requirement 19)', () => {
  it('has the tagline in README.md and product.md', () => {
    for (const [name, text] of FILES) {
      expect(text, name).toContain(TAGLINE);
    }
  });

  it('does not hold the old tagline anywhere in the two files', () => {
    for (const [name, text] of FILES) {
      expect(text, name).not.toContain(OLD_TAGLINE);
      expect(text, name).not.toMatch(/Coldspot proves it/i);
    }
  });

  it('never uses proves, proved or proven of Coldspot', () => {
    for (const [name, text] of FILES) {
      expect(claimsAbout(text, PROVE_WORDS), name).toEqual([]);
    }
  });

  it('never says Coldspot verifies or guarantees', () => {
    for (const [name, text] of FILES) {
      expect(claimsAbout(text, CLAIM_WORDS), name).toEqual([]);
    }
  });

  it('holds no em dash and no en dash', () => {
    for (const [name, text] of FILES) {
      expect(text.includes('\u2014'), `${name} em dash`).toBe(false);
      expect(text.includes('\u2013'), `${name} en dash`).toBe(false);
    }
  });

  it('first paragraph of the README states Requirement 19, criterion 1', () => {
    const readme = read('README.md');
    const paragraphs = readme.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' '));
    const first = paragraphs.find((p) => p.includes('Coldspot tests a spreadsheet')) ?? '';
    expect(first).toMatch(/tests a spreadsheet's formulas with generated inputs/);
    expect(first).toMatch(/smallest breaking input it found/);
    expect(first).toMatch(/It tests a sheet\./);
    expect(first).toMatch(/does not prove a sheet correct/);
  });

  it('README says what a held rule means and where the ghost is (criteria 3 and 4)', () => {
    const text = read('README.md').replace(/\s+/g, ' ');
    expect(text).toMatch(/no break was found in the scenarios tried/);
    expect(text).toMatch(/Other inputs were not tried/);
    expect(text).toMatch(/a marker on a map of the workbook and on the name of the broken cell/);
    expect(text).toMatch(/not drawn over the original spreadsheet grid/);
  });

  it('the scan itself catches planted claims', () => {
    expect(claimsAbout('Coldspot proves your sheet is right.', PROVE_WORDS)).toHaveLength(1);
    expect(claimsAbout('Coldspot verifies every formula.', CLAIM_WORDS)).toHaveLength(1);
    expect(claimsAbout('Coldspot guarantees a sheet.', CLAIM_WORDS)).toHaveLength(1);
    expect(claimsAbout('Coldspot does not prove a sheet correct.', PROVE_WORDS)).toEqual([]);
    expect(claimsAbout('It tests a sheet.', CLAIM_WORDS)).toEqual([]);
  });
});
