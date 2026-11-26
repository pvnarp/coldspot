import { readdirSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import ts from 'typescript';
import { isScannedPath, scanSource } from './sourceScan';
import { lineOfNode, moduleRefSites, parseSource } from './sourceSyntax';

// The helpers of task 24.1's scan. The scope, the checks and the limits are described at the top of
// src/security/rulesScan.test.ts. They live here so that task 24.3 can reuse scanRulesFile without
// registering the scan's tests twice (PR #66 review round 1, should fix 2).
export interface RulesViolation {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
}

export const CLOCK_FILE = 'src/rules/wiring/clock.ts';
const RULES_DIR = 'src/rules/';
export const RUN_CHECK_FILE = 'src/rules/check/runCheck.ts';
const WIRING_DIR = 'src/rules/wiring/';
export const PANEL_FILES: readonly string[] = [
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
  return object === undefined ? [] : boundReads(node.name, object);
}

// The members an object binding pattern reads from the object it stands for. A nested pattern reads
// a member of a member: `const { document: { cookie } } = window` reads document.cookie, because a
// member of the global object stands for the global of that name (PR #66 review round 2, should
// fix 3). A nested pattern under any other object stands for no name the scan knows.
function boundReads(
  pattern: ts.ObjectBindingPattern,
  object: string,
): readonly { object: string; name: string; at: ts.Node }[] {
  return pattern.elements.flatMap((element) => {
    const key = element.propertyName ?? element.name;
    if (!ts.isIdentifier(key) && !ts.isStringLiteralLike(key)) return [];
    const read = { object, name: key.text, at: element };
    if (!ts.isObjectBindingPattern(element.name)) return [read];
    const nested = GLOBAL_OBJECTS.has(object) ? boundReads(element.name, key.text) : [];
    return [read, ...nested];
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

export function scopedFiles(): string[] {
  const root = process.cwd();
  return listFiles(join(root, 'src'))
    .map((path) => relative(root, path).split(sep).join('/'))
    .filter((file) => isScannedPath(file) && inScope(file))
    .sort();
}

