import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { moduleRefs, parseSource } from '../testing/sourceSyntax';
import { loadWorkbook } from '../engine/loadWorkbook';
import type { WorkbookModel } from '../model/workbook';
import { expandList } from './address/expand';
import { buildCellIndex } from './cellIndex';
import { displayNumber, parseNumberFormat } from './number/format';
import { formatPlainNumber } from './number/plain';

// PR #43 review round 1 (Codex, head 41b27d3). One test per finding the code fixes or the tests
// missed.

describe('blocking 1: a list counts every cell before it reports too many cells (Requirement 4.5)', () => {
  it('counts the items after an oversized range', () => {
    expect(expandList('s', ['A1:A1001', 'B1'])).toEqual({ ok: false, reason: 'too_many_cells', count: 1002 });
    expect(expandList('s', ['B1', 'A1:A1001', 'C1:C2'])).toEqual({ ok: false, reason: 'too_many_cells', count: 1004 });
  });

  it('counts a list of ranges that each fit but together do not', () => {
    expect(expandList('s', ['A1:A600', 'B1:B600'])).toEqual({ ok: false, reason: 'too_many_cells', count: 1200 });
  });

  it('still names the first item that is not an address', () => {
    expect(expandList('s', ['A1:A1001', 'B1:'])).toEqual({ ok: false, reason: 'invalid_address', item: 'B1:' });
  });

  it('accepts exactly 1,000 cells across a list, in order', () => {
    const result = expandList('s', ['A1:A999', 'B1']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.cells).toHaveLength(1000);
      expect(result.cells.slice(-2)).toEqual(['A999', 'B1']);
    }
  });
});

// design.md, "Tests sit next to the code" and the import test of its Testing Strategy: src/rules
// outside wiring/ imports only src/model/**, compareValues from src/engine/lookup/order.ts, the
// SampleId type from src/samples/manifest.ts, and itself. Only wiring/ imports spec 1's client error
// classes. Task 24.1 adds the full scan later. Round 2 should fix 1: read with the TypeScript parser,
// so double quotes, comments and multi-line forms are seen, and check the imported names and
// type-only status of the narrow exceptions.
type Ref = { specifier: string; typeOnly: boolean; names: readonly string[] | 'all' };

function refsOf(fileName: string, source: string): Ref[] {
  const file = parseSource(fileName, source);
  const refs: Ref[] = [];
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const named = clause !== undefined && clause.name === undefined && bindings !== undefined && ts.isNamedImports(bindings);
      refs.push({
        specifier: node.moduleSpecifier.text,
        typeOnly: clause?.isTypeOnly === true,
        names: named ? bindings.elements.map((e) => (e.propertyName ?? e.name).text) : 'all',
      });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.exportClause;
      refs.push({
        specifier: node.moduleSpecifier.text,
        typeOnly: node.isTypeOnly,
        names: clause !== undefined && ts.isNamedExports(clause) ? clause.elements.map((e) => (e.propertyName ?? e.name).text) : 'all',
      });
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  // Any other module reference (import(), require, import types) is checked by specifier alone.
  const declared = new Set(refs.map((r) => r.specifier));
  for (const ref of moduleRefs(fileName, source)) {
    if (!declared.has(ref.specifier)) refs.push({ specifier: ref.specifier, typeOnly: ref.typeOnly, names: 'all' });
  }
  return refs;
}

const ERROR_CLASSES: Readonly<Record<string, string>> = {
  'src/engine/validateRequest': 'ScenarioRejectedError',
  'src/client/EngineClient': 'EngineFailureError',
};

// Why a reference breaks the rule, or undefined when it is allowed.
function breach(fromFile: string, ref: Ref): string | undefined {
  if (!ref.specifier.startsWith('.')) return 'a package or absolute import';
  const target = relative(process.cwd(), normalize(join(dirname(fromFile), ref.specifier)))
    .replace(/\\/g, '/')
    .replace(/\.tsx?$/, '');
  if (target.startsWith('src/rules/') || target.startsWith('src/model/')) return undefined;
  const only = (names: readonly string[]): boolean => ref.names !== 'all' && ref.names.every((n) => names.includes(n));
  if (target === 'src/engine/lookup/order') return only(['compareValues']) ? undefined : 'more than compareValues';
  if (target === 'src/samples/manifest') return ref.typeOnly && only(['SampleId']) ? undefined : 'more than the SampleId type';
  // Task 18.2 (Requirement 17.4, design CR-5): runCheck.ts is the only file in src/rules that logs,
  // and it imports only logFault from safeLog.
  if (target === 'src/log/safeLog') {
    const fromRunCheck = relative(process.cwd(), fromFile).replace(/\\/g, '/') === 'src/rules/check/runCheck.ts';
    return fromRunCheck && only(['logFault']) ? undefined : 'only runCheck.ts may import logFault from safeLog';
  }
  if (relative(join(process.cwd(), 'src/rules'), fromFile).startsWith('wiring')) {
    const errorClass = ERROR_CLASSES[target];
    if (errorClass !== undefined && only([errorClass])) return undefined;
    if (target.startsWith('src/client/') && ref.typeOnly) return undefined;
  }
  return 'outside the allowed modules';
}

