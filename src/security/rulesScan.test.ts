import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { isScannedPath, scanSource } from '../testing/sourceScan';
import { lineOfNode, moduleRefs, parseSource } from '../testing/sourceSyntax';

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
// a name built at run time (globalThis['local' + 'Storage']) escapes it. Comments are never
// matched. A string that is exactly a forbidden name is reported. It does not run the app, and the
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

// The name of a member read as `object.name` or `object['name']`, with the object's identifier.
function memberOf(node: ts.Node): { object: string; name: string } | undefined {
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
    return { object: node.expression.text, name: node.name.text };
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ts.isStringLiteralLike(node.argumentExpression)
  ) {
    return { object: node.expression.text, name: node.argumentExpression.text };
  }
  return undefined;
}

function allowedImport(file: string, specifier: string, typeOnly: boolean): boolean {
  if (!/^\.{1,2}\//.test(specifier)) return false;
  const target = posix.normalize(posix.join(posix.dirname(file), specifier.replace(/[?#].*$/, '')));
  if (target.startsWith('src/model/')) return true;
  if (target === 'src/rules' || target.startsWith(RULES_DIR)) return true;
  if (/^src\/engine\/lookup\/order(?:\.ts)?$/.test(target)) return true;
  // SPEC AMBIGUITY (task 24.1 and design CR-5): the task's list of allowed imports leaves out
  // src/log/safeLog, but design CR-5 and task 18.2 require exactly one safeLog call, in runCheck.
  // Read narrowly: only runCheck.ts may import safeLog, and no other file in src/rules may.
  if (file === RUN_CHECK_FILE && /^src\/log\/safeLog(?:\.ts)?$/.test(target)) return true;
  return typeOnly && /^src\/samples\/manifest(?:\.ts)?$/.test(target);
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
    if (ts.isIdentifier(node) && STORAGE_NAMES.has(node.text)) report(node, 'storage or download API');
    else if (ts.isStringLiteralLike(node) && STORAGE_NAMES.has(node.text)) report(node, 'storage or download API');
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  if (inRules(file) && !file.startsWith(WIRING_DIR)) {
    for (const ref of moduleRefs(file, source)) {
      if (ref.computed === true || !allowedImport(file, ref.specifier, ref.typeOnly)) {
        found.push({ file, line: 1, rule: 'forbidden import' });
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
