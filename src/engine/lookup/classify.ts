// Lookup classification (requirements 11.2 to 11.4, 11.6, 11.10 to 11.13, 11.18). Pure, no DOM or React.

export type ArgValue =
  | { type: 'number'; value: number }
  | { type: 'boolean'; value: boolean }
  | { type: 'text'; value: string }
  | { type: 'error' }
  | { type: 'empty' }; // empty cell, or present-but-empty slot

export type RequiredOrder = 'ascending' | 'descending' | 'none';
export interface LookupClass {
  approximate: boolean;
  requiredOrder: RequiredOrder;
}

export type LookupArg = ArgValue | 'omitted';

// Each call returns a fresh object, so a caller that changes a result cannot change another.
const exact = (): LookupClass => ({ approximate: false, requiredOrder: 'none' });
const ascending = (): LookupClass => ({ approximate: true, requiredOrder: 'ascending' });

function argAt(args: ReadonlyArray<LookupArg>, index: number): LookupArg {
  return args[index] ?? 'omitted';
}

// A value that counts as the number 0 for the mode checks: an empty argument or cell (11.11),
// the number 0 or the boolean FALSE.
function isExactSwitch(arg: ArgValue): boolean {
  if (arg.type === 'empty') return true;
  if (arg.type === 'boolean') return !arg.value;
  if (arg.type === 'number') return arg.value === 0;
  return false;
}

function classifyVlookup(args: ReadonlyArray<LookupArg>): LookupClass {
  const fourth = argAt(args, 3);
  if (fourth === 'omitted') return ascending();
  return isExactSwitch(fourth) ? exact() : ascending();
}

function classifyMatch(args: ReadonlyArray<LookupArg>): LookupClass {
  const third = argAt(args, 2);
  if (third === 'omitted') return ascending();
  if (isExactSwitch(third)) return exact();
  if (third.type === 'number' && third.value < 0) {
    return { approximate: true, requiredOrder: 'descending' };
  }
  // A number above 0, TRUE (counted as 1), a text value (including "") or an error value.
  return ascending();
}

function numberOf(arg: LookupArg): number | undefined {
  return arg !== 'omitted' && arg.type === 'number' ? arg.value : undefined;
}

// XLOOKUP(lookup_value, lookup_array, return_array, if_not_found, match_mode, search_mode).
// Booleans and text in the mode arguments match none of the listed values (design, Lookup
// classification), so they fall into "anything else".
function classifyXlookup(args: ReadonlyArray<LookupArg>): LookupClass {
  const matchMode = numberOf(argAt(args, 4));
  const searchMode = numberOf(argAt(args, 5));
  if (searchMode === 2) return ascending();
  if (searchMode === -2) return { approximate: true, requiredOrder: 'descending' };
  if (matchMode === 1 || matchMode === -1) return { approximate: true, requiredOrder: 'none' };
  return exact();
}

export function classifyLookup(name: string, args: ReadonlyArray<LookupArg>): LookupClass {
  switch (name.toUpperCase()) {
    case 'VLOOKUP':
    case 'HLOOKUP':
      return classifyVlookup(args);
    case 'MATCH':
      return classifyMatch(args);
    case 'LOOKUP':
      return ascending();
    case 'XLOOKUP':
      return classifyXlookup(args);
    default:
      return exact();
  }
}

// True only for a MATCH call whose third argument has a text value of length zero.
// Not true for an omitted argument, a present-but-empty slot, or a reference to an empty cell.
export function hasEmptyTextMatchType(name: string, args: ReadonlyArray<LookupArg>): boolean {
  if (name.toUpperCase() !== 'MATCH') return false;
  const third = argAt(args, 2);
  return third !== 'omitted' && third.type === 'text' && third.value === '';
}
