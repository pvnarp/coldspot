import { compareReasons, type CannotTestReason } from '../../model/findings';
import type { ExternalLinkModel } from '../../model/workbook';
import { hasEmptyTextMatchType, type LookupArg } from '../lookup/classify';
import { findFunctionCalls } from './calls';
import { findExternalLinkIndexes } from './externalRefs';
import { expandNames, type NameDefinition } from './names';
import { toEngineFormula } from './normalize';
import { isOneCellLookup } from './tableShape';
import { tokenizeFormula } from './tokenize';

// Own cannot-test reasons of one formula cell (design, Decision 5; requirements 9.1 to 9.15,
// 11.18, 12.4). Pure: every fact about the engine comes in through the context. The `upstream`
// reason is not produced here, propagation adds it later (9.3).

// Names the engine may register but Coldspot never treats as supported (9.1).
export const ALWAYS_UNSUPPORTED: readonly string[] = ['LOOKUP'];

// The functions of 9.9. OFFSET is not one of them.
export const VOLATILE_FUNCTIONS: ReadonlySet<string> = new Set(['RAND', 'RANDBETWEEN', 'NOW', 'TODAY']);

// Index of the third slot of MATCH, the match type (11.18).
const MATCH_TYPE_SLOT = 2;

export interface OwnReasonsFormula {
  /** Formula text without the leading `=`. Empty for a cell inside an array range. */
  text: string;
  /** True for an array formula anchor and for every cell in its range (9.8). */
  isArray: boolean;
  /** False when the engine could not parse the formula (9.7). The text is still scanned. */
  isParsable: boolean;
}

export interface OwnReasonsContext {
  /** Name of the sheet that holds the cell, for the scope of defined names. */
  sheet: string;
  /** True when the engine registers the function. `name` is upper case, prefixes removed. */
  isSupported: (functionName: string) => boolean;
  names: readonly NameDefinition[];
  links: readonly ExternalLinkModel[];
  /**
   * Value of an argument expression at load, for the MATCH match type (11.18). It receives the
   * expression text as the engine reads it, with no leading `=`.
   */
  evaluateArg: (expression: string) => LookupArg;
}

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(compareCodeUnits);
}

function matchHasEmptyTextType(
  call: { name: string; args: ReadonlyArray<{ kind: 'empty' } | { kind: 'expression'; text: string }> },
  context: OwnReasonsContext,
): boolean {
  if (call.name !== 'MATCH') return false;
  const slot = call.args[MATCH_TYPE_SLOT];
  const args: LookupArg[] = ['omitted', 'omitted'];
  if (slot === undefined) args.push('omitted');
  else if (slot.kind === 'empty') args.push({ type: 'empty' });
  else args.push(context.evaluateArg(toEngineFormula(slot.text)));
  return hasEmptyTextMatchType(call.name, args);
}

export function collectOwnReasons(
  formula: OwnReasonsFormula,
  context: OwnReasonsContext,
): CannotTestReason[] {
  const reasons: CannotTestReason[] = [];
  if (!formula.isParsable) reasons.push({ type: 'unparsable' });
  if (formula.isArray) reasons.push({ type: 'arrayFormula' });

  const supported = (name: string): boolean =>
    !ALWAYS_UNSUPPORTED.includes(name) && context.isSupported(name);

  const calls = findFunctionCalls(tokenizeFormula(formula.text));

  const unsupported = sortedUnique(calls.map((c) => c.name).filter((n) => !supported(n)));
  if (unsupported.length > 0) reasons.push({ type: 'unsupportedFunction', functions: unsupported });

  const volatile = sortedUnique(calls.map((c) => c.name).filter((n) => VOLATILE_FUNCTIONS.has(n)));
  if (volatile.length > 0) reasons.push({ type: 'volatile', functions: volatile });

  for (const expansion of expandNames(formula.text, context.sheet, context.names, supported)) {
    if (expansion.ownUnusable) reasons.push({ type: 'unusableName', name: expansion.name });
    if (expansion.circular) reasons.push({ type: 'circularName', name: expansion.name });
    if (expansion.unusable.length > 0) {
      reasons.push({ type: 'unusableViaName', name: expansion.name, unusable: expansion.unusable });
    }
    if (expansion.unsupported.length > 0) {
      reasons.push({
        type: 'unsupportedViaName',
        name: expansion.name,
        functions: expansion.unsupported,
      });
    }
    if (expansion.volatile.length > 0) {
      reasons.push({ type: 'volatileViaName', name: expansion.name, functions: expansion.volatile });
    }
  }

  // One mark per distinct link index, which is the model's identity for a linked file. Two links
  // with the same base name give two marks, and each unresolved index gives its own "another
  // file" mark. The message text names only the base name, so equal names read alike.
  for (const index of findExternalLinkIndexes(formula.text)) {
    const link = context.links.find((l) => l.index === index);
    reasons.push({ type: 'externalFile', file: link === undefined ? null : link.file });
  }

  if (calls.some((call) => matchHasEmptyTextType(call, context))) {
    reasons.push({ type: 'matchEmptyText' });
  }
  if (calls.some((call) => isOneCellLookup(call, context.sheet, context.names))) {
    reasons.push({ type: 'oneCellLookup' });
  }

  return reasons.sort(compareReasons);
}
