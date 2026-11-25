import ts from 'typescript';

// Parsing helpers for the source scan and the import graph tests (PR #36 review round 1, blocking 2
// and 3). They use the TypeScript compiler API that is already installed for the build, so a regular
// expression literal, a comment inside a call or a string that looks like code is read the way the
// compiler reads it, not by a text pattern.

export function parseSource(file: string, source: string): ts.SourceFile {
  const kind = /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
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

function literalText(node: ts.Node | undefined): string | undefined {
  return node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;
}

// Every module reference of a file, in source order: static imports and re-exports, side-effect
// imports, `import x = require('x')`, dynamic `import(...)`, `require(...)` and import types.
export function moduleRefs(fileName: string, source: string): readonly ModuleRef[] {
  const file = parseSource(fileName, source);
  const found: ModuleRef[] = [];
  const add = (argument: ts.Node | undefined, typeOnly: boolean): void => {
    const text = literalText(argument);
    if (text !== undefined) found.push({ specifier: text, typeOnly });
    else if (argument !== undefined) found.push({ specifier: argument.getText(file), typeOnly, computed: true });
  };
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier, node.importClause?.isTypeOnly === true);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      add(node.moduleSpecifier, node.isTypeOnly);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(node.moduleReference.expression, node.isTypeOnly);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(node.argument.literal, true);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isImport = callee.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
      if (isImport || isRequire) add(node.arguments[0], false);
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return found;
}
