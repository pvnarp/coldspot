import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Task 22.4 (design, "Network and policy tests", import graph test; requirement 5.1).
// `hyperformula` is imported only by src/engine/hyperformulaAdapter.ts and `xlsx` only by
// src/import/sheetjsAdapter.ts, in production code. Neither adapter is reachable from src/app or
// src/client, so every formula is evaluated in the Engine_Worker and every file is read in the
// Import_Worker.
//
// How this test reads the design where it is silent:
// - Production code is every .ts, .tsx, .js, .jsx, .mts and .cts file under src/ except test files
//   (*.test.* and *.spec.*) and src/testing/ (the same scope as the source scan test and
//   eslint.config.js).
// - An import means a static import or re-export (`import ... from`, `export ... from`, a bare
//   `import 'x'`), a dynamic `import('x')` or a `require('x')`.
// - For "imported only by", type-only imports of the two packages count too (strict). For
//   "reachable", an `import type` or `export type` statement is not an edge, because the build
//   erases it and no code follows it into the page bundle. Reading it as an edge would flag
//   src/engine/validateRequest.ts (`import type { LoadedWorkbook } from './loadWorkbook'`), which
//   the client reaches for a runtime error class, with no HyperFormula code in the bundle.
// - A package matches by name or subpath (`xlsx`, `xlsx/types`, `hyperformula`, `hyperformula/es`).
// - Reachable means reachable through relative imports. `new Worker(new URL('../worker/x.ts',
//   import.meta.url))` is not an import: it starts a separate bundle that runs in its own thread,
//   which is how the client reaches the workers without holding their code.
// - Imports are found by text pattern, not by a parser. An import statement that begins in the
//   middle of a line after other code, or text that merely looks like an import inside a template
//   string, can be misread. A commented-out import does not match (each pattern needs the keyword
//   at the start of a statement or line), but a block comment line that begins with `import ... from`
//   would be counted, which only makes the test stricter.
// Limits: it reads source files only. It does not read the built bundle.

export const HYPERFORMULA_ADAPTER = 'src/engine/hyperformulaAdapter.ts';
export const SHEETJS_ADAPTER = 'src/import/sheetjsAdapter.ts';

