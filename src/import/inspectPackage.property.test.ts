import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbPackageSpec,
  buildPackage,
  packageBytes,
  pivotEntry,
  type BuiltPackage,
  type PackageSpec,
} from '../testing/arbPackage';
import { importWorkbook } from './importWorkbook';
import { inspectPackage } from './inspectPackage';
import type { Finding } from '../model/findings';

// A deterministic permutation from a seed (linear congruential steps), so the entry order of the
// package varies between runs and shrinks with the seed.
function shuffleBy(names: string[], seed: number): string[] {
  const result = [...names];
  let state = seed >>> 0;
  for (let i = result.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    const held = result[i] as string;
    result[i] = result[j] as string;
    result[j] = held;
  }
  return result;
}

// Expected notice texts, written out here from the requirement wording, not taken from findings.ts.
const MACROS_TEXT = 'This file has macros. Coldspot does not run macros.';
const LINKS_TEXT = 'This file links to other files. Coldspot does not follow links to other files.';

function pivotText(sheet: string | undefined): string {
  return sheet === undefined
    ? 'A sheet in this file has a pivot table. Coldspot does not test pivot tables.'
    : `Sheet "${sheet}" has a pivot table. Coldspot does not test pivot tables.`;
}

// Fixed examples that fast-check runs first, before the random runs, through the same property.
// They make the coverage counters below deterministic: a package with no feature at all
// (`noNotice`) comes up in only about 1.4% of generated specs (macros none, no pivot, no link;
// measured over 30000 samples), so 300 random runs alone missed it in about 1.4% of executions.
// The second and third examples reach every other counter.
const COVERAGE_EXAMPLES: [PackageSpec, number][] = [
  [{ macros: 'none', macroSheetCount: 1, sheetNames: ['Sheet1'], pivots: [], links: [], noise: [] }, 1],
  [
    {
      macros: 'vbaProject',
      macroSheetCount: 1,
      sheetNames: ['Sheet1', 'Sheet2'],
      pivots: [
        { part: 1, mapping: 'mapped', sheetIndex: 0, rooted: true },
        { part: 2, mapping: 'unmapped', sheetIndex: 1, rooted: true },
        { part: 3, mapping: 'otherTarget', sheetIndex: 0, rooted: true },
      ],
      links: [
        { part: 1, file: 'other.xlsx', form: 'plain' },
        { part: 2, file: null, form: 'plain' },
      ],
      noise: [],
    },
    2,
  ],
  [{ macros: 'macrosheets', macroSheetCount: 1, sheetNames: ['Sheet1'], pivots: [], links: [], noise: [] }, 3],
];

interface Expected {
  readonly notices: Finding[];
  readonly links: { index: number; file: string | null }[];
}

// The reference reads the spec, never the entry names, and lists pivot notices in the order the
// pivot parts appear in the package.
function expectedFor(spec: PackageSpec, built: BuiltPackage): Expected {
  const notices: Finding[] = [];
  if (spec.macros !== 'none') {
    notices.push({ kind: 'outOfScope', feature: 'macros', message: MACROS_TEXT });
  }
  const ordered = [...spec.pivots].sort(
    (a, b) => built.entryNames.indexOf(pivotEntry(a.part)) - built.entryNames.indexOf(pivotEntry(b.part)),
  );
  for (const pivot of ordered) {
    if (pivot.mapping === 'mapped') {
      const sheet = spec.sheetNames[pivot.sheetIndex] as string;
      notices.push({ kind: 'outOfScope', feature: 'pivotTable', sheet, message: pivotText(sheet) });
    } else {
      notices.push({ kind: 'outOfScope', feature: 'pivotTable', message: pivotText(undefined) });
    }
  }
  if (spec.links.length > 0) {
    notices.push({ kind: 'outOfScope', feature: 'externalLink', message: LINKS_TEXT });
  }
  const links = spec.links.map((link, i) => ({
    index: i + 1,
    file: link.file === null ? null : link.file,
  }));
  return { notices, links };
}

