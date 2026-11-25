import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { blankComments, lineOfNode, parseSource, specifierText } from './sourceSyntax';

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

// Rules each allowed module is exempt from. In the lockdown the exemption covers naming and
// replacing the APIs only: a call to one is reported there too (owner decision 2026-11-25,
// "Tighten to name only"). Any read of an API's value is reported there, since a scan cannot follow
// an alias (PR #37 review round 2, blocking).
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

// The text of a string, template, regular expression or JSX text may hold `import(`. As the text
// scan did, it is a finding unless a relative string specifier follows (PR #36 review round 2,
// blocking 2).
const IMPORT_TEXT = /(?<![\w$.])import\s*\(/g;
const RELATIVE_SPECIFIER = /^\s*(['"`])\.{1,2}\/[^'"`]*\1\s*[,)]/;

// A name that declares a property or member rather than reading a global: `{ fetch: 0 }`,
// `interface I { console: T }`, a class field or method, an enum member (PR #36 review round 2,
// should fix 1). A shorthand `{ fetch }` reads the variable and is still reported.
function isDeclaredName(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === node
  );
}

// True when a use of an API name only names or replaces it: a string that is not a property key
// read (`'fetch'`), the target of an assignment (`self.fetch = x`, `self['fetch'] = x`) or the
// operand of typeof. Every other use reads the API's value, which is how a call starts:
// `fetch(u)`, `Reflect.apply(fetch, ...)`, `const f = self.fetch` and a tagged template.
// Limit: `self[name]` with a computed key is not seen.
function namesOrReplaces(node: ts.Node): boolean {
  let target: ts.Node = node;
  const parent = target.parent;
  const isKey =
    (ts.isPropertyAccessExpression(parent) && parent.name === target) ||
    (ts.isElementAccessExpression(parent) && parent.argumentExpression === target);
  if (isKey) target = parent;
  else if (ts.isStringLiteralLike(node)) return true;
  while (ts.isParenthesizedExpression(target.parent)) target = target.parent;
  const outer = target.parent;
  if (ts.isTypeOfExpression(outer)) return true;
  return ts.isBinaryExpression(outer) && outer.operatorToken.kind === ts.SyntaxKind.EqualsToken && outer.left === target;
}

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
// - string, template, regular expression and JSX text that matches a rule, as the text scan did,
//   including `import(` before a non-relative specifier (PR #36 review round 2, blocking 2);
// - not a name that declares a property or member, such as `{ fetch: 0 }` (round 2, should fix 1);
// - an `import(...)` whose argument is not a string literal that starts with ./ or ../.
export function scanSource(file: string, source: string): readonly Violation[] {
  const parsed = parseSource(file, source);
  const exempt = EXEMPT[file] ?? [];
  const found: Violation[] = [];
  const report = (node: ts.Node, rule: RuleName, called = false): void => {
    if (called || !exempt.includes(rule)) found.push({ file, line: lineOfNode(parsed, node), rule });
  };
  // Only the lockdown's exemption is for naming alone; the other allowed modules use their API.
  const callsCount = file === LOCKDOWN;
  // Literal text: a whole API name, or text that matches a rule, or `import(` before a
  // non-relative specifier.
  const scanText = (node: ts.Node, text: string, exactName: string): void => {
    const rule = NAME_RULES.get(exactName);
    if (rule !== undefined) {
      report(node, rule, callsCount && !namesOrReplaces(node));
      return;
    }
    for (const [textRule, pattern] of WORD_RULES) {
      const count = [...text.matchAll(pattern)].length;
      for (let i = 0; i < count; i += 1) report(node, textRule);
    }
    for (const match of text.matchAll(IMPORT_TEXT)) {
      if (!RELATIVE_SPECIFIER.test(text.slice(match.index + match[0].length))) report(node, 'dynamic import(');
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const rule = NAME_RULES.get(node.text);
      if (rule !== undefined && !isDeclaredName(node)) report(node, rule, callsCount && !namesOrReplaces(node));
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      scanText(node, node.text, node.text);
    } else if (ts.isRegularExpressionLiteral(node)) {
      // The pattern between the slashes, without the flags (PR #36 review round 2, blocking 2).
      scanText(node, node.text, node.text.slice(1, node.text.lastIndexOf('/')));
    } else if (ts.isJsxText(node)) {
      scanText(node, node.text, node.text.trim());
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const text = specifierText(node.arguments[0]);
      if (text === undefined || !/^\.{1,2}\//.test(text)) report(node, 'dynamic import(');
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
