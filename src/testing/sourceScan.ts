import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { blankComments, lineOfNode, parseSource } from './sourceSyntax';

// Task 22.3 (design, "Network and policy tests", source scan test; requirements 5.3, 16.2, 16.4,
// 16.6). The scan fails when a network API, a dynamic import of a non-relative specifier or a
// console call appears in production code outside the allowed modules.
//
// How this scan reads the design where it is silent (the same reading as eslint.config.js):
// - Files scanned: every .ts, .tsx, .js, .jsx, .mts and .cts file under src/ except test files
//   (*.test.ts and *.test.tsx, the files Vitest collects) and src/testing/. Test files and the test helpers there use console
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
// Limits: the scan parses each file with the TypeScript compiler (since PR #36 review round 1), but
// it reads names, not meaning: code that builds a name from pieces at run time (globalThis['fe' +
// 'tch']) escapes it. The ESLint rules and code review cover those cases. It reads source files
// only; it does not run the app.

export type RuleName =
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

export const FETCH_SAMPLE = 'src/net/fetchSample.ts';
export const SAFE_LOG = 'src/log/safeLog.ts';
export const LOCKDOWN = 'src/worker/lockdown.ts';

// Rules each allowed module is exempt from.
const EXEMPT: Readonly<Record<string, readonly RuleName[]>> = {
  [SAFE_LOG]: ['console.'],
  [FETCH_SAMPLE]: ['fetch('],
  [LOCKDOWN]: ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'],
};

// Text rules for string and template text, so a string that names an API is still a finding to
// look at, as before.
const WORD_RULES: readonly (readonly [RuleName, RegExp])[] = [
  ['fetch(', /(?<![\w$])fetch\s*\(/g],
  ['XMLHttpRequest', /(?<![\w$])XMLHttpRequest(?![\w$])/g],
  ['WebSocket', /(?<![\w$])WebSocket(?![\w$])/g],
  ['EventSource', /(?<![\w$])EventSource(?![\w$])/g],
  ['sendBeacon', /(?<![\w$])sendBeacon(?![\w$])/g],
  ['importScripts', /(?<![\w$])importScripts(?![\w$])/g],
  ['console.', /(?<![\w$])console\s*\./g],
];

// The rule a name belongs to, when the name is used in code (an identifier, or a string that is
// exactly the name, as in globalThis['fetch']).
// A Map, not an object: an identifier such as toString must not find a prototype member.
const NAME_RULES: ReadonlyMap<string, RuleName> = new Map<string, RuleName>([
  ['fetch', 'fetch('],
  ['XMLHttpRequest', 'XMLHttpRequest'],
  ['WebSocket', 'WebSocket'],
  ['EventSource', 'EventSource'],
  ['sendBeacon', 'sendBeacon'],
  ['importScripts', 'importScripts'],
  ['console', 'console.'],
]);

// Replaces every comment with spaces (newlines kept, so line numbers stay right), as the compiler
// reads comments: a regular expression or a string that holds // or /* is not a comment.
export function stripComments(source: string): string {
  return blankComments(source);
}

// Scans the text of one file. `file` is the path relative to the repo root with forward slashes.
// The file is parsed with the TypeScript compiler, so comments are skipped and a regular expression
// literal is read as one (PR #36 review round 1, blocking 2). Reported:
// - any identifier fetch, XMLHttpRequest, WebSocket, EventSource, sendBeacon, importScripts or
//   console, however it is used (a call, `fetch?.()`, `const log = console`, a property name), and
//   a string that is exactly one of those names;
// - string and template text that matches a rule, as the text scan did;
// - an `import(...)` whose argument is not a string literal that starts with ./ or ../.
export function scanSource(file: string, source: string): readonly Violation[] {
  const parsed = parseSource(file, source);
  const exempt = EXEMPT[file] ?? [];
  const found: Violation[] = [];
  const report = (node: ts.Node, rule: RuleName): void => {
    if (!exempt.includes(rule)) found.push({ file, line: lineOfNode(parsed, node), rule });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const rule = NAME_RULES.get(node.text);
      if (rule !== undefined) report(node, rule);
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const rule = NAME_RULES.get(node.text);
      if (rule !== undefined) report(node, rule);
      else {
        for (const [textRule, pattern] of WORD_RULES) {
          const count = [...node.text.matchAll(pattern)].length;
          for (let i = 0; i < count; i += 1) report(node, textRule);
        }
      }
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const argument = node.arguments[0];
      const relative = argument !== undefined && ts.isStringLiteral(argument) && /^\.{1,2}\//.test(argument.text);
      if (!relative) report(node, 'dynamic import(');
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return found.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/;
// Test files are what Vitest collects (vitest.config.ts: src/**/*.test.{ts,tsx}); a .spec file or a
// helper named *.test.helpers.ts is production code and is scanned (PR #36 review round 1, should
// fix 2). src/testing/ holds test helpers only, and the import graph test fails if production code
// imports one at run time.
const TEST_FILE = /\.test\.tsx?$/;

export function isScannedPath(file: string): boolean {
  return SOURCE_FILE.test(file) && !TEST_FILE.test(file) && !file.startsWith('src/testing/');
}

function listFiles(dir: string): string[] {
  const names = readdirSync(dir, { withFileTypes: true });
  return names.flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

export function scanTree(): { scanned: string[]; violations: Violation[] } {
  const root = process.cwd();
  const scanned = listFiles(join(root, 'src'))
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter(isScannedPath)
    .sort();
  const violations = scanned.flatMap((file) => scanSource(file, readFileSync(join(root, file), 'utf8')));
  return { scanned, violations };
}

