import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { isScannedPath, scanSource } from '../testing/sourceScan';
import { lineOfNode, moduleRefSites, parseSource } from '../testing/sourceSyntax';

// Task 24.1 (requirements 3.3 and 17.5; design, "Scan tests (new)"). Scan tests for the rules code.
//
// Scope. "Rules code" is every production file under src/rules. "Rules_Panel files" are the four
// files the design lists for the panel: src/app/RulesPanel.tsx, RuleEditor.tsx, RuleResultView.tsx
// and useRules.ts. Test files (*.test.ts, *.test.tsx) and src/testing/ are excluded, the same scope
// as spec 1's source scan.
//
// Checks:
// - clock-or-random: `Math.random` or `Date.now` in src/rules outside src/rules/wiring/clock.ts;
// - storage: localStorage, sessionStorage, indexedDB, document.cookie, caches, showSaveFilePicker
//   or createObjectURL in src/rules or the Rules_Panel files;
// - network, console and dynamic import: reported by spec 1's scanner (src/testing/sourceScan.ts),
//   run here on the same files, with no module exempt;
// - imports: src/rules outside src/rules/wiring/ imports only src/model/**, src/engine/lookup/order,
//   the SampleId type from src/samples/manifest, and files under src/rules. One reading of the task
//   text: src/rules/check/runCheck.ts may also import src/log/safeLog (design CR-5), see allowedImport.
//
// Limits: the scan reads source text with the TypeScript compiler. It reads names, not meaning:
// a name built at run time (globalThis['local' + 'Storage']), an alias (const M = Math;
// M.random()) and a destructuring assignment that is not a declaration escape it. A member read
// through globalThis, window or self, and a destructuring declaration, are caught (PR #66 review
// round 1, blocking 2). Comments are never matched. A string that is exactly a forbidden name is reported. It does not run the app, and the
// in-browser request observation is a separate browser test.

export interface RulesViolation {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
}

const CLOCK_FILE = 'src/rules/wiring/clock.ts';
const RULES_DIR = 'src/rules/';
const RUN_CHECK_FILE = 'src/rules/check/runCheck.ts';
const WIRING_DIR = 'src/rules/wiring/';
const PANEL_FILES: readonly string[] = [
  'src/app/RulesPanel.tsx',
  'src/app/RuleEditor.tsx',
  'src/app/RuleResultView.tsx',
  'src/app/useRules.ts',
];

const STORAGE_NAMES: ReadonlySet<string> = new Set([
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'showSaveFilePicker',
  'createObjectURL',
]);

function inRules(file: string): boolean {
  return file.startsWith(RULES_DIR);
}

function inScope(file: string): boolean {
  return inRules(file) || PANEL_FILES.includes(file);
}

// The global object's names. `globalThis.Math`, `window.Math` and `self.Math` are read as `Math`.
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(['globalThis', 'window', 'self']);

function unwrap(node: ts.Expression): ts.Expression {
  let at = node;
  while (
    ts.isParenthesizedExpression(at) ||
    ts.isNonNullExpression(at) ||
    ts.isAsExpression(at) ||
    ts.isSatisfiesExpression(at) ||
    ts.isTypeAssertionExpression(at)
  ) {
    at = at.expression;
  }
  return at;
}

// A member read as `receiver.name` or `receiver['name']`, also with `?.`.
function memberParts(node: ts.Node): { receiver: ts.Expression; name: string } | undefined {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.name)) {
    return { receiver: node.expression, name: node.name.text };
  }
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return { receiver: node.expression, name: node.argumentExpression.text };
  }
  return undefined;
}

// The name an expression stands for: an identifier, or a member of the global object read through
// globalThis, window or self, also chained (window.globalThis.Math is Math).
function globalName(node: ts.Expression): string | undefined {
  const at = unwrap(node);
  if (ts.isIdentifier(at)) return at.text;
  const member = memberParts(at);
  if (member === undefined) return undefined;
  const receiver = globalName(member.receiver);
  return receiver !== undefined && GLOBAL_OBJECTS.has(receiver) ? member.name : undefined;
}

// The name of a member read as `object.name` or `object['name']`, with the name the object stands
// for (see globalName).
function memberOf(node: ts.Node): { object: string; name: string } | undefined {
  const member = memberParts(node);
  if (member === undefined) return undefined;
  const object = globalName(member.receiver);
  return object === undefined ? undefined : { object, name: member.name };
}

