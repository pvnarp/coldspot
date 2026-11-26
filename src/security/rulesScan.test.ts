import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLOCK_FILE, PANEL_FILES, RUN_CHECK_FILE, scanRulesFile, scanRulesSource, scopedFiles } from '../testing/rulesScan';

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
// round 1, blocking 2), and so is a nested one such as const { document: { cookie } } = window
// (round 2, should fix 3). Comments are never matched. A string that is exactly a forbidden name is reported. It does not run the app, and the
// in-browser request observation is a separate browser test.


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

  // PR #66 review round 2, should fix 3: a nested destructuring declaration reads a member of a
  // member, so `const { document: { cookie } } = window` reads document.cookie. Each case is on line 2
  // to check that the report points at the nested binding, not line 1.
  it.each<[string, string, string]>([
    ['storage or download API', 'src/rules/state/x.ts', 'const a = 1;\nconst { document: { cookie } } = window;'],
    ['storage or download API', 'src/app/RuleEditor.tsx', 'const a = 1;\nconst { document: { cookie: c } } = self;'],
    ['storage or download API', 'src/app/useRules.ts', "const a = 1;\nconst { 'document': { 'cookie': c } } = globalThis;"],
    ['Math.random', 'src/rules/probe/x.ts', 'const a = 1;\nconst { Math: { random } } = globalThis;'],
    ['Date.now', 'src/rules/check/x.ts', 'const a = 1;\nconst { Date: { now: clock } } = window;'],
    ['Math.random', 'src/rules/probe/x.ts', 'const a = 1;\nconst { globalThis: { Math: { random } } } = window;'],
    ['storage or download API', 'src/rules/state/x.ts', 'const a = 1;\nconst { document: { cookie } } = window.globalThis;'],
  ])('reports %s in %s (nested destructuring)', (rule, file, code) => {
    const found = scanRulesFile(file, code).filter((v) => v.rule === rule);
    expect(found.map((v) => v.line)).toEqual([2]);
  });

  it.each<[string, string]>([
    ['a nested cookie of an object that is not document', 'const { a: { cookie } } = obj;'],
    ['a nested random of an object that is not Math', 'const { rng: { random } } = globalThis;'],
    ['a nested document of an object that is not global', 'const { document: { cookie } } = page;'],
    ['a nested Math member that is not random', 'const { Math: { floor } } = globalThis;'],
  ])('does not report %s (nested destructuring)', (_name, code) => {
    expect(scanRulesFile('src/rules/check/x.ts', code)).toEqual([]);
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