const STATIC_FROM = /(?:^|[;\n}])\s*(?:import|export)\s[^'";]*?\bfrom\s*(['"])([^'"\n]+)\1/g;
const SIDE_EFFECT = /(?:^|[;\n}])\s*import\s*(['"])([^'"\n]+)\1/g;
const DYNAMIC = /(?<![\w$.])import\s*\(\s*(['"])([^'"\n]+)\1/g;
const REQUIRE = /(?<![\w$.])require\s*\(\s*(['"])([^'"\n]+)\1/g;

export interface ImportRef {
  readonly specifier: string;
  // True for `import type ... from` and `export type ... from`, which the build erases.
  readonly typeOnly: boolean;
}

export function importRefs(source: string): readonly ImportRef[] {
  const found: ImportRef[] = [];
  for (const pattern of [STATIC_FROM, SIDE_EFFECT, DYNAMIC, REQUIRE]) {
    for (const match of source.matchAll(pattern)) {
      const statement = match[0].replace(/^[;\n}]?\s*/, '');
      found.push({
        specifier: match[2] as string,
        typeOnly: /^(?:import|export)\s+type[\s{*]/.test(statement),
      });
    }
  }
  return found;
}

export function importSpecifiers(source: string): readonly string[] {
  return importRefs(source).map((ref) => ref.specifier);
}

function isPackage(specifier: string, name: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '/index.ts', '/index.tsx'];

// Resolves a relative specifier from `from` against the known files; undefined when none matches.
export function resolveRelative(
  from: string,
  specifier: string,
  files: ReadonlySet<string>,
): string | undefined {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), specifier));
  for (const extension of EXTENSIONS) {
    if (files.has(base + extension)) return base + extension;
  }
  // `./x.js` written for a `./x.ts` source file.
  const stripped = base.replace(/\.(?:[cm]?js|jsx)$/, '');
  for (const extension of ['.ts', '.tsx', '.mts', '.cts']) {
    if (stripped !== base && files.has(stripped + extension)) return stripped + extension;
  }
  return undefined;
}

export interface GraphReport {
  // Production files that import each package, sorted.
  readonly hyperformulaImporters: readonly string[];
  readonly xlsxImporters: readonly string[];
  // One entry per adapter reached from src/app or src/client: the chain of files from the root.
  readonly reachedFromPage: readonly string[];
  // Roots that were walked (files under src/app/ and src/client/).
  readonly roots: readonly string[];
}

// `sources` maps a repo-relative path (forward slashes) to its text. Only production files belong
// in it; the caller filters.
export function analyzeGraph(sources: Readonly<Record<string, string>>): GraphReport {
  const files = new Set(Object.keys(sources));
  const sorted = [...files].sort();
  const hyperformulaImporters = sorted.filter((f) =>
    importSpecifiers(sources[f] as string).some((s) => isPackage(s, 'hyperformula')),
  );
  const xlsxImporters = sorted.filter((f) =>
    importSpecifiers(sources[f] as string).some((s) => isPackage(s, 'xlsx')),
  );
  const roots = sorted.filter((f) => f.startsWith('src/app/') || f.startsWith('src/client/'));
  const adapters = new Set([...hyperformulaImporters, ...xlsxImporters]);
  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  for (const root of roots) {
    parent.set(root, null);
    queue.push(root);
  }
  const reached: string[] = [];
  for (let head = 0; head < queue.length; head += 1) {
    const file = queue[head] as string;
    if (adapters.has(file)) {
      const chain: string[] = [];
      for (let at: string | null | undefined = file; at; at = parent.get(at)) chain.unshift(at);
      reached.push(chain.join(' -> '));
    }
    for (const { specifier, typeOnly } of importRefs(sources[file] as string)) {
      if (typeOnly) continue;
      const target = resolveRelative(file, specifier, files);
      if (target !== undefined && !parent.has(target)) {
        parent.set(target, file);
        queue.push(target);
      }
    }
  }
  return { hyperformulaImporters, xlsxImporters, reachedFromPage: reached.sort(), roots };
}

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST_FILE = /\.(?:test|spec)\.[^/]+$/;

function isProduction(file: string): boolean {
  return SOURCE_FILE.test(file) && !TEST_FILE.test(file) && !file.startsWith('src/testing/');
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

function readProduction(): Record<string, string> {
  const root = process.cwd();
  const out: Record<string, string> = {};
  for (const path of listFiles(join(root, 'src'))) {
    const file = relative(root, path).split(sep).join('/');
    if (isProduction(file)) out[file] = readFileSync(join(root, file), 'utf8');
  }
  return out;
}

describe('import graph of src/ (5.1)', () => {
  const sources = readProduction();
  const report = analyzeGraph(sources);

  it('lets only the two adapters import hyperformula and xlsx', () => {
    expect(report.hyperformulaImporters).toEqual([HYPERFORMULA_ADAPTER]);
    expect(report.xlsxImporters).toEqual([SHEETJS_ADAPTER]);
  });

  it('reaches neither adapter from src/app or src/client', () => {
    // The walk must have started from real files and followed real edges.
    expect(report.roots).toEqual(expect.arrayContaining(['src/client/WorkbookService.ts']));
    const files = new Set(Object.keys(sources));
    expect(resolveRelative('src/client/WorkbookService.ts', '../import/precheck', files)).toBe(
      'src/import/precheck.ts',
    );
    expect(report.reachedFromPage).toEqual([]);
  });

  it('does not count the worker entries the client starts through new URL', () => {
    // The client names the worker files but holds no import of them, so the adapters stay out of
    // the page bundle. The worker host does import the adapters' callers.
    const client = sources['src/client/EngineClient.ts'] as string;
    expect(client).toContain("new URL('../worker/engine.worker.ts', import.meta.url)");
    expect(importSpecifiers(client)).not.toContain('../worker/engine.worker');
  });
});

describe('import graph self-test: planted violations are caught', () => {
  const adapterHF = 'import { HyperFormula } from "hyperformula";\nexport const a = HyperFormula;\n';
  const adapterXlsx = "import * as XLSX from 'xlsx';\nexport const b = XLSX;\n";

  it('reports a third importer of each package', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: adapterHF,
      [SHEETJS_ADAPTER]: adapterXlsx,
      'src/engine/other.ts': "import { HyperFormula } from 'hyperformula';\n",
      'src/import/other.ts': "const m = await import('xlsx');\n",
    });
    expect(r.hyperformulaImporters).toEqual([HYPERFORMULA_ADAPTER, 'src/engine/other.ts']);
    expect(r.xlsxImporters).toEqual(['src/import/other.ts', SHEETJS_ADAPTER]);
  });

  it('reports a subpath import, a re-export, a side-effect import and a require', () => {
    const r = analyzeGraph({
      'src/a.ts': "import type { X } from 'xlsx/types';\n",
      'src/b.ts': "export * from 'hyperformula';\n",
      'src/c.ts': "import 'xlsx';\n",
      'src/d.ts': "const x = require('hyperformula/commonjs');\n",
      'src/e.ts': "import {\n  A,\n  B,\n} from 'xlsx';\n",
    });
    expect(r.xlsxImporters).toEqual(['src/a.ts', 'src/c.ts', 'src/e.ts']);
    expect(r.hyperformulaImporters).toEqual(['src/b.ts', 'src/d.ts']);
  });

  it('does not report look-alike package names, comments or strings', () => {
    const r = analyzeGraph({
      'src/a.ts': "import x from 'xlsx-style';\nimport y from 'hyperformula-extra';\n",
      'src/b.ts': "// import x from 'xlsx';\nconst s = \"from 'hyperformula'\";\n",
      'src/c.ts': "import x from './xlsx';\n",
    });
    expect(r.xlsxImporters).toEqual([]);
    expect(r.hyperformulaImporters).toEqual([]);
  });

  it('reports an adapter reached from src/client through a chain', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: adapterHF,
      [SHEETJS_ADAPTER]: adapterXlsx,
      'src/client/C.ts': "import { f } from '../engine/mid';\n",
      'src/engine/mid.ts': "export { a } from './hyperformulaAdapter';\nexport const f = 1;\n",
    });
    expect(r.reachedFromPage).toEqual([
      'src/client/C.ts -> src/engine/mid.ts -> src/engine/hyperformulaAdapter.ts',
    ]);
  });

  it('reports an adapter reached from src/app through index files and a .js specifier', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: adapterHF,
      [SHEETJS_ADAPTER]: adapterXlsx,
      'src/app/App.tsx': "import { T } from '../import/index';\n",
      'src/import/index.ts': "export * from './sheetjsAdapter.js';\n",
    });
    expect(r.reachedFromPage).toEqual([
      'src/app/App.tsx -> src/import/index.ts -> src/import/sheetjsAdapter.ts',
    ]);
  });

  it('does not follow a type-only import or re-export, but still counts a type-only package import', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: adapterHF,
      'src/app/App.tsx': "import type { T } from '../engine/hyperformulaAdapter';\nexport type { U } from '../engine/hyperformulaAdapter';\n",
      'src/engine/types.ts': "import type { HyperFormula } from 'hyperformula';\n",
    });
    expect(r.reachedFromPage).toEqual([]);
    expect(r.hyperformulaImporters).toEqual([HYPERFORMULA_ADAPTER, 'src/engine/types.ts']);
  });

  it('classifies type-only imports', () => {
    expect(
      importRefs(
        "import type { A } from './a';\nimport { B } from './b';\nimport typed from './c';\nexport type * from './d';\n",
      ),
    ).toEqual([
      { specifier: './a', typeOnly: true },
      { specifier: './b', typeOnly: false },
      { specifier: './c', typeOnly: false },
      { specifier: './d', typeOnly: true },
    ]);
  });

  it('reports a page file that imports a library directly', () => {
    const r = analyzeGraph({
      'src/app/App.tsx': "import { HyperFormula } from 'hyperformula';\n",
      'src/client/C.ts': "import * as X from 'xlsx';\n",
    });
    expect(r.reachedFromPage).toEqual(['src/app/App.tsx', 'src/client/C.ts']);
  });

  it('does not follow a worker started through new URL', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: adapterHF,
      'src/client/C.ts':
        "export const w = () => new Worker(new URL('../worker/w.ts', import.meta.url));\n",
      'src/worker/w.ts': "import { a } from '../engine/hyperformulaAdapter';\n",
    });
    expect(r.reachedFromPage).toEqual([]);
  });

  it('resolves relative specifiers with and without an extension', () => {
    const files = new Set(['src/a/b.ts', 'src/a/c/index.ts', 'src/d.tsx']);
    expect(resolveRelative('src/a/x.ts', './b', files)).toBe('src/a/b.ts');
    expect(resolveRelative('src/a/x.ts', './b.js', files)).toBe('src/a/b.ts');
    expect(resolveRelative('src/a/x.ts', './c', files)).toBe('src/a/c/index.ts');
    expect(resolveRelative('src/a/x.ts', '../d', files)).toBe('src/d.tsx');
    expect(resolveRelative('src/a/x.ts', './missing', files)).toBeUndefined();
    expect(resolveRelative('src/a/x.ts', 'react', files)).toBeUndefined();
  });
});
