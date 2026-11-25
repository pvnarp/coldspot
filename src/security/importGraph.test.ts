import { describe, expect, it } from 'vitest';
import {
  analyzeGraph,
  HYPERFORMULA_ADAPTER,
  importRefs,
  importSpecifiers,
  readProduction,
  resolveRelative,
  SHEETJS_ADAPTER,
} from '../testing/importGraph';

// Task 22.4. The analyzer is in src/testing/importGraph.ts, which says how it reads the design; the
// tree test and the self-tests below use that one analyzer.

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
