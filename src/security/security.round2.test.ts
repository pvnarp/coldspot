import { describe, expect, it } from 'vitest';
import { analyzeGraph, HYPERFORMULA_ADAPTER } from '../testing/importGraph';
import { scanSource } from '../testing/sourceScan';

// PR #36 review round 2 (Codex, head 81ca880, scoped to the round 1 blocking fixes): one test per
// finding the code fixes, each shown to fail before its fix.

const ADAPTER_SOURCE = 'import { HyperFormula } from "hyperformula";\nexport const a = HyperFormula;\n';
const rules = (file: string, code: string): string[] => scanSource(file, code).map((v) => v.rule);

describe('blocking 1: a Vite root-relative import is an edge', () => {
  it('reports a root-relative import of a test helper as unresolved', () => {
    const r = analyzeGraph({ 'src/client/C.ts': "import '/src/testing/fakeWorker.ts';\nexport const c = 1;\n" });
    expect(r.unresolved).toStrictEqual(['src/client/C.ts -> /src/testing/fakeWorker.ts']);
  });

  it('follows a root-relative import to an adapter', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: ADAPTER_SOURCE,
      'src/client/C.ts': "import { a } from '/src/engine/hyperformulaAdapter';\nexport const c = a;\n",
    });
    expect(r.reachedFromPage).toStrictEqual(['src/client/C.ts -> src/engine/hyperformulaAdapter.ts']);
    expect(r.unresolved).toStrictEqual([]);
  });
});

describe('blocking 2: the scan reads every literal text, as the text scan did', () => {
  it.each<[string, string, string[]]>([
    ['a regular expression that names an API', 'const r = Reflect.get(globalThis, /WebSocket/.source);', ['WebSocket']],
    ['a regular expression whose body is an API name', 'const f = Reflect.get(globalThis, /fetch/.source);', ['fetch(']],
    ['JSX text', 'export const c = <code>WebSocket</code>;', ['WebSocket']],
    ['string text with a non-relative import(', 'const s = "import(\'xlsx\')";', ['dynamic import(']],
  ])('reports %s', (_name, code, expected) => {
    expect(rules('src/app/x.tsx', code)).toStrictEqual(expected);
  });

  it('does not report string text with a relative import(', () => {
    expect(rules('src/app/x.ts', 'const s = "import(\'./panel\')";')).toStrictEqual([]);
  });
});

describe('round 2 should fix 1: a declared property or member name is not API use', () => {
  it.each([
    'const counts = { fetch: 0, console: 0 };',
    'interface I { fetch: number; console?: string }',
    'class K { console = 1; fetch(): number { return 1; } }',
    'enum E { WebSocket = 1 }',
  ])('does not report %s', (code) => {
    expect(rules('src/app/x.ts', code)).toStrictEqual([]);
  });

  it.each<[string, string[]]>([
    ['const f = { fetch };', ['fetch(']],
    ['globalThis.fetch(u);', ['fetch(']],
    ['const o = { send: console };', ['console.']],
  ])('still reports %s', (code, expected) => {
    expect(rules('src/app/x.ts', code)).toStrictEqual(expected);
  });
});

describe('round 2 should fix 2: imports the graph has no source for, and wrapped literals', () => {
  it('a stylesheet or other asset import is not unresolved', () => {
    const r = analyzeGraph({ 'src/app/P.ts': "import './panel.css';\nimport logo from '../assets/logo.svg';\nexport const p = logo;\n" });
    expect(r.unresolved).toStrictEqual([]);
  });

  it('a script import with a query is resolved without it, and reported when missing', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: ADAPTER_SOURCE,
      'src/client/C.ts': "import a from '../engine/hyperformulaAdapter?worker';\nimport b from './missing.ts?worker';\nexport const c = [a, b];\n",
    });
    expect(r.reachedFromPage).toStrictEqual(['src/client/C.ts -> src/engine/hyperformulaAdapter.ts']);
    expect(r.unresolved).toStrictEqual(['src/client/C.ts -> ./missing.ts?worker']);
  });

  it('follows import(... as const) and the scan allows it', () => {
    const code = "export const l = () => import('../engine/hyperformulaAdapter' as const);\n";
    const r = analyzeGraph({ [HYPERFORMULA_ADAPTER]: ADAPTER_SOURCE, 'src/client/C.ts': code });
    expect(r.reachedFromPage).toStrictEqual(['src/client/C.ts -> src/engine/hyperformulaAdapter.ts']);
    expect(r.unresolved).toStrictEqual([]);
    expect(rules('src/client/C.ts', code)).toStrictEqual([]);
  });
});

describe('round 2 should fix 3: declaration files and JSDoc import types', () => {
  it('an import in a declaration file is type-only', () => {
    expect(analyzeGraph({ 'src/types.d.ts': "import '../testing/contracts';\nexport {};\n" }).unresolved).toStrictEqual([]);
  });

  it('a JSDoc import type counts toward the package importers', () => {
    const r = analyzeGraph({ 'src/app/b.js': "/** @typedef {import('xlsx').WorkBook} Book */\nexport const b = 1;\n" });
    expect(r.xlsxImporters).toStrictEqual(['src/app/b.js']);
    expect(r.unresolved).toStrictEqual([]);
  });
});
