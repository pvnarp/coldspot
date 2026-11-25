import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { moduleRefs, type ModuleRef } from './sourceSyntax';

// Task 22.4 (design, "Network and policy tests", import graph test; requirement 5.1).
// `hyperformula` is imported only by src/engine/hyperformulaAdapter.ts and `xlsx` only by
// src/import/sheetjsAdapter.ts, in production code. Neither adapter is reachable from src/app or
// src/client, so every formula is evaluated in the Engine_Worker and every file is read in the
// Import_Worker.
//
// How this test reads the design where it is silent:
// - Production code is every .ts, .tsx, .js, .jsx, .mts and .cts file under src/ except test files
//   (*.test.ts and *.test.tsx, the files Vitest collects) and src/testing/ (the same scope as the source scan test and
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
// - Imports are read with the TypeScript compiler (since PR #36 review round 1), so comments and
//   strings are never imports. A runtime import from production code that resolves to no
//   production file, such as a helper in src/testing/, fails the test (unresolved), so excluding
//   src/testing/ from the scans cannot hide code that ships. src/main.tsx is a root too.
// Limits: it reads source files only. It does not read the built bundle.

export const HYPERFORMULA_ADAPTER = 'src/engine/hyperformulaAdapter.ts';
export const SHEETJS_ADAPTER = 'src/import/sheetjsAdapter.ts';

export type ImportRef = ModuleRef;

// Module references read with the TypeScript compiler (PR #36 review round 1, blocking 3), so a
// comment inside import(...) does not hide the edge.
export function importRefs(source: string, fileName = 'x.ts'): readonly ImportRef[] {
  return moduleRefs(fileName, source);
}

export function importSpecifiers(source: string, fileName = 'x.ts'): readonly string[] {
  return importRefs(source, fileName).filter((ref) => ref.computed !== true).map((ref) => ref.specifier);
}

function isPackage(specifier: string, name: string): boolean {
  return specifier === name || specifier.startsWith(`${name}/`);
}

const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '/index.ts', '/index.tsx'];

// A specifier that names a project file: relative (./, ../) or, as Vite reads it, relative to the
// project root (/src/...; PR #36 review round 2, blocking 1).
export function isFileSpecifier(specifier: string): boolean {
  return /^\.{1,2}\//.test(specifier) || specifier.startsWith('/');
}

// A stylesheet or other asset: the graph holds script sources only, so such an import has no
// source to resolve to and is not a script edge (PR #36 review round 2, should fix 2).
const ASSET = /\.(?:css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|json|txt|md|wasm)$/;

// Resolves a relative or root-relative specifier from `from` against the known files, without a
// Vite query such as ?worker; undefined when none matches.
export function resolveRelative(
  from: string,
  specifier: string,
  files: ReadonlySet<string>,
): string | undefined {
  if (!isFileSpecifier(specifier)) return undefined;
  const path = specifier.replace(/[?#].*$/, '');
  const base = path.startsWith('/') ? posix.normalize(path.slice(1)) : posix.normalize(posix.join(posix.dirname(from), path));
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
  // Roots that were walked (src/main.tsx and the files under src/app/ and src/client/).
  readonly roots: readonly string[];
  // Runtime imports from production code that the walk cannot follow: a relative or root-relative
  // script specifier that resolves to no production file (for example a helper in src/testing/ or a test file), or an
  // import(...) of a computed specifier. As "file -> specifier", sorted.
  readonly unresolved: readonly string[];
}

// `sources` maps a repo-relative path (forward slashes) to its text. Only production files belong
// in it; the caller filters.
export function analyzeGraph(sources: Readonly<Record<string, string>>): GraphReport {
  const files = new Set(Object.keys(sources));
  const sorted = [...files].sort();
  const hyperformulaImporters = sorted.filter((f) =>
    importSpecifiers(sources[f] as string, f).some((s) => isPackage(s, 'hyperformula')),
  );
  const xlsxImporters = sorted.filter((f) =>
    importSpecifiers(sources[f] as string, f).some((s) => isPackage(s, 'xlsx')),
  );
  const roots = sorted.filter((f) => f === 'src/main.tsx' || f.startsWith('src/app/') || f.startsWith('src/client/'));
  const unresolved: string[] = [];
  for (const file of sorted) {
    for (const ref of importRefs(sources[file] as string, file)) {
      if (ref.typeOnly) continue;
      if (ref.computed === true) unresolved.push(`${file} -> import(${ref.specifier})`);
      else if (
        isFileSpecifier(ref.specifier) &&
        !ASSET.test(ref.specifier.replace(/[?#].*$/, '')) &&
        resolveRelative(file, ref.specifier, files) === undefined
      ) {
        unresolved.push(`${file} -> ${ref.specifier}`);
      }
    }
  }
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
    for (const { specifier, typeOnly } of importRefs(sources[file] as string, file)) {
      if (typeOnly) continue;
      const target = resolveRelative(file, specifier, files);
      if (target !== undefined && !parent.has(target)) {
        parent.set(target, file);
        queue.push(target);
      }
    }
  }
  return { hyperformulaImporters, xlsxImporters, reachedFromPage: reached.sort(), roots, unresolved: unresolved.sort() };
}

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// The files Vitest collects (vitest.config.ts); see src/testing/sourceScan.ts (PR #36 review round 1,
// should fix 2).
const TEST_FILE = /\.test\.tsx?$/;

export function isProductionPath(file: string): boolean {
  return SOURCE_FILE.test(file) && !TEST_FILE.test(file) && !file.startsWith('src/testing/');
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

export function readProduction(): Record<string, string> {
  const root = process.cwd();
  const out: Record<string, string> = {};
  for (const path of listFiles(join(root, 'src'))) {
    const file = relative(root, path).split(sep).join('/');
    if (isProductionPath(file)) out[file] = readFileSync(join(root, file), 'utf8');
  }
  return out;
}