// The members a destructuring declaration reads: `const { random } = Math` reads Math.random.
function destructured(node: ts.Node): readonly { object: string; name: string; at: ts.Node }[] {
  if (!ts.isVariableDeclaration(node) || !ts.isObjectBindingPattern(node.name) || node.initializer === undefined) {
    return [];
  }
  const object = globalName(node.initializer);
  if (object === undefined) return [];
  return node.name.elements.flatMap((element) => {
    const key = element.propertyName ?? element.name;
    if (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) return [{ object, name: key.text, at: element }];
    return [];
  });
}

// The names an import or re-export takes, or undefined when it takes a default, a namespace,
// everything (`export * from`) or the module itself.
function namesTaken(site: ts.Node): readonly string[] | undefined {
  if (ts.isImportDeclaration(site)) {
    const clause = site.importClause;
    if (clause === undefined || clause.name !== undefined) return undefined;
    const bindings = clause.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) return undefined;
    return bindings.elements.map((element) => (element.propertyName ?? element.name).text);
  }
  if (ts.isExportDeclaration(site)) {
    const clause = site.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause)) return undefined;
    return clause.elements.map((element) => (element.propertyName ?? element.name).text);
  }
  if (ts.isImportTypeNode(site)) {
    if (site.isTypeOf || site.qualifier === undefined || !ts.isIdentifier(site.qualifier)) return undefined;
    return [site.qualifier.text];
  }
  return undefined;
}

function takesOnly(site: ts.Node, name: string): boolean {
  const names = namesTaken(site);
  return names !== undefined && names.length > 0 && names.every((taken) => taken === name);
}

