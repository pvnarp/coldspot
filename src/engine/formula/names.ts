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

// A column such as `A` or `$XFD`, which only means a column when both ends of a range are columns
// (`A:C`). The address parser decides whether letters and dollar signs form a valid column.
function isColumnLetters(text: string): boolean {
  const bare = text.startsWith('$') ? text.slice(1) : text;
  return /^[A-Za-z]{1,3}$/.test(bare) && isCellAddress(`${bare}1`);
}

// Index of the `:` next to token `index` on one side (skipping whitespace), or -1.
function colonIndexBeside(tokens: readonly FormulaToken[], index: number, step: 1 | -1): number {
  let j = index + step;
  while (tokens[j]?.kind === 'whitespace') j += step;
  const t = tokens[j];
  return t !== undefined && t.kind === 'operator' && t.text === ':' ? j : -1;
}

// True when the token at `index` is one end of a range whose other end is a column too, so
// both ends are column references (`A:C`) and neither is a name. The end may carry its own
// sheet qualifier (`A:Sheet2!C`), which is skipped to find the `:`.
function isColumnRangeEnd(tokens: readonly FormulaToken[], index: number): boolean {
  let start = index;
  const bang = tokens[index - 1];
  if (bang !== undefined && bang.kind === 'operator' && bang.text === '!') {
    let j = index - 2;
    while (j >= 0) {
      const part = tokens[j] as FormulaToken;
      const following = tokens[j + 1] as FormulaToken;
      const isPart = part.kind === 'name' || part.kind === 'number' || part.kind === 'sheetName' || part.kind === 'bracket';
      if (!isPart || part.end !== following.start) break;
      j -= 1;
    }
    start = j + 1;
  }
  const before = colonIndexBeside(tokens, start, -1);
  if (before !== -1) {
    let k = before - 1;
    while (tokens[k]?.kind === 'whitespace') k -= 1;
    const other = tokens[k];
    if (other !== undefined && other.kind === 'name' && isColumnLetters(other.text)) return true;
  }
  const after = colonIndexBeside(tokens, index, 1);
  if (after !== -1) {
    let k = after + 1;
    while (tokens[k]?.kind === 'whitespace') k += 1;
    const first = tokens[k];
    const bang = tokens[k + 1];
    // The right end may carry its own sheet qualifier (`A:Sheet2!C`).
    if (
      first !== undefined &&
      (first.kind === 'name' || first.kind === 'number' || first.kind === 'sheetName') &&
      bang !== undefined &&
      bang.kind === 'operator' &&
      bang.text === '!'
    ) {
      k += 2;
    }
    const other = tokens[k];
    if (other !== undefined && other.kind === 'name' && isColumnLetters(other.text)) return true;
  }
  return false;
}

const EXTERNAL_BRACKET = /^\[\d+\]$/;
const EXTERNAL_QUOTED = /^'\[\d+\]/;

function isQualifierPart(t: FormulaToken): boolean {
  return (
    t.kind === 'name' ||
    t.kind === 'number' ||
    t.kind === 'sheetName' ||
    t.kind === 'bracket' ||
    (t.kind === 'operator' && t.text === ':')
  );
}

// The tokens, touching each other, that make up the sheet qualifier written before the `!` at
// `bangIndex` (`Sheet1`, `'My Sheet'`, `2025Q1` as a number then a name, `[1]`, `[1]Sheet`,
// `Jan:Dec`).
function qualifierRun(tokens: readonly FormulaToken[], bangIndex: number): FormulaToken[] {
  let start = bangIndex;
  while (start > 0) {
    const prev = tokens[start - 1] as FormulaToken;
    const next = tokens[start] as FormulaToken;
    if (!isQualifierPart(prev) || prev.end !== next.start) break;
    start -= 1;
  }
  return tokens.slice(start, bangIndex);
}

function isExternalQualifier(run: readonly FormulaToken[]): boolean {
  return run.some(
    (t) => (t.kind === 'bracket' && EXTERNAL_BRACKET.test(t.text)) || (t.kind === 'sheetName' && EXTERNAL_QUOTED.test(t.text)),
  );
}

// The sheet a qualifier names: the part after the last `:` of a sheet range, joined across a
// number and a name (`2025` and `Q1`), or the unquoted text of a quoted name.
function sheetOfQualifier(run: readonly FormulaToken[]): string | undefined {
  let from = run.length;
  while (from > 0 && !((run[from - 1] as FormulaToken).kind === 'operator')) from -= 1;
  const part = run.slice(from);
  if (part.length === 0) return undefined;
  const only = part[0] as FormulaToken;
  if (part.length === 1 && only.kind === 'sheetName') return unquoteSheetName(only.text);
  if (part.every((t) => t.kind === 'name' || t.kind === 'number')) return part.map((t) => t.text).join('');
  return undefined;
}

// The first sheet of a sheet range qualifier, `Jan` in `Jan:Dec!A1`: a name, a `:` and a second
// sheet that touch each other, then `!`, and no `!` before it (so it is not a range end).
function startsSheetRange(tokens: readonly FormulaToken[], index: number): boolean {
  const before = tokens[index - 1];
  if (before !== undefined && before.kind === 'operator' && before.text === '!') return false;
  const colon = tokens[index + 1];
  const second = tokens[index + 2];
  const bang = tokens[index + 3];
  return (
    colon !== undefined &&
    colon.kind === 'operator' &&
    colon.text === ':' &&
    second !== undefined &&
    (second.kind === 'name' || second.kind === 'number' || second.kind === 'sheetName') &&
    bang !== undefined &&
    bang.kind === 'operator' &&
    bang.text === '!'
  );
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
    if (startsSheetRange(tokens, i)) continue;
    // A name cannot start with `$`: `$1` and `$A` are parts of row and column references.
    if (t.text.startsWith('$')) continue;
    if (isColumnLetters(t.text) && isColumnRangeEnd(tokens, i)) continue;
    const bang = tokens[i - 1];
    let sheet: string | undefined;
    if (bang !== undefined && bang.kind === 'operator' && bang.text === '!') {
      const run = qualifierRun(tokens, i - 1);
      // A name after a link (`[1]!Rate`) belongs to another file, not to this workbook.
      if (isExternalQualifier(run)) continue;
      sheet = sheetOfQualifier(run);
    }
    const key = `${sheet === undefined ? '' : sheet.toLowerCase()}\u0000${t.text.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    uses.push(sheet === undefined ? { name: t.text } : { name: t.text, sheet });
  }
  return uses;
}

type DefinitionIndex = ReadonlyMap<string, NameDefinition>;

function indexKey(scope: string | null, name: string): string {
  return `${scope === null ? '' : `s:${scope.toLowerCase()}`}\u0000${name.toLowerCase()}`;
}

// First definition wins for a repeated scope and name, as with a linear search.
function indexDefinitions(defs: readonly NameDefinition[]): DefinitionIndex {
  const index = new Map<string, NameDefinition>();
  for (const d of defs) {
    const key = indexKey(d.scope, d.name);
    if (!index.has(key)) index.set(key, d);
  }
  return index;
}

function resolveIn(use: NameUse, fromSheet: string | null, index: DefinitionIndex): NameDefinition | undefined {
  if (fromSheet !== null) {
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

function expandOne(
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
      const m = resolveIn(use, frame.def.scope, index);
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
    .map((def) => expandOne(def, index, isSupported))
    .sort((a, b) => byNameIgnoringCase(a.name, b.name));
}

