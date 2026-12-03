import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';
import { lineOfNode, parseSource } from './sourceSyntax';

// Task 22.1 (spec 3, Requirements 6.12, 16.11, 16.12, 17.1, 17.4, 17.6, 17.7, 20.1, 20.2, 20.6; design,
// "Scans", source scan). The scan of the new code of the guided check UI, as `rulesScan.ts` is for spec 2.
// It uses the parser helpers of `sourceSyntax.ts` and does not edit `sourceScan.ts`. The network, console
// and dynamic import rules stay with spec 1's `sourceScan.test.ts`, which already covers all of src/.
//
// Reported, each by the rule name below:
// - style: a `style` JSX attribute or object property, `style=` text, `setAttribute('style'`, `cssText`,
//   any `.style` member read (the base of a `.style.x = v` assignment) and a `<style>` element or text;
// - data: a `data:` address in string, template or JSX text;
// - address: an `http://` or `https://` literal outside src/app/guided/siteConfig.ts;
// - xmlns: the name `xmlns` as an attribute, identifier or text;
// - storage: localStorage, sessionStorage, indexedDB, `.cookie`, pushState, replaceState, `location.hash`;
// - clipboard: `.clipboard` outside src/app/clipboard/copyText.ts;
// - clock or random: `Math.random` or `Date.now` in src/rules/view.
//
// Limits: it reads source text with the TypeScript compiler. It reads names, not meaning: a name built
// at run time (`el['sty' + 'le']`), an alias (`const M = Math; M.random()`) and a style set through a
// helper that this folder does not hold escape it. Comments are never matched. It does not run the app;
// the rendered scan and the build scan check the output.

export type GuidedRule = 'style' | 'data:' | 'address' | 'xmlns' | 'storage' | 'clipboard' | 'clock or random';

export interface GuidedViolation {
  readonly file: string;
  readonly line: number;
  readonly rule: GuidedRule;
}

export const SITE_CONFIG_FILE = 'src/app/guided/siteConfig.ts';
export const COPY_TEXT_FILE = 'src/app/clipboard/copyText.ts';
export const VIEW_FOLDER = 'src/rules/view/';

/** Whole folders under src/app that hold only new code of this plan. */
export const GUIDED_FOLDERS: readonly string[] = ['src/app/screens', 'src/app/parts', 'src/app/guided', 'src/app/clipboard'];

/**
 * The new files of src/rules/view and src/rules/number (tasks 1.3, 10.1, 13.1, 13.4, 13.6, 16.1, 16.3
 * and 16.5), plus the two new files that sit in src/app itself (the root error text and the logged
 * Fix_Hints). `ruleView.ts` and `format.ts` are spec 2 files that spec 3 only edited, so they are not here.
 */
export const GUIDED_FILES: readonly string[] = [
  'src/rules/number/money.ts',
  'src/rules/number/precise.ts',
  'src/rules/view/copyText.ts',
  'src/rules/view/detailView.ts',
  'src/rules/view/fixHints.ts',
  'src/rules/view/mapTiles.ts',
  'src/rules/view/offBy.ts',
  'src/rules/view/precision.ts',
  'src/rules/view/resultGroups.ts',
  'src/rules/view/testableCount.ts',
  'src/rules/view/whyLine.ts',
  'src/app/rootErrors.ts',
  'src/app/fixHintsLogged.ts',
];

const STORAGE_NAMES: ReadonlySet<string> = new Set(['localStorage', 'sessionStorage', 'indexedDB', 'pushState', 'replaceState']);

const TEXT_RULES: readonly (readonly [GuidedRule, RegExp])[] = [
  ['style', /(?<![\w-])style\s*=/i],
  ['style', /<style\b/i],
  ['data:', /(?<![\w$-])data:/i],
  ['xmlns', /xmlns/i],
];
const ADDRESS_TEXT = /https?:\/\//i;

// The name a node reads as a member: `a.b` and `a['b']` give 'b'.
function memberName(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text;
  return undefined;
}

function baseText(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    let base: ts.Expression = node.expression;
    while (ts.isParenthesizedExpression(base)) base = base.expression;
    if (ts.isIdentifier(base)) return base.text;
    const inner = memberName(base);
    if (inner !== undefined) return inner;
  }
  return undefined;
}

export function scanGuidedSource(file: string, source: string): readonly GuidedViolation[] {
  const parsed = parseSource(file, source);
  const found: GuidedViolation[] = [];
  const report = (node: ts.Node, rule: GuidedRule): void => {
    found.push({ file, line: lineOfNode(parsed, node), rule });
  };
  const inView = file.startsWith(VIEW_FOLDER);
  const scanText = (node: ts.Node, text: string): void => {
    for (const [rule, pattern] of TEXT_RULES) if (pattern.test(text)) report(node, rule);
    if (file !== SITE_CONFIG_FILE && ADDRESS_TEXT.test(text)) report(node, 'address');
    if (text === 'cssText') report(node, 'style');
    if (STORAGE_NAMES.has(text) || text === 'cookie') report(node, 'storage');
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(parsed);
      if (name === 'style') report(node, 'style');
      if (name === 'xmlns' || name.startsWith('xmlns:')) report(node, 'xmlns');
    } else if (ts.isJsxOpeningLikeElement(node) && node.tagName.getText(parsed) === 'style') {
      report(node, 'style');
    } else if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
      const name = ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name) ? node.name.text : undefined;
      if (name === 'style') report(node, 'style');
    } else if (ts.isIdentifier(node)) {
      if (node.text === 'cssText') report(node, 'style');
      if (node.text === 'xmlns') report(node, 'xmlns');
      if (STORAGE_NAMES.has(node.text)) report(node, 'storage');
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      scanText(node, node.text);
    } else if (ts.isJsxText(node)) {
      scanText(node, node.text);
    }
    const member = memberName(node);
    if (member !== undefined) {
      const base = baseText(node);
      if (member === 'style') report(node, 'style');
      if (member === 'cookie') report(node, 'storage');
      if (member === 'hash' && base !== undefined && /^location$/i.test(base)) report(node, 'storage');
      if (member === 'clipboard' && file !== COPY_TEXT_FILE) report(node, 'clipboard');
      if (inView && ((member === 'random' && base === 'Math') || (member === 'now' && base === 'Date'))) report(node, 'clock or random');
    }
    if (ts.isCallExpression(node) && memberName(node.expression) === 'setAttribute') {
      const first = node.arguments[0];
      if (first !== undefined && ts.isStringLiteralLike(first) && first.text.toLowerCase() === 'style') report(node, 'style');
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  const seen = new Set<string>();
  return found
    .filter((v) => {
      const key = `${v.line}:${v.rule}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
}

const PRODUCTION = /\.(?:[cm]?ts|tsx)$/;
const TEST_FILE = /\.test\.tsx?$/;

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

/** The production files in scope, relative to the repo root, sorted. */
export function guidedScopedFiles(): string[] {
  const root = process.cwd();
  const fromFolders = GUIDED_FOLDERS.flatMap((folder) => listFiles(join(root, folder)))
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter((file) => PRODUCTION.test(file) && !TEST_FILE.test(file));
  return [...new Set([...fromFolders, ...GUIDED_FILES])].sort();
}

export function scanGuidedTree(): { files: string[]; violations: GuidedViolation[] } {
  const root = process.cwd();
  const files = guidedScopedFiles();
  return { files, violations: files.flatMap((file) => scanGuidedSource(file, readFileSync(join(root, file), 'utf8'))) };
}
