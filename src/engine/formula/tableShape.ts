import { formulaCellCanonical } from './formulaCell';
import { hasIndexOrOffsetCall, type FormulaCall } from './calls';
import {
  expandNames,
  indexDefinitions,
  resolveIn,
  type DefinitionIndex,
  type NameDefinition,
  type NameUse,
} from './names';
import { isPlainSheet, readQualifier } from './qualifier';
import { tokenizeFormula, type FormulaToken } from './tokenize';

// Table shape (design, "Table shape (pure, 9.12)"). Reads the text of the table argument of a
// VLOOKUP or HLOOKUP and the stored text of the definitions it names. It never asks the engine.
// Sheet qualifiers, link prefixes and 3D pairs are read by the shared reader in `qualifier.ts`.

// 'oneCell': a reference or range of one cell, or a name (or chain of names) that ends in one cell reference.
// 'containsIndexOrOffset': the argument contains a call to INDEX or OFFSET at any depth, or uses a loaded,
//                          non-circular defined name whose walk visits a definition that contains such a call.
// 'other': anything else, including ranges of several cells and whole rows or columns.
export type TableShape = 'oneCell' | 'containsIndexOrOffset' | 'other';

function trimWhitespace(tokens: readonly FormulaToken[]): FormulaToken[] {
  let from = 0;
  let to = tokens.length;
  while (from < to && (tokens[from] as FormulaToken).kind === 'whitespace') from += 1;
  while (to > from && (tokens[to - 1] as FormulaToken).kind === 'whitespace') to -= 1;
  return tokens.slice(from, to);
}

function isColon(t: FormulaToken | undefined): boolean {
  return t !== undefined && t.kind === 'operator' && t.text === ':';
}

function skipWhitespace(tokens: readonly FormulaToken[], from: number): number {
  let i = from;
  while (tokens[i]?.kind === 'whitespace') i += 1;
  return i;
}

// Canonical address of a cell token, read as formula text writes a cell (`references.ts`): `$` may
// stand once before the column and once before the row, so `A$$1` and `A1$` are not cells, and the
// row may have leading zeros, so `H01` is `H1` (PR #32 review round 1, blocking 1).
function canonicalOf(token: FormulaToken | undefined): string | null {
  if (token === undefined || token.kind !== 'name') return null;
  return formulaCellCanonical(token.text);
}

interface Corner {
  sheet: string | undefined; // the sheet written before the cell, if any
  canonical: string;
  next: number; // index after the cell token
}

// One corner at `pos`: a cell with at most one sheet of this workbook before it. A link prefix
// (`[1]Sheet!A1`, `'[1]Sheet'!A1`, `[1]!A1`) and a 3D pair (`Jan:Dec!A1`, `'Jan:Dec'!A1`) are
// never a one-cell reference (design step 6 puts external references under `other`).
function readCorner(tokens: readonly FormulaToken[], pos: number): Corner | null {
  const q = readQualifier(tokens, pos);
  if (q !== null && !isPlainSheet(q)) return null;
  const at = q === null ? pos : q.itemStart;
  const canonical = canonicalOf(tokens[at]);
  if (canonical === null) return null;
  return { sheet: q === null ? undefined : (q.sheets[0] as string), canonical, next: at + 1 };
}

// Design step 3: one cell address, or two corners with the same canonical address on the same
// sheet. A corner with no qualifier is on the formula sheet, except a second corner after a
// qualified first one, which is on the first corner's sheet (`Sheet2!A1:A1`). Spaces around the
// range operator are allowed, as the stored formula grammar allows them; a space between two
// references is not the range operator.
function isOneCellReference(trimmed: readonly FormulaToken[], formulaSheet: string): boolean {
  const a = readCorner(trimmed, 0);
  if (a === null) return false;
  if (a.next === trimmed.length) return true;
  const p = skipWhitespace(trimmed, a.next);
  if (!isColon(trimmed[p])) return false;
  const b = readCorner(trimmed, skipWhitespace(trimmed, p + 1));
  if (b === null || b.next !== trimmed.length || a.canonical !== b.canonical) return false;
  const sheetA = (a.sheet ?? formulaSheet).toLowerCase();
  const sheetB = (b.sheet ?? sheetA).toLowerCase();
  return sheetA === sheetB;
}

// The one name the tokens consist of, with an optional sheet qualifier, or null.
function singleNameUse(trimmed: readonly FormulaToken[]): NameUse | null {
  const q = readQualifier(trimmed, 0);
  if (q !== null && !isPlainSheet(q)) return null;
  const at = q === null ? 0 : q.itemStart;
  const nameToken = trimmed[at];
  if (nameToken === undefined || nameToken.kind !== 'name' || at + 1 !== trimmed.length) return null;
  return q === null ? { name: nameToken.text } : { name: nameToken.text, sheet: q.sheets[0] as string };
}

function pathKey(def: NameDefinition): string {
  return `${def.scope === null ? '' : `s:${def.scope.toLowerCase()}`}\u0000${def.name.toLowerCase()}`;
}

// Design step 5: follows a single name through single-name definitions to one cell reference.
// The definition index is built once by the caller and shared by every hop.
function chainEndsInOneCell(start: NameUse, formulaSheet: string, index: DefinitionIndex): boolean {
  const onPath = new Set<string>();
  let use = start;
  let from: string | null = formulaSheet;
  for (;;) {
    const def = resolveIn(use, from, index);
    if (def === undefined || !def.usable) return false;
    const key = pathKey(def);
    if (onPath.has(key)) return false; // a Circular_Chain: 9.15 covers it
    onPath.add(key);
    const tokens = trimWhitespace(tokenizeFormula(def.text));
    if (isOneCellReference(tokens, formulaSheet)) return true;
    const next = singleNameUse(tokens);
    if (next === null) return false;
    use = next;
    from = null; // a name inside a definition resolves at workbook scope (PR #28 review round 2, blocking 1)
  }
}

export function tableShape(
  slotText: string,
  formulaSheet: string,
  defs: readonly NameDefinition[],
): TableShape {
  const tokens = trimWhitespace(tokenizeFormula(slotText));
  // Step 2: an INDEX or OFFSET call anywhere in the argument.
  if (hasIndexOrOffsetCall(tokens)) return 'containsIndexOrOffset';
  // Step 4: a used name whose walk visits a definition with such a call. A circular walk is ignored.
  for (const expansion of expandNames(slotText, formulaSheet, defs, () => true)) {
    if (expansion.indexOrOffset && !expansion.circular) return 'containsIndexOrOffset';
  }
  // Step 3: a reference or range of one cell.
  if (isOneCellReference(tokens, formulaSheet)) return 'oneCell';
  // Step 5: a name or chain of names that ends in one cell.
  const use = singleNameUse(tokens);
  if (use !== null && chainEndsInOneCell(use, formulaSheet, indexDefinitions(defs))) return 'oneCell';
  return 'other';
}

// True when a call gets the `oneCellLookup` reason (9.12): a VLOOKUP or HLOOKUP whose second
// argument slot is an expression and has a marked shape. Other arguments play no part.
export function isOneCellLookup(
  call: FormulaCall,
  formulaSheet: string,
  defs: readonly NameDefinition[],
): boolean {
  if (call.name !== 'VLOOKUP' && call.name !== 'HLOOKUP') return false;
  const table = call.args[1];
  if (table === undefined || table.kind !== 'expression') return false;
  return tableShape(table.text, formulaSheet, defs) !== 'other';
}
