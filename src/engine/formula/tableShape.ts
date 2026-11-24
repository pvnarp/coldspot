import { parseCellAddress } from '../../model/address';
import { hasIndexOrOffsetCall, type FormulaCall } from './calls';
import { expandNames, resolveName, type NameDefinition, type NameUse } from './names';
import { tokenizeFormula, type FormulaToken } from './tokenize';

// Table shape (design, "Table shape (pure, 9.12)"). Reads the text of the table argument of a
// VLOOKUP or HLOOKUP and the stored text of the definitions it names. It never asks the engine.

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

function isBang(t: FormulaToken | undefined): boolean {
  return t !== undefined && t.kind === 'operator' && t.text === '!';
}

function isColon(t: FormulaToken | undefined): boolean {
  return t !== undefined && t.kind === 'operator' && t.text === ':';
}

// Drops one sheet qualifier (`Sheet2!` or `'My Sheet'!`) at the front.
function withoutQualifier(tokens: readonly FormulaToken[]): readonly FormulaToken[] {
  const first = tokens[0];
  if (
    first !== undefined &&
    (first.kind === 'name' || first.kind === 'sheetName') &&
    isBang(tokens[1])
  ) {
    return tokens.slice(2);
  }
  return tokens;
}

function canonicalOf(token: FormulaToken | undefined): string | null {
  if (token === undefined || token.kind !== 'name') return null;
  const parsed = parseCellAddress(token.text.replace(/\$/g, ''));
  return parsed.ok ? parsed.canonical : null;
}

// Design step 3: one cell address, or two corners with the same canonical address. Text with
// whitespace inside is not read as a reference.
function isOneCellReference(trimmed: readonly FormulaToken[]): boolean {
  const body = withoutQualifier(trimmed);
  if (body.length === 1) return canonicalOf(body[0]) !== null;
  if (body.length === 3 && isColon(body[1])) {
    const a = canonicalOf(body[0]);
    const b = canonicalOf(body[2]);
    return a !== null && a === b;
  }
  return false;
}

// The one name the tokens consist of, with an optional sheet qualifier, or null.
function singleNameUse(trimmed: readonly FormulaToken[]): NameUse | null {
  const first = trimmed[0];
  if (trimmed.length === 1 && first !== undefined && first.kind === 'name') return { name: first.text };
  const last = trimmed[2];
  if (
    trimmed.length === 3 &&
    first !== undefined &&
    (first.kind === 'name' || first.kind === 'sheetName') &&
    isBang(trimmed[1]) &&
    last !== undefined &&
    last.kind === 'name'
  ) {
    const sheet =
      first.kind === 'name'
        ? first.text
        : first.text.slice(1, first.text.length >= 2 && first.text.endsWith("'") ? -1 : undefined).replace(/''/g, "'");
    return { name: last.text, sheet };
  }
  return null;
}

function pathKey(def: NameDefinition): string {
  return `${def.scope === null ? '' : `s:${def.scope.toLowerCase()}`}\u0000${def.name.toLowerCase()}`;
}

// Design step 5: follows a single name through single-name definitions to one cell reference.
function chainEndsInOneCell(
  start: NameUse,
  formulaSheet: string,
  defs: readonly NameDefinition[],
): boolean {
  const onPath = new Set<string>();
  let use = start;
  let from: string | null = formulaSheet;
  for (;;) {
    const def = resolveName(use, from, defs);
    if (def === undefined || !def.usable) return false;
    const key = pathKey(def);
    if (onPath.has(key)) return false; // a Circular_Chain: 9.15 covers it
    onPath.add(key);
    const tokens = trimWhitespace(tokenizeFormula(def.text));
    if (isOneCellReference(tokens)) return true;
    const next = singleNameUse(tokens);
    if (next === null) return false;
    use = next;
    from = def.scope;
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
  if (isOneCellReference(tokens)) return 'oneCell';
  // Step 5: a name or chain of names that ends in one cell.
  const use = singleNameUse(tokens);
  if (use !== null && chainEndsInOneCell(use, formulaSheet, defs)) return 'oneCell';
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
