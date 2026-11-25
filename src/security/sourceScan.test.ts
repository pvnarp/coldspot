import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FETCH_SAMPLE,
  isScannedPath,
  LOCKDOWN,
  SAFE_LOG,
  scanSource,
  scanTree,
  stripComments,
  type RuleName,
} from '../testing/sourceScan';
import { DISABLED_NETWORK_APIS } from '../worker/lockdown';

// Task 22.3. The scanner is in src/testing/sourceScan.ts, which says how it reads the design; the
// tree test and the self-tests below use that one scanner.

describe('source scan of src/ (5.3, 16.2, 16.4, 16.6)', () => {
  it('finds no network API, non-relative dynamic import or console call outside the allowed modules', () => {
    const { scanned, violations } = scanTree();
    // The scan must have looked at real code, including every allowed module.
    expect(scanned.length).toBeGreaterThan(40);
    expect(scanned).toEqual(expect.arrayContaining([SAFE_LOG, FETCH_SAMPLE, LOCKDOWN]));
    expect(scanned).not.toContain('src/security/sourceScan.test.ts');
    expect(violations).toEqual([]);
  });

  it('lets the allowed modules use what they exist for', () => {
    const root = process.cwd();
    const safeLog = readFileSync(join(root, SAFE_LOG), 'utf8');
    const fetchSample = readFileSync(join(root, FETCH_SAMPLE), 'utf8');
    const lockdown = readFileSync(join(root, LOCKDOWN), 'utf8');
    // The exemptions are not dead: each module really uses its API, so the exemption is what
    // keeps it out of the violation list. Without it the same text is reported.
    expect(scanSource('src/other.ts', stripComments(safeLog)).map((v) => v.rule)).toContain('console.');
    expect(scanSource('src/other.ts', stripComments(fetchSample)).map((v) => v.rule)).toContain('fetch(');
    expect(scanSource('src/other.ts', lockdown).map((v) => v.rule)).toContain('XMLHttpRequest');
    expect(scanSource(SAFE_LOG, safeLog)).toEqual([]);
    expect(scanSource(FETCH_SAMPLE, fetchSample)).toEqual([]);
    expect(scanSource(LOCKDOWN, lockdown)).toEqual([]);
  });
});

describe('source scan self-test: planted violations are caught', () => {
  it.each<[string, RuleName]>([
    ['const r = fetch(url);', 'fetch('],
    ['const r = globalThis.fetch (url);', 'fetch('],
    ['const x = new XMLHttpRequest();', 'XMLHttpRequest'],
    ['const s = new WebSocket(u);', 'WebSocket'],
    ['const e = new EventSource(u);', 'EventSource'],
    ['navigator.sendBeacon(u, d);', 'sendBeacon'],
    ['importScripts(u);', 'importScripts'],
    ['console.log(x);', 'console.'],
    ['console .error(x);', 'console.'],
    ["const m = await import('hyperformula');", 'dynamic import('],
    ['const m = await import(name);', 'dynamic import('],
    ['const m = await import(`./${name}`);', 'dynamic import('],
    ["const m = await import('https://example.invalid/x.js');", 'dynamic import('],
    ["const m = await import('/abs.js');", 'dynamic import('],
  ])('reports %s', (code, rule) => {
    expect(scanSource('src/app/x.ts', code)).toEqual([{ file: 'src/app/x.ts', line: 1, rule }]);
  });

  it('reports the right line number', () => {
    expect(scanSource('src/app/x.ts', 'const a = 1;\n\nconsole.log(a);\n')).toEqual([
      { file: 'src/app/x.ts', line: 3, rule: 'console.' },
    ]);
  });

  it('reports a violation that follows a comment on the same line', () => {
    expect(scanSource('src/app/x.ts', '/* note */ fetch(u);')).toEqual([
      { file: 'src/app/x.ts', line: 1, rule: 'fetch(' },
    ]);
  });

  it.each([
    ["import('./local')", 'a relative dynamic import'],
    ["import('../up/local.js')", 'a relative dynamic import one folder up'],
    ['const refetch = 1; const prefetch = 2; fetchSample(x);', 'names that only contain fetch'],
    ['const s = "see https://example.invalid/a";', 'a // inside a string'],
    ['// console.log(x), fetch(u), new WebSocket(u)', 'a line comment'],
    ['/* console.error(x)\n   sendBeacon(u) */', 'a block comment'],
    ['const importance = 1; reimport(x);', 'names that only contain import'],
  ])('does not report %s (%s)', (code) => {
    expect(scanSource('src/app/x.ts', code)).toEqual([]);
  });

  it('keeps the exemptions narrow', () => {
    // safeLog may write to the console but not fetch; fetchSample may fetch but not log.
    expect(scanSource(SAFE_LOG, 'console.error(1); fetch(u);').map((v) => v.rule)).toEqual(['fetch(']);
    expect(scanSource(FETCH_SAMPLE, 'fetch(u); console.error(1);').map((v) => v.rule)).toEqual(['console.']);
    // The lockdown may name the five disabled APIs but not sendBeacon, the console or a bad import,
    // and since the owner decision of 2026-11-25 ("Tighten to name only") not call one either.
    const rules = scanSource(LOCKDOWN, 'sendBeacon(u); console.log(1); import(x); new WebSocket(u);').map(
      (v) => v.rule,
    );
    expect(rules).toEqual(['console.', 'dynamic import(', 'sendBeacon', 'WebSocket']);
  });

  // Owner decision 2026-11-25, "Tighten to name only": the lockdown may name and replace the five
  // APIs, and a call to one fails the scan there too.
  it('lets the lockdown module name and replace the five Disabled_Network_APIs, but not call them', () => {
    const rule = (api: string): string => (api === 'fetch' ? 'fetch(' : api);
    for (const api of DISABLED_NETWORK_APIS) {
      expect(
        scanSource(LOCKDOWN, `const a = '${api}';\nself.${api} = blocked;\nself['${api}'] = blocked;\nconst b = self[a];\nconst c = typeof ${api};`),
      ).toEqual([]);
      // PR #37 review round 2, blocking: any read of the API's value is reported there, so a call
      // through Reflect.apply, an alias or a tagged template is caught too.
      for (const call of [
        `${api}(u);`,
        `new ${api}(u);`,
        `self.${api}(u);`,
        `${api}.call(self, u);`,
        `globalThis['${api}'](u);`,
        `Reflect.apply(${api}, self, [u]);`,
        `const f = self.${api};`,
        `const g = self['${api}'];`,
        `${api}\`u\`;`,
      ]) {
        expect(scanSource(LOCKDOWN, call).map((v) => v.rule)).toEqual([rule(api)]);
      }
      expect(scanSource('src/app/x.ts', `${api}(u);`).map((v) => v.rule)).toEqual([
        api === 'fetch' ? 'fetch(' : api,
      ]);
    }
  });

  it('skips test files, src/testing and non-source files', () => {
    expect(isScannedPath('src/app/a.ts')).toBe(true);
    expect(isScannedPath('src/app/a.tsx')).toBe(true);
    expect(isScannedPath('src/app/a.test.ts')).toBe(false);
    expect(isScannedPath('src/app/a.property.test.tsx')).toBe(false);
    expect(isScannedPath('src/testing/helper.ts')).toBe(false);
    expect(isScannedPath('src/app/data.json')).toBe(false);
    expect(isScannedPath('src/testingground/a.ts')).toBe(true);
  });
});