describe('blocking 2: src/rules imports only what the design allows', () => {
  const root = join(process.cwd(), 'src/rules');
  const sources = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return sources(path);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });

  it('has production files to check', () => {
    expect(sources(root).length).toBeGreaterThan(5);
  });

  it('every import of a production file is allowed', () => {
    const bad: string[] = [];
    for (const file of sources(root)) {
      for (const ref of refsOf(file, readFileSync(file, 'utf8'))) {
        const why = breach(file, ref);
        if (why !== undefined) bad.push(`${relative(process.cwd(), file)} -> ${ref.specifier}: ${why}`);
      }
    }
    expect(bad).toEqual([]);
  });

  // Planted sources, each read as if it were in src/rules/x.ts or src/rules/wiring/x.ts.
  const at = (dir: string, code: string): string[] => {
    const file = join(process.cwd(), 'src/rules', dir, 'x.ts');
    return refsOf(file, code).flatMap((ref) => breach(file, ref) ?? []);
  };

  it.each([
    ['a double-quoted re-export', 'export { cellKindAt } from "../engine/cellKinds";'],
    ['a comment between from and the path', "import type { SheetCellKinds } from /* x */ '../engine/cellKinds';"],
    ['a multi-line import', "import {\n  coverIndex,\n} from '../import/arrayCover';"],
    ['the runtime sample list', "import { SAMPLE_WORKBOOKS } from '../samples/manifest';"],
    ['SampleId as an inline type, which keeps a runtime import', "import { type SampleId } from '../samples/manifest';"],
    ['another export of the order module', "import { compareValues, other } from '../engine/lookup/order';"],
    ['a namespace import of the order module', "import * as order from '../engine/lookup/order';"],
    ['a package', "import ts from 'typescript';"],
    ['a dynamic import outside the rules', "const m = await import('../client/EngineClient');"],
    ['an error class outside wiring', "import { EngineFailureError } from '../client/EngineClient';"],
  ])('reports %s', (_name, code) => {
    expect(at('', code)).not.toEqual([]);
  });

  it('allows logFault from safeLog in runCheck.ts only (task 18.2)', () => {
    const run = join(process.cwd(), 'src/rules/check/runCheck.ts');
    const other = join(process.cwd(), 'src/rules/check/checkRule.ts');
    const ok = "import { logFault } from '../../log/safeLog';";
    const flagged = (file: string, code: string): string[] => refsOf(file, code).flatMap((r) => breach(file, r) ?? []);
    expect(flagged(run, ok)).toEqual([]);
    expect(flagged(other, ok)).not.toEqual([]);
    expect(flagged(run, "import { logFault, LOG_CODES } from '../../log/safeLog';")).not.toEqual([]);
  });

  it('allows the narrow exceptions', () => {
    expect(at('', "import { compareValues } from '../engine/lookup/order';")).toEqual([]);
    expect(at('', "import type { SampleId } from '../samples/manifest';")).toEqual([]);
    expect(at('', "export type { Observed } from './types';\nimport type { WorkbookModel } from '../model/workbook';")).toEqual([]);
    expect(at('wiring', "import { EngineFailureError } from '../../client/EngineClient';")).toEqual([]);
    expect(at('wiring', "import { ScenarioRejectedError } from '../../engine/validateRequest';")).toEqual([]);
    expect(at('wiring', "import type { WorkbookService } from '../../client/WorkbookService';")).toEqual([]);
    expect(at('wiring', "import { WorkbookService } from '../../client/WorkbookService';")).not.toEqual([]);
  });
});

// Decision R2: the index is built from the model's cells and array ranges only.
describe('blocking 2: the cell index reads array ranges as the design gives them', () => {
  const model = (arrayRange: string): WorkbookModel => ({
    fileName: 'a.xlsx',
    date1904: false,
    names: [],
    externalLinks: [],
    sheets: [
      {
        name: 'S',
        visibility: 'visible',
        cells: [
          { address: 'B2', kind: 'formula', formula: 'A1:A2*2', arrayRange },
          { address: 'E5', kind: 'constant', value: { type: 'number', value: 1 } },
        ],
      },
    ],
  } as unknown as WorkbookModel);

  it('treats every cell of an array range as a formula, in either corner order', () => {
    for (const range of ['B2:C3', 'C3:B2']) {
      const index = buildCellIndex(model(range));
      for (const cell of ['B2', 'C2', 'B3', 'C3']) expect(index.entryAt('s', cell)).toEqual({ kind: 'formula' });
      expect(index.entryAt('s', 'D3')).toEqual({ kind: 'empty' });
      expect(index.entryAt('s', 'E5')).toEqual({ kind: 'constant', value: { type: 'number', value: 1 } });
    }
  });

  it('treats a single-cell array range as that cell, and ignores one it cannot read', () => {
    expect(buildCellIndex(model('B2')).entryAt('s', 'C3')).toEqual({ kind: 'empty' });
    const bad = buildCellIndex(model('B2:C3:D4'));
    expect(bad.entryAt('s', 'B2')).toEqual({ kind: 'formula' });
    expect(bad.entryAt('s', 'C3')).toEqual({ kind: 'empty' });
  });
});

