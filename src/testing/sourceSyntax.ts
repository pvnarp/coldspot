import ts from 'typescript';

// Parsing helpers for the source scan and the import graph tests (PR #36 review round 1, blocking 2
// and 3). They use the TypeScript compiler API that is already installed for the build, so a regular
// expression literal, a comment inside a call or a string that looks like code is read the way the
// compiler reads it, not by a text pattern.

function scriptKind(file: string): ts.ScriptKind {
  if (file.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (file.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(file)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

export function parseSource(file: string, source: string): ts.SourceFile {
  const kind = scriptKind(file);
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
}

export function lineOfNode(file: ts.SourceFile, node: ts.Node): number {
  return file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
}

// Every node and token of the file, in source order.
export function eachNode(file: ts.SourceFile, visit: (node: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    visit(node);
    for (const child of node.getChildren(file)) walk(child);
  };
  walk(file);
}

// The source with every comment replaced by spaces (newlines kept, so line numbers stay right).
// A comment sits in the trivia before some token, so the leading and trailing comment ranges at the
// start of every token cover all of them.
export function blankComments(source: string, fileName = 'x.ts'): string {
  const file = parseSource(fileName, source);
  const ranges = new Map<number, number>();
  eachNode(file, (node) => {
    if (node.getChildCount(file) > 0) return;
    for (const range of [
      ...(ts.getLeadingCommentRanges(source, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(source, node.pos) ?? []),
    ]) {
      ranges.set(range.pos, range.end);
    }
  });
  let out = source;
  for (const [start, end] of ranges) {
    out = out.slice(0, start) + out.slice(start, end).replace(/[^\n]/g, ' ') + out.slice(end);
  }
  return out;
}

export interface ModuleRef {
  readonly specifier: string;
  // True for `import type ... from`, `export type ... from` and an `import('x')` type, which the
  // build erases. With verbatimModuleSyntax, `import { type A } from 'x'` keeps a runtime import of
  // 'x', so only a statement-level `type` makes a reference type-only.
  readonly typeOnly: boolean;
  // Set for an `import(...)` or `require(...)` whose argument is not a string literal: the module
  // cannot be known from the source. `specifier` then holds the argument's text.
  readonly computed?: true;
}

// The text of a module specifier written as a literal, also inside parentheses, `as const`,
// `satisfies` or a type assertion (PR #36 review round 2, should fix 2); undefined otherwise.
export function specifierText(node: ts.Node | undefined): string | undefined {
  let at = node;
  while (at !== undefined && (ts.isParenthesizedExpression(at) || ts.isAsExpression(at) || ts.isSatisfiesExpression(at) || ts.isTypeAssertionExpression(at))) {
    at = at.expression;
  }
  return at !== undefined && (ts.isStringLiteral(at) || ts.isNoSubstitutionTemplateLiteral(at)) ? at.text : undefined;
}

// A module reference with the node that makes it (the import or export declaration, the
// `import x = require` declaration, the import type node or the call) and the line of its
// specifier. Added for the rules scan (PR #66 review round 1, blocking 2): it reads which names an
// import takes and reports the import's own line.
export interface ModuleRefSite {
  readonly ref: ModuleRef;
  readonly site: ts.Node;
  readonly line: number;
}

// Every module reference of a file, in source order: static imports and re-exports, side-effect
// imports, `import x = require('x')`, dynamic `import(...)`, `require(...)` and import types, also
// in JSDoc. Every reference of a declaration file is type-only: the build emits nothing for one
// (PR #36 review round 2, should fix 3).
export function moduleRefs(fileName: string, source: string): readonly ModuleRef[] {
  return moduleRefSites(fileName, source).map((found) => found.ref);
}

// The same references as moduleRefs, each with its site and line.
export function moduleRefSites(fileName: string, source: string): readonly ModuleRefSite[] {
  const file = parseSource(fileName, source);
  const declarationFile = file.isDeclarationFile;
  const found: ModuleRefSite[] = [];
  const add = (site: ts.Node, argument: ts.Node | undefined, typeOnly: boolean): void => {
    const text = specifierText(argument);
    const erased = typeOnly || declarationFile;
    const line = lineOfNode(file, argument ?? site);
    if (text !== undefined) found.push({ ref: { specifier: text, typeOnly: erased }, site, line });
    else if (argument !== undefined) {
      found.push({ ref: { specifier: argument.getText(file), typeOnly: erased, computed: true }, site, line });
    }
  };
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      add(node, node.moduleSpecifier, node.importClause?.isTypeOnly === true);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      add(node, node.moduleSpecifier, node.isTypeOnly);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node, node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node, node.argument.literal, true);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      if (isImport || isRequire) add(node, node.arguments[0], false);
    }
    // JSDoc is not a child: `/** @typedef {import('x').T} */` is reached only through it.
    for (const doc of (node as { jsDoc?: readonly ts.Node[] }).jsDoc ?? []) walk(doc);
    ts.forEachChild(node, walk);
  };
  walk(file);
  return found;
}
