import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DISABLED_NETWORK_APIS } from '../worker/lockdown';

// Task 22.3 (design, "Network and policy tests", source scan test; requirements 5.3, 16.2, 16.4,
// 16.6). The scan fails when a network API, a dynamic import of a non-relative specifier or a
// console call appears in production code outside the allowed modules.
//
// How this scan reads the design where it is silent (the same reading as eslint.config.js):
// - Files scanned: every .ts, .tsx, .js, .jsx, .mts and .cts file under src/ except test files
//   (*.test.* and *.spec.*) and src/testing/. Test files and the test helpers there use console
//   spies and name the APIs on purpose. eslint.config.js turns the global and property rules off
//   for test files, and the scan follows that. src/testing/ holds test helpers only.
// - Comments are removed before matching, so a comment that names console.error or WebSocket is not
//   a violation. String literals are kept, because the dynamic import check needs the specifier,
//   and a string that names an API is a real finding to look at.
// - Each allowed module is allowed only what eslint.config.js allows it: src/log/safeLog.ts the
//   console, src/net/fetchSample.ts fetch(, src/worker/lockdown.ts the five Disabled_Network_APIs
//   (it replaces them and may name them). The design lists the first two modules; the lockdown
//   exception comes from task 22.3. Nothing else is exempt, and sendBeacon is exempt nowhere.
//
// Limits: this is a text scan, not a parser. A regular expression literal that holds a quote
// character, or code assembled from strings at run time, can escape it. The ESLint rules and code
// review cover those cases. The scan reads source files only; it does not run the app.

type RuleName =
  | 'fetch('
  | 'XMLHttpRequest'
  | 'WebSocket'
  | 'EventSource'
  | 'sendBeacon'
  | 'importScripts'
  | 'dynamic import('
  | 'console.';

export interface Violation {
  readonly file: string;
  readonly line: number;
  readonly rule: RuleName;
}

const FETCH_SAMPLE = 'src/net/fetchSample.ts';
const SAFE_LOG = 'src/log/safeLog.ts';
const LOCKDOWN = 'src/worker/lockdown.ts';

// Rules each allowed module is exempt from.
const EXEMPT: Readonly<Record<string, readonly RuleName[]>> = {
  [SAFE_LOG]: ['console.'],
  [FETCH_SAMPLE]: ['fetch('],
  [LOCKDOWN]: ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'],
};

const WORD_RULES: readonly (readonly [RuleName, RegExp])[] = [
  ['fetch(', /(?<![\w$])fetch\s*\(/g],
  ['XMLHttpRequest', /(?<![\w$])XMLHttpRequest(?![\w$])/g],
  ['WebSocket', /(?<![\w$])WebSocket(?![\w$])/g],
  ['EventSource', /(?<![\w$])EventSource(?![\w$])/g],
  ['sendBeacon', /(?<![\w$])sendBeacon(?![\w$])/g],
  ['importScripts', /(?<![\w$])importScripts(?![\w$])/g],
  ['console.', /(?<![\w$])console\s*\./g],
];

// Replaces every comment with spaces (newlines kept, so line numbers stay right). Strings and
// template literals are copied as they are, so a // inside 'http://x' is not read as a comment.
export function stripComments(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const c = source[i] as string;
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
    } else if (c === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < n) {
        out += '  ';
        i += 2;
      }
    } else if (c === "'" || c === '"' || c === '`') {
      out += c;
      i += 1;
      while (i < n && source[i] !== c) {
        if (source[i] === '\\' && i + 1 < n) {
          out += source[i];
          i += 1;
        }
        out += source[i];
        i += 1;
      }
      if (i < n) {
        out += c;
        i += 1;
      }
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

// A dynamic import is allowed only when its argument is a string literal that starts with ./ or ../.
const RELATIVE_SPECIFIER = /^\s*(['"])\.{1,2}\/[^'"]*\1\s*[,)]/;

// Scans the text of one file. `file` is the path relative to the repo root with forward slashes.
export function scanSource(file: string, source: string): readonly Violation[] {
  const text = stripComments(source);
  const exempt = EXEMPT[file] ?? [];
  const found: Violation[] = [];
  for (const [rule, pattern] of WORD_RULES) {
    if (exempt.includes(rule)) continue;
    for (const match of text.matchAll(pattern)) {
      found.push({ file, line: lineOf(text, match.index), rule });
    }
  }
  for (const match of text.matchAll(/(?<![\w$.])import\s*\(/g)) {
    const rest = text.slice(match.index + match[0].length);
    if (!RELATIVE_SPECIFIER.test(rest)) {
      found.push({ file, line: lineOf(text, match.index), rule: 'dynamic import(' });
    }
  }
  return found.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const TEST_FILE = /\.(?:test|spec)\.[^/]+$/;

export function isScannedPath(file: string): boolean {
  return SOURCE_FILE.test(file) && !TEST_FILE.test(file) && !file.startsWith('src/testing/');
}

function listFiles(dir: string): string[] {
  const names = readdirSync(dir, { withFileTypes: true });
  return names.flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

function scanTree(): { scanned: string[]; violations: Violation[] } {
  const root = process.cwd();
  const scanned = listFiles(join(root, 'src'))
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter(isScannedPath)
    .sort();
  const violations = scanned.flatMap((file) => scanSource(file, readFileSync(join(root, file), 'utf8')));
  return { scanned, violations };
}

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
    // The lockdown may name the five disabled APIs but not sendBeacon, the console or a bad import.
    const rules = scanSource(LOCKDOWN, 'sendBeacon(u); console.log(1); import(x); new WebSocket(u);').map(
      (v) => v.rule,
    );
    expect(rules).toEqual(['console.', 'dynamic import(', 'sendBeacon']);
  });

  it('exempts exactly the five Disabled_Network_APIs in the lockdown module', () => {
    for (const api of DISABLED_NETWORK_APIS) {
      expect(scanSource(LOCKDOWN, `${api}(u);\nconst a = '${api}';`)).toEqual([]);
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
