import { findFunctionCalls, hasIndexOrOffsetCall, normalizeFunctionName } from './calls';
import { isColumnLetters, isColumnRangeEnd, readQualifier } from './qualifier';
import { tokenizeFormula } from './tokenize';
import { parseCellAddress } from '../../model/address';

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
  workbookScope?: true; // written `[0]!Name`: resolved at workbook scope, past a sheet-scope name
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

// The names a formula or definition text uses, in order of first appearance, once each. The
// shared qualifier reader decides what is a sheet part, a link prefix and an item: a name is
// emitted only when it is the item of an operand with no link prefix (with its sheet, if
// written), and never for a token that is part of a sheet part.
export function namesUsedBy(text: string): NameUse[] {
  const tokens = tokenizeFormula(text);
  const uses: NameUse[] = [];
  const seen = new Set<string>();
  let i = 0;
  while (i < tokens.length) {
    const start = i;
    const q = readQualifier(tokens, i);
    const at = q === null ? i : q.itemStart;
    i = at + 1;
    const t = tokens[at];
    if (t === undefined || t.kind !== 'name') continue;
    // A name after a link (`[1]!Rate`) belongs to another file, not to this workbook.
    if (q !== null && q.link) continue;
    const next = tokens[at + 1];
    if (next !== undefined && next.kind === 'paren' && next.text === '(') continue; // a call
    if (next !== undefined && next.kind === 'operator' && next.text === '!' && next.start === t.end) continue;
    const upper = t.text.toUpperCase();
    if (upper === 'TRUE' || upper === 'FALSE') continue;
    if (parseCellAddress(t.text).ok) continue;
    // A name cannot start with `$`: `$1` and `$A` are parts of row and column references.
    if (t.text.startsWith('$')) continue;
    if (isColumnLetters(t.text) && isColumnRangeEnd(tokens, start, at)) continue;
    const sheet = q === null ? undefined : q.sheets[q.sheets.length - 1];
    const workbookScope = q !== null && q.workbook === true;
    const key = `${workbookScope ? '\u0001' : sheet === undefined ? '' : sheet.toLowerCase()}\u0000${t.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (workbookScope) uses.push({ name: t.text, workbookScope: true });
    else uses.push(sheet === undefined ? { name: t.text } : { name: t.text, sheet });
  }
  return uses;
}

export type DefinitionIndex = ReadonlyMap<string, NameDefinition>;

function indexKey(scope: string | null, name: string): string {
  return `${scope === null ? '' : `s:${scope.toLowerCase()}`}\u0000${name.toLowerCase()}`;
}

// Definitions with the same scope and name (letter case ignored): a use resolves to the one the
// engine actually holds. That is the first one that loaded, because the engine refuses a later
// duplicate as already taken but accepts it when the earlier one was refused. When none loaded,
// the first one stands, so a use of it is reported as an unusable name.
export function indexDefinitions(defs: readonly NameDefinition[]): DefinitionIndex {
  const index = new Map<string, NameDefinition>();
  for (const d of defs) {
    const key = indexKey(d.scope, d.name);
    const held = index.get(key);
    if (held === undefined || (!held.usable && d.usable)) index.set(key, d);
  }
  return index;
}

export function resolveIn(use: NameUse, fromSheet: string | null, index: DefinitionIndex): NameDefinition | undefined {
  if (fromSheet !== null && use.workbookScope !== true) {
    const local = index.get(indexKey(use.sheet ?? fromSheet, use.name));
    if (local !== undefined) return local;
  }
  return index.get(indexKey(null, use.name));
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
  return resolveIn(use, fromSheet, indexDefinitions(defs));
}

// The definition a name used inside the definition `owner` points at. HyperFormula 3.5.0 reads
// every name inside a definition at workbook scope, even in a sheet-scope definition (observed:
// with a workbook BaseRate of 10, a sheet BaseRate of 1 and a sheet PayRate of BaseRate*2,
// =PayRate on that sheet is 20). A name written directly in a cell stays local first, through
// `resolveName`. See hyperformulaFacts.test.ts, "PR #28 review round 2, blocking 1".
export function resolveInDefinition(use: NameUse, index: DefinitionIndex): NameDefinition | undefined {
  return resolveIn(use, null, index);
}

function definitionKey(def: NameDefinition): string {
  return indexKey(def.scope, def.name);
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(compareCodeUnits);
}

interface Frame {
  def: NameDefinition;
  uses: NameUse[];
  next: number;
}

// The walk from one definition, over an index the caller builds once (exported for the volatile
// pass, which checks one name at a time: PR #30 review round 3, should fix 4).
export function expandDefinition(
  start: NameDefinition,
  index: DefinitionIndex,
  isSupported: (functionName: string) => boolean,
): NameExpansion {
  const unsupported = new Set<string>();
  const volatile = new Set<string>();
  const unusable = new Map<string, string>(); // lower-cased name to the spelling kept
  let circular = false;
  let indexOrOffset = false;
  const onPath = new Set<string>();
  const finished = new Set<string>();

  // Names that differ only in letter case count once. The spelling kept is the one that sorts
  // first by UTF-16 code units, so it does not depend on the order the walk meets them.
  const addUnusable = (name: string): void => {
    const lower = name.toLowerCase();
    const kept = unusable.get(lower);
    if (kept === undefined || compareCodeUnits(name, kept) < 0) unusable.set(lower, name);
  };

  // Entering a definition collects its own facts once and lists the names it uses.
  const enter = (def: NameDefinition): Frame => {
    onPath.add(definitionKey(def));
    const tokens = tokenizeFormula(def.text);
    for (const call of findFunctionCalls(tokens)) {
      const fn = normalizeFunctionName(call.name);
      if (!isSupported(fn)) unsupported.add(fn);
      if (VOLATILE_FUNCTIONS.has(fn)) volatile.add(fn);
    }
    if (hasIndexOrOffsetCall(tokens)) indexOrOffset = true;
    return { def, uses: namesUsedBy(def.text), next: 0 };
  };

  // An explicit stack of frames, so a long chain of definitions cannot overflow the call stack.
  const ownUnusable = !start.usable;
  if (!ownUnusable) {
    const stack: Frame[] = [enter(start)];
    while (stack.length > 0) {
      const frame = stack[stack.length - 1] as Frame;
      if (frame.next >= frame.uses.length) {
        onPath.delete(definitionKey(frame.def));
        finished.add(definitionKey(frame.def));
        stack.pop();
        continue;
      }
      const use = frame.uses[frame.next] as NameUse;
      frame.next += 1;
      const m = resolveInDefinition(use, index);
      if (m === undefined) continue;
      if (!m.usable) addUnusable(m.name);
      else if (onPath.has(definitionKey(m))) circular = true;
      else if (finished.has(definitionKey(m))) continue;
      else stack.push(enter(m));
    }
  }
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
  const uses = namesUsedBy(formula);
  if (uses.length === 0) return [];
  const index = indexDefinitions(defs);
  const starts = new Map<string, NameDefinition>();
  for (const use of uses) {
    const def = resolveIn(use, formulaSheet, index);
    if (def !== undefined) starts.set(definitionKey(def), def);
  }
  return [...starts.values()]
    .map((def) => expandDefinition(def, index, isSupported))
    .sort((a, b) => byNameIgnoringCase(a.name, b.name));
}