function allowedImport(file: string, specifier: string, typeOnly: boolean, site: ts.Node): boolean {
  if (!/^\.{1,2}\//.test(specifier)) return false;
  const target = posix.normalize(posix.join(posix.dirname(file), specifier.replace(/[?#].*$/, '')));
  if (target.startsWith('src/model/')) return true;
  if (target === 'src/rules' || target.startsWith(RULES_DIR)) return true;
  if (/^src\/engine\/lookup\/order(?:\.ts)?$/.test(target)) return true;
  // SPEC AMBIGUITY (task 24.1 and design CR-5): the task's list of allowed imports leaves out
  // src/log/safeLog, but design CR-5 and task 18.2 require exactly one safeLog call, in runCheck.
  // Read narrowly: only runCheck.ts may import safeLog, it may import only logFault, and no other
  // file in src/rules may import it (PR #66 review round 1, blocking 2: the import, not the module).
  if (file === RUN_CHECK_FILE && /^src\/log\/safeLog(?:\.ts)?$/.test(target)) {
    return ts.isImportDeclaration(site) && takesOnly(site, 'logFault');
  }
  // Only the SampleId type, by a type-only import, re-export or import type (not `typeof import`).
  return typeOnly && /^src\/samples\/manifest(?:\.ts)?$/.test(target) && takesOnly(site, 'SampleId');
}

// Scans one file for the rules-specific checks. `file` is repo-relative with forward slashes.
export function scanRulesSource(file: string, source: string): readonly RulesViolation[] {
  if (!inScope(file)) return [];
  const parsed = parseSource(file, source);
  const found: RulesViolation[] = [];
  const report = (node: ts.Node, rule: string): void => {
    found.push({ file, line: lineOfNode(parsed, node), rule });
  };
  const checkClock = inRules(file) && file !== CLOCK_FILE;
  const visit = (node: ts.Node): void => {
    if (checkClock) {
      const member = memberOf(node);
      if (member?.object === 'Math' && member.name === 'random') report(node, 'Math.random');
      if (member?.object === 'Date' && member.name === 'now') report(node, 'Date.now');
    }
    const cookie = memberOf(node);
    if (cookie?.object === 'document' && cookie.name === 'cookie') report(node, 'storage or download API');
    for (const read of destructured(node)) {
      if (checkClock && read.object === 'Math' && read.name === 'random') report(read.at, 'Math.random');
      if (checkClock && read.object === 'Date' && read.name === 'now') report(read.at, 'Date.now');
      if (read.object === 'document' && read.name === 'cookie') report(read.at, 'storage or download API');
    }
    if (ts.isIdentifier(node) && STORAGE_NAMES.has(node.text)) report(node, 'storage or download API');
    else if (ts.isStringLiteralLike(node) && STORAGE_NAMES.has(node.text)) report(node, 'storage or download API');
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  if (inRules(file) && !file.startsWith(WIRING_DIR)) {
    for (const { ref, site, line } of moduleRefSites(file, source)) {
      if (ref.computed === true || !allowedImport(file, ref.specifier, ref.typeOnly, site)) {
        found.push({ file, line, rule: 'forbidden import' });
      }
    }
  }
  return found.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

// Everything the task checks for one file: the rules-specific scan plus spec 1's scanner. No module
// is exempt here, because the scanner's exemptions name other files.
export function scanRulesFile(file: string, source: string): readonly RulesViolation[] {
  if (!inScope(file)) return [];
  const spec1 = scanSource(file, source).map((v) => ({ file: v.file, line: v.line, rule: v.rule }));
  return [...scanRulesSource(file, source), ...spec1];
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

function scopedFiles(): string[] {
  const root = process.cwd();
  return listFiles(join(root, 'src'))
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter((file) => isScannedPath(file) && inScope(file))
    .sort();
}

describe('rules scan of src/rules and the Rules_Panel files (3.3, 17.5)', () => {
  it('finds no forbidden API, console call, dynamic import or import outside the allowed set', () => {
    const root = process.cwd();
    const files = scopedFiles();
    // The scan must have looked at real code: the clock file, a nested folder and each panel file.
    expect(files.length).toBeGreaterThan(30);
    expect(files).toEqual(expect.arrayContaining([CLOCK_FILE, 'src/rules/types.ts', ...PANEL_FILES]));
    expect(files.some((file) => file.endsWith('.test.ts') || file.startsWith('src/testing/'))).toBe(false);
    const violations = files.flatMap((file) => scanRulesFile(file, readFileSync(join(root, file), 'utf8')));
    expect(violations).toEqual([]);
  });

  it('does not exempt the clock file from the storage or network rules', () => {
    expect(scanRulesFile(CLOCK_FILE, 'localStorage.clear(); console.log(1);').map((v) => v.rule)).toEqual([
      'storage or download API',
      'console.',
    ]);
  });
});

describe('rules scan self-test: planted violations are caught', () => {
  it.each<[string, string, string]>([
    ['Math.random', 'src/rules/probe/x.ts', 'const r = Math.random();'],
    ['Math.random', 'src/rules/probe/x.ts', "const r = Math['random']();"],
    ['Date.now', 'src/rules/check/x.ts', 'const t = Date.now();'],
    ['storage or download API', 'src/rules/state/x.ts', 'localStorage.setItem(k, v);'],
    ['storage or download API', 'src/rules/state/x.ts', 'sessionStorage.getItem(k);'],
    ['storage or download API', 'src/rules/state/x.ts', 'indexedDB.open(n);'],
    ['storage or download API', 'src/rules/state/x.ts', 'const c = document.cookie;'],
    ['storage or download API', 'src/rules/state/x.ts', 'await caches.open(n);'],
    ['storage or download API', 'src/rules/state/x.ts', 'await showSaveFilePicker();'],
    ['storage or download API', 'src/rules/state/x.ts', 'const u = URL.createObjectURL(b);'],
    ['storage or download API', 'src/app/RulesPanel.tsx', 'localStorage.setItem(k, v);'],
    ['storage or download API', 'src/app/useRules.ts', "const u = URL['createObjectURL'](b);"],
    ['fetch(', 'src/rules/check/x.ts', 'const r = fetch(u);'],
    ['XMLHttpRequest', 'src/app/RuleEditor.tsx', 'const x = new XMLHttpRequest();'],
    ['WebSocket', 'src/rules/check/x.ts', 'const s = new WebSocket(u);'],
    ['EventSource', 'src/rules/check/x.ts', 'const e = new EventSource(u);'],
    ['sendBeacon', 'src/app/RuleResultView.tsx', 'navigator.sendBeacon(u, d);'],
    ['importScripts', 'src/rules/check/x.ts', 'importScripts(u);'],
    ['console.', 'src/rules/check/x.ts', 'console.log(x);'],
    ['console.', 'src/app/useRules.ts', 'console.error(x);'],
    ['dynamic import(', 'src/rules/check/x.ts', "const m = await import('hyperformula');"],
    ['dynamic import(', 'src/app/RulesPanel.tsx', 'const m = await import(name);'],
    ['forbidden import', 'src/rules/check/x.ts', "import { x } from 'react';"],
    ['forbidden import', 'src/rules/check/x.ts', "import { x } from '../../engine/hyperformulaAdapter';"],
    ['forbidden import', 'src/rules/check/x.ts', "import type { Finding } from '../../model/../client/workbookState';"],
    ['forbidden import', 'src/rules/check/x.ts', "import { SAMPLE_WORKBOOKS } from '../../samples/manifest';"],
    ['forbidden import', 'src/rules/check/x.ts', "import { log } from '../../log/safeLog';"],
    ['forbidden import', 'src/rules/check/x.ts', "export { y } from '../../engine/loadWorkbook';"],
    ['forbidden import', 'src/rules/check/x.ts', "const m = require('node:fs');"],
  ])('reports %s in %s', (rule, file, code) => {
    expect(scanRulesFile(file, code).map((v) => v.rule)).toContain(rule);
  });

  // PR #66 review round 1, blocking 2: a use qualified by the global object, a destructured read,
  // and a manifest import that takes more than the SampleId type.
  it.each<[string, string, string]>([
    ['Math.random', 'src/rules/probe/x.ts', 'const r = globalThis.Math.random();'],
    ['Date.now', 'src/rules/probe/x.ts', 'const t = globalThis.Date.now();'],
    ['Math.random', 'src/rules/probe/x.ts', 'const r = window.Math.random();'],
    ['Date.now', 'src/rules/check/x.ts', "const t = self['Date'].now();"],
    ['Math.random', 'src/rules/probe/x.ts', "const r = globalThis['Math']['random']();"],
    ['Math.random', 'src/rules/probe/x.ts', 'const r = (Math).random();'],
    ['Date.now', 'src/rules/check/x.ts', 'const t = Date?.now();'],
    ['Math.random', 'src/rules/probe/x.ts', 'const { random } = Math;'],
    ['Date.now', 'src/rules/check/x.ts', 'const { now: clock } = globalThis.Date;'],
    ['storage or download API', 'src/rules/state/x.ts', 'const c = window.document.cookie;'],
    ['storage or download API', 'src/app/RuleEditor.tsx', 'globalThis.document.cookie = v;'],
    ['storage or download API', 'src/app/useRules.ts', "const c = globalThis['document']['cookie'];"],
    ['storage or download API', 'src/rules/state/x.ts', 'const { cookie } = document;'],
    [
      'forbidden import',
      'src/rules/state/x.ts',
      "export type Catalog = typeof import('../../samples/manifest').SAMPLE_WORKBOOKS;",
    ],
    ['forbidden import', 'src/rules/state/x.ts', "type M = import('../../samples/manifest');"],
    // Not valid TypeScript today (SampleId is a type), but a `typeof` import type reads a value.
    ['forbidden import', 'src/rules/state/x.ts', "type V = typeof import('../../samples/manifest').SampleId;"],
    ['forbidden import', 'src/rules/state/x.ts', "import type { SampleId, SAMPLE_WORKBOOKS } from '../../samples/manifest';"],
    ['forbidden import', 'src/rules/state/x.ts', "import type * as manifest from '../../samples/manifest';"],
    ['forbidden import', 'src/rules/state/x.ts', "import type Manifest from '../../samples/manifest';"],
    ['forbidden import', 'src/rules/state/x.ts', "export type { SAMPLE_WORKBOOKS } from '../../samples/manifest';"],
    ['forbidden import', 'src/rules/state/x.ts', "export type * from '../../samples/manifest';"],
    ['forbidden import', 'src/rules/state/x.ts', "import '../../samples/manifest';"],
    ['forbidden import', RUN_CHECK_FILE, "import { logFault, LOG_CODES } from '../../log/safeLog';"],
    ['forbidden import', RUN_CHECK_FILE, "import * as safeLog from '../../log/safeLog';"],
    ['forbidden import', RUN_CHECK_FILE, "export { logFault } from '../../log/safeLog';"],
  ])('reports %s in %s (qualified or wider form)', (rule, file, code) => {
    expect(scanRulesFile(file, code).map((v) => v.rule)).toContain(rule);
  });

  it.each<[string, string, string]>([
    ['the SampleId type renamed', 'src/rules/bundled/x.ts', "import type { SampleId as Id } from '../../samples/manifest';"],
    ['the SampleId import type', 'src/rules/state/x.ts', "type Id = import('../../samples/manifest').SampleId;"],
    ['a type-only re-export of SampleId', 'src/rules/state/x.ts', "export type { SampleId } from '../../samples/manifest';"],
    ['another Math or Date member through the global object', 'src/rules/check/x.ts', 'const n = globalThis.Math.floor(x); const d = window.Date;'],
    ['a destructured Math member that is not random', 'src/rules/check/x.ts', 'const { floor, max } = Math;'],
    ['a random member of an object that is not Math', 'src/rules/check/x.ts', 'const r = rng.Math.random(); const t = clock.Date.now();'],
    ['a cookie member of an object that is not document', 'src/rules/check/x.ts', 'const c = request.document.cookie;'],
  ])('does not report %s (qualified or wider form)', (_name, file, code) => {
    expect(scanRulesFile(file, code)).toEqual([]);
  });

  it('reports a forbidden import at its own line (PR #66 review round 1, nit)', () => {
    expect(scanRulesSource('src/rules/check/x.ts', "const a = 1;\n\nimport { x } from 'react';\n")).toEqual([
      { file: 'src/rules/check/x.ts', line: 3, rule: 'forbidden import' },
    ]);
  });

  it('reports the right line number', () => {
    expect(scanRulesSource('src/rules/probe/x.ts', 'const a = 1;\n\nconst r = Math.random();\n')).toEqual([
      { file: 'src/rules/probe/x.ts', line: 3, rule: 'Math.random' },
    ]);
  });

  it.each<[string, string, string]>([
    ['the clock file may read the time', CLOCK_FILE, 'const t = Date.now(); const r = Math.random();'],
    ['a relative import inside src/rules', 'src/rules/check/x.ts', "import { a } from '../types';"],
    ['an import of src/model', 'src/rules/check/x.ts', "import { a } from '../../model/address';"],
    ['an import of the lookup order', 'src/rules/check/x.ts', "import { a } from '../../engine/lookup/order';"],
    ['the SampleId type', 'src/rules/bundled/x.ts', "import type { SampleId } from '../../samples/manifest';"],
    ['wiring may import the engine port', 'src/rules/wiring/x.ts', "import { a } from '../../client/EngineClient';"],
    ['a relative dynamic import', 'src/rules/check/x.ts', "const m = await import('./local');"],
    ['names that only contain a forbidden name', 'src/rules/check/x.ts', 'const cachesCount = 1; const mathRandom = 2;'],
    ['a comment that names an API', 'src/rules/check/x.ts', '// Math.random, Date.now, localStorage, console.log(x)'],
    ['a block comment that names an API', 'src/app/useRules.ts', '/* document.cookie and caches.open(n) */'],
    ['a file outside the scope', 'src/engine/x.ts', 'localStorage.clear(); Math.random();'],
    ['a panel file may import its own libraries', 'src/app/RulesPanel.tsx', "import { useMemo } from 'react';"],
    ['Date used without now', 'src/rules/check/x.ts', 'const d = new Date(0);'],
  ])('does not report %s', (_name, file, code) => {
    expect(scanRulesFile(file, code)).toEqual([]);
  });

  // Labeled test for the spec ambiguity named in allowedImport: safeLog is allowed for runCheck only.
  it('SPEC AMBIGUITY: allows the safeLog import in runCheck.ts and in no other rules file', () => {
    const code = "import { logFault } from '../../log/safeLog';";
    expect(scanRulesSource(RUN_CHECK_FILE, code)).toEqual([]);
    expect(scanRulesSource('src/rules/check/checkRule.ts', code).map((v) => v.rule)).toEqual(['forbidden import']);
    expect(scanRulesSource('src/rules/narrow/x.ts', code).map((v) => v.rule)).toEqual(['forbidden import']);
  });

  it('reports the SampleId import when it is not type-only', () => {
    expect(
      scanRulesSource('src/rules/bundled/x.ts', "import { SampleId } from '../../samples/manifest';").map((v) => v.rule),
    ).toEqual(['forbidden import']);
  });

  it('applies the Date.now and Math.random rule to src/rules only, as the task words it', () => {
    expect(scanRulesSource('src/app/useRules.ts', 'const t = Date.now();')).toEqual([]);
  });
});
