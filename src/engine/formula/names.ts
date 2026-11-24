import { parseCellAddress } from '../../model/address';
import { findFunctionCalls, hasIndexOrOffsetCall, normalizeFunctionName } from './calls';
import { tokenizeFormula, type FormulaToken } from './tokenize';

// Name walk (design, "Name expansion"). Pure: it works on the stored formula text and the
// stored definition texts, and never asks the engine.

export interface NameDefinition {
  name: string; // as the workbook defines it
  scope: string | null; // sheet name, or null for workbook scope
  text: string; // the stored definition without '='
  usable: boolean; // false when the definition is not loaded (9.10)
}

export interface NameUse {
  name: string;
  sheet?: string; // optional sheet qualifier
}

export interface NameExpansion {
  name: string;
  ownUnusable: boolean;
  unsupported: string[];
  volatile: string[];
  unusable: string[];
  circular: boolean;
  indexOrOffset: boolean;
}

const VOLATILE_FUNCTIONS: ReadonlySet<string> = new Set(['RAND', 'RANDBETWEEN', 'NOW', 'TODAY']);

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function byNameIgnoringCase(a: string, b: string): number {
  return compareCodeUnits(a.toLowerCase(), b.toLowerCase());
}

// Text of a quoted sheet name without its quotes, with `''` read as `'`.
function unquoteSheetName(text: string): string {
  const closed = text.length >= 2 && text.endsWith("'");
  return text.slice(1, closed ? -1 : undefined).replace(/''/g, "'");
}

function isCellAddress(text: string): boolean {
  return parseCellAddress(text).ok;
}

// A column such as `A` or `$XFD`, which only means a column when it sits next to `:` (`A:A`).
function isColumnLetters(text: string): boolean {
  const bare = text.startsWith('$') ? text.slice(1) : text;
  return /^[A-Za-z]{1,3}$/.test(bare) && isCellAddress(`${bare}1`);
}

function neighbourIsColon(tokens: readonly FormulaToken[], index: number, step: 1 | -1): boolean {
  let j = index + step;
  while (tokens[j]?.kind === 'whitespace') j += step;
  const t = tokens[j];
  return t !== undefined && t.kind === 'operator' && t.text === ':';
}

export function namesUsedBy(text: string): NameUse[] {
  const tokens = tokenizeFormula(text);
  const uses: NameUse[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i] as FormulaToken;
    if (t.kind !== 'name') continue;
    const next = tokens[i + 1];
    if (next !== undefined && next.kind === 'paren' && next.text === '(') continue; // a call
    if (next !== undefined && next.kind === 'operator' && next.text === '!') continue; // a sheet qualifier
    const upper = t.text.toUpperCase();
    if (upper === 'TRUE' || upper === 'FALSE') continue;
    if (isCellAddress(t.text)) continue;
    if (isColumnLetters(t.text) && (neighbourIsColon(tokens, i, 1) || neighbourIsColon(tokens, i, -1))) continue;
    const bang = tokens[i - 1];
    const qualifier = tokens[i - 2];
    let sheet: string | undefined;
    if (bang !== undefined && bang.kind === 'operator' && bang.text === '!' && qualifier !== undefined) {
      if (qualifier.kind === 'sheetName') sheet = unquoteSheetName(qualifier.text);
      else if (qualifier.kind === 'name') sheet = qualifier.text;
    }
    const key = `${sheet === undefined ? '' : sheet.toLowerCase()}\u0000${t.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uses.push(sheet === undefined ? { name: t.text } : { name: t.text, sheet });
  }
  return uses;
}

function findDefinition(
  defs: readonly NameDefinition[],
  scope: string | null,
  name: string,
): NameDefinition | undefined {
  const wantScope = scope === null ? null : scope.toLowerCase();
  const wantName = name.toLowerCase();
  return defs.find(
    (d) =>
      (d.scope === null ? null : d.scope.toLowerCase()) === wantScope && d.name.toLowerCase() === wantName,
  );
}

// Sheet scope first (the qualifier's sheet if written, else `fromSheet`), then workbook scope.
// `fromSheet` null (a workbook-scope definition) searches workbook scope only, even when the
// use carries a qualifier: the design says a workbook-scope definition resolves at workbook
// scope only, and that rule is read as covering a qualified name too.
export function resolveName(
  use: NameUse,
  fromSheet: string | null,
  defs: readonly NameDefinition[],
): NameDefinition | undefined {
  if (fromSheet !== null) {
    const sheet = use.sheet ?? fromSheet;
    const local = findDefinition(defs, sheet, use.name);
    if (local !== undefined) return local;
  }
  return findDefinition(defs, null, use.name);
}

function definitionKey(def: NameDefinition): string {
  return `${def.scope === null ? '' : `s:${def.scope.toLowerCase()}`}\u0000${def.name.toLowerCase()}`;
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(compareCodeUnits);
}

function expandOne(
  start: NameDefinition,
  defs: readonly NameDefinition[],
  isSupported: (functionName: string) => boolean,
): NameExpansion {
  const unsupported = new Set<string>();
  const volatile = new Set<string>();
  const unusable = new Map<string, string>(); // lower-cased name to name as defined
  let circular = false;
  let indexOrOffset = false;
  const onPath = new Set<string>();
  const finished = new Set<string>();

  const visit = (def: NameDefinition): void => {
    onPath.add(definitionKey(def));
    const tokens = tokenizeFormula(def.text);
    for (const call of findFunctionCalls(tokens)) {
      const fn = normalizeFunctionName(call.name);
      if (!isSupported(fn)) unsupported.add(fn);
      if (VOLATILE_FUNCTIONS.has(fn)) volatile.add(fn);
    }
    if (hasIndexOrOffsetCall(tokens)) indexOrOffset = true;
    for (const use of namesUsedBy(def.text)) {
      const m = resolveName(use, def.scope, defs);
      if (m === undefined) continue;
      if (!m.usable) {
        unusable.set(m.name.toLowerCase(), m.name);
      } else if (onPath.has(definitionKey(m))) {
        circular = true;
      } else if (finished.has(definitionKey(m))) {
        continue;
      } else {
        visit(m);
      }
    }
    onPath.delete(definitionKey(def));
    finished.add(definitionKey(def));
  };

  const ownUnusable = !start.usable;
  if (!ownUnusable) visit(start);
  return {
    name: start.name,
    ownUnusable,
    unsupported: sortedUnique(unsupported),
    volatile: sortedUnique(volatile),
    unusable: [...unusable.values()].sort(byNameIgnoringCase),
    circular,
    indexOrOffset,
  };
}

// One entry for each defined name the formula uses directly, sorted A to Z by `name` without
// regard to letter case.
export function expandNames(
  formula: string,
  formulaSheet: string,
  defs: readonly NameDefinition[],
  isSupported: (functionName: string) => boolean,
): NameExpansion[] {
  const starts = new Map<string, NameDefinition>();
  for (const use of namesUsedBy(formula)) {
    const def = resolveName(use, formulaSheet, defs);
    if (def !== undefined) starts.set(definitionKey(def), def);
  }
  return [...starts.values()]
    .map((def) => expandOne(def, defs, isSupported))
    .sort((a, b) => byNameIgnoringCase(a.name, b.name));
}
