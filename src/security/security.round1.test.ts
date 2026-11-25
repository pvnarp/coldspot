import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Plugin, ResolvedConfig } from 'vite';
import { buildPolicy } from './csp';
import { cspPlugin, injectMeta, productionHeadersFileText } from './cspPlugin';
import { analyzeGraph, HYPERFORMULA_ADAPTER, isProductionPath } from '../testing/importGraph';
import { isScannedPath, scanSource } from '../testing/sourceScan';

// PR #36 review round 1 (Codex, head 9f7975a): one test per finding the code fixes, each shown to
// fail before its fix.

const HTML = '<!doctype html>\n<html lang="en">\n  <head>\n    <title>T</title>\n  </head>\n  <body></body>\n</html>\n';

// Runs the hooks with a resolved config that has the fields real Vite always sets.
function runPlugin(resolved: Pick<ResolvedConfig, 'command' | 'mode' | 'isProduction'>): { html: string; emitted: string[] } {
  const plugin: Plugin = cspPlugin();
  (plugin.configResolved as (c: ResolvedConfig) => void)(resolved as ResolvedConfig);
  const html = (plugin.transformIndexHtml as unknown as { handler: (h: string) => string }).handler(HTML);
  const emitted: string[] = [];
  (plugin.generateBundle as unknown as (this: { emitFile: (f: { fileName: string; source: string }) => void }) => void).call({
    emitFile: (f) => emitted.push(`${f.fileName}\n${f.source}`),
  });
  return { html, emitted };
}

describe('blocking 1: every build emits _headers, and only a production build gets the meta tag', () => {
  it('vite build --mode development (NODE_ENV production) emits _headers and injects the meta tag', () => {
    expect(runPlugin({ command: 'build', mode: 'development', isProduction: true })).toStrictEqual({
      html: injectMeta(HTML, true),
      emitted: [`_headers\n${productionHeadersFileText()}`],
    });
  });

  it('NODE_ENV=development vite build emits _headers but injects no meta tag', () => {
    expect(runPlugin({ command: 'build', mode: 'production', isProduction: false })).toStrictEqual({
      html: HTML,
      emitted: [`_headers\n${productionHeadersFileText()}`],
    });
  });
});

describe('blocking 2: the source scan reads code the way the compiler does', () => {
  it.each<[string, string]>([
    ["if (/\\//.test(path)) console.info('checked');", 'console.'],
    ["const r = fetch?.('/fixture');", 'fetch('],
    ["const r = globalThis['fetch'](u);", 'fetch('],
    ['const log = console;\nlog.info(x);', 'console.'],
    ["const m = await import(/* later */ name);", 'dynamic import('],
  ])('reports %s', (code, rule) => {
    expect(scanSource('src/app/x.ts', code).map((v) => v.rule)).toStrictEqual([rule]);
  });

  // Labeled regression: the first AST version looked names up in a plain object, so the identifier
  // toString found Object.prototype.toString and was reported (src/model/rejections.ts line 96).
  it('does not report an identifier that is a member of Object.prototype', () => {
    expect(scanSource('src/app/x.ts', 'const s = x.toString(); const h = y.hasOwnProperty(z); const c = o.constructor;')).toStrictEqual([]);
  });

  it('does not report a regular expression or a string that only looks like a comment', () => {
    expect(scanSource('src/app/x.ts', "const r = /\\/\\*/; const s = '*/ fetch(u)';")).toStrictEqual([
      { file: 'src/app/x.ts', line: 1, rule: 'fetch(' },
    ]);
  });
});

describe('blocking 3: the import graph sees every runtime edge', () => {
  it('follows a dynamic import with a comment before its specifier', () => {
    const r = analyzeGraph({
      [HYPERFORMULA_ADAPTER]: 'import { HyperFormula } from "hyperformula";\nexport const a = HyperFormula;\n',
      'src/client/C.ts': "export const load = () => import(/* load on demand */ '../engine/hyperformulaAdapter');\n",
    });
    expect(r.reachedFromPage).toStrictEqual(['src/client/C.ts -> src/engine/hyperformulaAdapter.ts']);
  });

  it('reports a runtime import from production code that does not resolve to production code', () => {
    const r = analyzeGraph({
      'src/client/C.ts': "import { FakeWorker } from '../testing/fakeWorker';\nimport type { T } from '../testing/types';\nexport const w = FakeWorker;\n",
      'src/engine/E.ts': 'export const m = () => import(name);\n',
    });
    expect(r.unresolved).toStrictEqual(['src/client/C.ts -> ../testing/fakeWorker', 'src/engine/E.ts -> import(name)']);
  });

  it('finds no such import in the real tree', () => {
    const root = process.cwd();
    const list = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(dir, e.name)) : [join(dir, e.name)]));
    const sources: Record<string, string> = {};
    for (const path of list(join(root, 'src'))) {
      const file = relative(root, path).split(sep).join('/');
      if (isProductionPath(file)) sources[file] = readFileSync(path, 'utf8');
    }
    const report = analyzeGraph(sources);
    expect(report.unresolved).toStrictEqual([]);
    expect(report.roots).toContain('src/main.tsx');
  });
});

describe('should fix 2: the scans exclude what Vitest collects as tests, and no more', () => {
  it.each(['src/app/panel.test.helpers.ts', 'src/app/a.spec.ts', 'src/app/a.test.helpers.tsx'])('scans %s', (file) => {
    expect(isScannedPath(file)).toBe(true);
    expect(isProductionPath(file)).toBe(true);
  });

  it.each(['src/app/a.test.ts', 'src/app/a.property.test.tsx', 'src/testing/helper.ts'])('skips %s', (file) => {
    expect(isScannedPath(file)).toBe(false);
    expect(isProductionPath(file)).toBe(false);
  });
});

describe('should fix 1: the development policy relaxes only what HMR and the React plugin need', () => {
  it('keeps frame-ancestors none, and allows no data: images and no blob: workers', () => {
    const policy = buildPolicy('development');
    const sources = (name: string): readonly string[] | undefined => policy.find((d) => d.name === name)?.sources;
    expect(sources('frame-ancestors')).toStrictEqual(["'none'"]);
    expect(sources('img-src')).toStrictEqual(["'self'"]);
    expect(sources('worker-src')).toStrictEqual(["'self'"]);
  });
});