// Should fix 1, documented as a limit in Decision R2, task 5.3 and Requirement 4, criteria 6 and 8:
// a cell that a dynamic array spills into, with no cell of its own and outside every arrayRange,
// reads as empty on the page, while spec 1's engine calls it a formula. Round 2 should fix 3: both
// halves on spec 1's own FILTER fixture (src/engine/loadWorkbook.test.ts, PR #28 review round 4).
describe('should fix 1: an unannotated spill cell reads as empty on the page and as a formula in the engine', () => {
  it('disagrees on B3 and B4 under a FILTER anchor in B2, and agrees elsewhere', () => {
    const num = (address: string, value: number) => ({ address, kind: 'constant', value: { type: 'number', value } }) as const;
    const model: WorkbookModel = {
      fileName: 'x.xlsx',
      date1904: false,
      names: [],
      externalLinks: [],
      sheets: [
        {
          name: 'S',
          visibility: 'visible',
          cells: [num('C1', 2), num('A2', 1), num('A3', 3), num('A4', 5), { address: 'B2', kind: 'formula', formula: 'FILTER(A2:A4,A2:A4>2)' }],
        },
      ],
    };
    const index = buildCellIndex(model);
    const loaded = loadWorkbook(model);
    try {
      for (const cell of ['B3', 'B4']) {
        expect(loaded.cellKind('S', cell)).toBe('formula');
        expect(index.entryAt('s', cell)).toEqual({ kind: 'empty' });
      }
      expect(loaded.cellKind('S', 'B2')).toBe('formula');
      expect(index.entryAt('s', 'B2')).toEqual({ kind: 'formula' });
      expect(loaded.cellKind('S', 'B5')).toBeUndefined();
      expect(index.entryAt('s', 'B5')).toEqual({ kind: 'empty' });
    } finally {
      loaded.engine.destroy();
    }
  });
});

describe('should fix 3: sheet names that collide under lower-casing (task 5.3)', () => {
  it('lists both sheets and answers the key with the later sheet', () => {
    const index = buildCellIndex({
      fileName: 'a.xlsx',
      date1904: false,
      names: [],
      externalLinks: [],
      sheets: [
        { name: 'Sales', visibility: 'visible', cells: [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 1 } }] },
        { name: 'sales', visibility: 'visible', cells: [{ address: 'A1', kind: 'constant', value: { type: 'number', value: 2 } }] },
      ],
    } as unknown as WorkbookModel);
    expect(index.sheetNames).toEqual(['Sales', 'sales']);
    expect(index.sheetNameOf('sales')).toBe('sales');
    expect(index.entryAt('sales', 'A1')).toEqual({ kind: 'constant', value: { type: 'number', value: 2 } });
  });
});

describe('should fix 4: display keeps quoted literals and tells a literal percent from a percent', () => {
  it('writes the prefix and suffix', () => {
    expect(displayNumber(2.5, '0.00" net"')).toBe('2.50 net');
    expect(displayNumber(1234.5, '"EUR "#,##0.00')).toBe('EUR 1,234.50');
  });

  it('a quoted percent sign is text; a bare one scales', () => {
    expect(displayNumber(12, '0"%"')).toBe('12%');
    expect(displayNumber(12, '0%')).toBe('1200%');
  });

  it('an empty quoted literal adds nothing', () => {
    expect(parseNumberFormat('""0')).toBeDefined();
    expect(displayNumber(7, '""0')).toBe('7');
  });

  it('every rejected code falls back to the Plain_Number in display', () => {
    const rejected = ['0.00;[Red]0.00', '0.00;0.00', '[Red]0.00', '@', '0.00_)', '*-0.00', '0.0?', '0.00E+00', 'm/d/yyyy', 'hh:mm', '0.0000000', '0.', '#,###', '$$0.00', '"a;b"0.00', '"a"b"0.00', '0.00 '];
    for (const code of rejected) {
      expect(parseNumberFormat(code)).toBeUndefined();
      for (const n of [1234.5, -0.5, 0]) expect(displayNumber(n, code)).toBe(formatPlainNumber(n));
    }
  });
});