describe('Property 24: Out-of-scope notices match the package contents', () => {
  // Feature: workbook-import-formula-runner, Property 24: Out-of-scope notices match the package contents
  // The same claim for importWorkbook is checked below: the generated packages are also built into
  // zip bytes and imported, and a model comes back with the same notices and links.
  it('Feature: workbook-import-formula-runner, Property 24: Out-of-scope notices match the package contents', () => {
    const seen = {
      macrosNone: 0,
      vba: 0,
      macroSheets: 0,
      pivotMapped: 0,
      pivotUnmapped: 0,
      pivotOther: 0,
      linkKnown: 0,
      linkUnknown: 0,
      noNotice: 0,
      allThree: 0,
    };
    fc.assert(
      fc.property(arbPackageSpec, fc.integer({ min: 0, max: 0xffffffff }), (spec, seed) => {
        const built = buildPackage(spec, (names) => shuffleBy(names, seed));
        const expected = expectedFor(spec, built);

        const result = inspectPackage(built.entryNames, (name) => built.parts.get(name));

        expect(result.notices).toEqual(expected.notices);
        expect(result.externalLinks).toEqual(expected.links);
        // Notices count: one macros, one per pivot, one link notice at most.
        expect(result.notices.length).toBe(
          (spec.macros === 'none' ? 0 : 1) + spec.pivots.length + (spec.links.length > 0 ? 1 : 0),
        );

        if (spec.macros === 'none') seen.macrosNone += 1;
        if (spec.macros === 'vbaProject') seen.vba += 1;
        if (spec.macros === 'macrosheets') seen.macroSheets += 1;
        for (const pivot of spec.pivots) {
          if (pivot.mapping === 'mapped') seen.pivotMapped += 1;
          else if (pivot.mapping === 'unmapped') seen.pivotUnmapped += 1;
          else seen.pivotOther += 1;
        }
        for (const link of spec.links) {
          if (link.file === null) seen.linkUnknown += 1;
          else seen.linkKnown += 1;
        }
        if (result.notices.length === 0) seen.noNotice += 1;
        if (spec.macros !== 'none' && spec.pivots.length > 0 && spec.links.length > 0) seen.allThree += 1;
      }),
      { numRuns: 300, examples: COVERAGE_EXAMPLES },
    );
    for (const [name, count] of Object.entries(seen)) {
      expect(count, `no case in this suite (generated or fixed) exercised ${name}`).toBeGreaterThan(0);
    }

    // The same packages through importWorkbook: a model comes back whenever notices exist (and in fact
    // for every generated package, which always holds a readable sheet), with the same notices and links.
    let withNotices = 0;
    fc.assert(
      fc.property(arbPackageSpec, fc.integer({ min: 0, max: 0xffffffff }), (spec, seed) => {
        const built = buildPackage(spec, (names) => shuffleBy(names, seed));
        const expected = expectedFor(spec, built);
        const outcome = importWorkbook(packageBytes(spec, built), 'book.xlsx');
        if (expected.notices.length > 0) withNotices += 1;
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        expect(outcome.model.sheets.map((sheet) => sheet.name)).toEqual(spec.sheetNames);
        expect(outcome.notices.map((notice) => notice.message).sort()).toEqual(
          expected.notices.map((notice) => notice.message).sort(),
        );
        expect(outcome.model.externalLinks).toEqual(expected.links);
      }),
      { numRuns: 200 },
    );
    expect(withNotices).toBeGreaterThan(0);

    // A package with none of the three features gives no notice and no link, whatever else it holds.
    fc.assert(
      fc.property(arbPackageSpec, fc.integer({ min: 0, max: 0xffffffff }), (generated, seed) => {
        const spec: PackageSpec = { ...generated, macros: 'none', pivots: [], links: [] };
        const built = buildPackage(spec, (names) => shuffleBy(names, seed));
        expect(inspectPackage(built.entryNames, (name) => built.parts.get(name))).toEqual({
          notices: [],
          externalLinks: [],
        });
      }),
      { numRuns: 100 },
    );

    // Notices do not depend on the order of the entries, except the order of the pivot notices.
    fc.assert(
      fc.property(
        arbPackageSpec,
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (spec, seedA, seedB) => {
          const a = buildPackage(spec, (names) => shuffleBy(names, seedA));
          const b = buildPackage(spec, (names) => shuffleBy(names, seedB));
          const left = inspectPackage(a.entryNames, (name) => a.parts.get(name));
          const right = inspectPackage(b.entryNames, (name) => b.parts.get(name));
          const key = (notice: Finding): string => notice.message;
          expect([...left.notices].map(key).sort()).toEqual([...right.notices].map(key).sort());
          expect(left.externalLinks).toEqual(right.externalLinks);
        },
      ),
      { numRuns: 100 },
    );
  });
});
