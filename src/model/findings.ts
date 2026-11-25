import { listNames, volatileMessage } from '../engine/formula/listNames';

export interface CellRef {
  sheet: string;
  address: string;
}

// One mark states exactly one reason (9.2). A cell can carry several marks.
export type CannotTestReason =
  | { type: 'unparsable' }
  | { type: 'arrayFormula' }
  | { type: 'unsupportedFunction'; functions: string[] }
  | { type: 'unsupportedViaName'; name: string; functions: string[] }
  | { type: 'externalFile'; file: string | null }
  | { type: 'unusableName'; name: string }
  | { type: 'circularName'; name: string }
  | { type: 'unusableViaName'; name: string; unusable: string[] }
  | { type: 'volatile'; functions: string[] }
  | { type: 'volatileViaName'; name: string; functions: string[] }
  | { type: 'matchEmptyText' }
  | { type: 'oneCellLookup' }
  | { type: 'upstream'; upstream: CellRef };

// The order of 9.2, as a rank for each reason.
export const CANNOT_TEST_RANK: Record<CannotTestReason['type'], number> = {
  unparsable: 1,
  arrayFormula: 2,
  unsupportedFunction: 3,
  unsupportedViaName: 4,
  externalFile: 5,
  unusableName: 6,
  circularName: 7,
  unusableViaName: 8,
  volatile: 9,
  volatileViaName: 10,
  matchEmptyText: 11,
  oneCellLookup: 12,
  upstream: 13,
};

const UNKNOWN_FILE_TEXT = 'another file';

// The name or file a mark names, lower-cased, or null for a reason that names neither.
function sortKey(reason: CannotTestReason): string | null {
  switch (reason.type) {
    case 'unsupportedViaName':
    case 'unusableName':
    case 'circularName':
    case 'unusableViaName':
    case 'volatileViaName':
      return reason.name.toLowerCase();
    case 'externalFile':
      return (reason.file ?? UNKNOWN_FILE_TEXT).toLowerCase();
    default:
      return null;
  }
}

// Rank first (9.2). Within a rank, A to Z by the defined name or file named, without regard to
// letter case, compared by lower-cased code units so the order does not depend on the locale.
export function compareReasons(a: CannotTestReason, b: CannotTestReason): number {
  const byRank = CANNOT_TEST_RANK[a.type] - CANNOT_TEST_RANK[b.type];
  if (byRank !== 0) return byRank;
  const keyA = sortKey(a);
  const keyB = sortKey(b);
  if (keyA === null || keyB === null) return 0;
  if (keyA < keyB) return -1;
  if (keyA > keyB) return 1;
  return 0;
}

export type ErrorCode =
  | '#NULL!'
  | '#DIV/0!'
  | '#VALUE!'
  | '#REF!'
  | '#NAME?'
  | '#NUM!'
  | '#N/A'
  | '#SPILL!'
  | '#ERROR!'
  | '#CYCLE!';

export type Finding =
  | { kind: 'cannotTest'; cell: CellRef; formula: string; reason: CannotTestReason; message: string }
  | { kind: 'lookupWarning'; cell: CellRef; formula: string; functions: string[]; message: string }
  | { kind: 'errorValue'; cell: CellRef; formula: string; code: ErrorCode; message: string }
  | { kind: 'circularReference'; cells: { cell: CellRef; formula: string }[]; message: string }
  | { kind: 'nameConflict'; name: 'TRUE' | 'FALSE'; scope: string | null; message: string }
  | {
      kind: 'outOfScope';
      feature: 'macros' | 'pivotTable' | 'externalLink';
      sheet?: string;
      message: string;
    };

// Message of one Cannot_Test_Mark, from the table in design Decision 5.
export function cannotTestMessage(reason: CannotTestReason): string {
  switch (reason.type) {
    case 'unparsable':
      return 'This cell has a formula that Coldspot cannot read, so it cannot be tested.';
    case 'arrayFormula':
      return 'This cell is part of an array formula, which Coldspot does not test, so it cannot be tested.';
    case 'unsupportedFunction':
      return `This cell uses ${listNames(reason.functions)}, which Coldspot cannot calculate, so it cannot be tested.`;
    case 'unsupportedViaName':
      return `This cell uses the name ${reason.name}, whose definition uses ${listNames(reason.functions)}, which Coldspot cannot calculate, so it cannot be tested.`;
    case 'externalFile': {
      const target = reason.file === null ? UNKNOWN_FILE_TEXT : `the file "${reason.file}"`;
      return `This cell refers to ${target}, which Coldspot does not open, so it cannot be tested.`;
    }
    case 'unusableName':
      return `This cell uses the name ${reason.name}, which Coldspot cannot load, so it cannot be tested.`;
    case 'circularName':
      return `This cell uses the name ${reason.name}, whose chain of names is circular, so it cannot be tested.`;
    case 'unusableViaName':
      return `This cell uses the name ${reason.name}, whose definition uses the name ${listNames(reason.unusable)}, which Coldspot cannot load, so it cannot be tested.`;
    case 'volatile':
      return volatileMessage(reason.functions, null);
    case 'volatileViaName':
      return volatileMessage(reason.functions, reason.name);
    case 'matchEmptyText':
      return "Coldspot's formula engine can't calculate this lookup's empty-text match type, so this cell is not tested.";
    case 'oneCellLookup':
      return "Coldspot's formula engine can't calculate this lookup, so this cell is not tested.";
    case 'upstream':
      return `This cell depends on ${reason.upstream.sheet}!${reason.upstream.address}, which cannot be tested, so it cannot be tested either.`;
  }
}

export function cannotTestFinding(
  cell: CellRef,
  formula: string,
  reason: CannotTestReason,
): Finding {
  return { kind: 'cannotTest', cell, formula, reason, message: cannotTestMessage(reason) };
}

// Lookup warning (11.5). Functions are sorted A to Z and named once each.
export function lookupWarningMessage(functions: readonly string[]): string {
  const names = [...new Set(functions)].sort();
  if (names.length <= 1) {
    return `The result of this ${listNames(names)} lookup depends on the order of the data, so a person should check it.`;
  }
  return `The results of these ${listNames(names)} lookups depend on the order of the data, so a person should check them.`;
}

export function lookupWarningFinding(
  cell: CellRef,
  formula: string,
  functions: readonly string[],
): Finding {
  const names = [...new Set(functions)].sort();
  return {
    kind: 'lookupWarning',
    cell,
    formula,
    functions: names,
    message: lookupWarningMessage(names),
  };
}

// Error value (10.7). One template and an explanation per code, from design Decision 5. A
// `Record<ErrorCode, string>` makes a new code without text fail the typecheck.
const ERROR_EXPLANATIONS: Record<ErrorCode, string> = {
  '#NULL!':
    'this cell or a cell it depends on has a null error, such as asking for the cells that two ranges have in common when they have none',
  '#DIV/0!': 'this cell or a cell it depends on has a division by zero error',
  '#VALUE!':
    'this cell or a cell it depends on has a value error, such as text where a number is needed',
  '#REF!':
    'this cell or a cell it depends on has a reference error, such as a reference to a cell that does not exist',
  '#NAME?':
    'this cell or a cell it depends on has a name error, such as a name that is not defined',
  '#NUM!':
    'this cell or a cell it depends on has a number error, such as a number that a calculation cannot accept or a calculation that does not reach a result',
  '#N/A':
    'a value is not available in this cell or in a cell it depends on, for example because a search found nothing',
  '#SPILL!':
    'this cell or a cell it depends on has a spill error, such as a result that does not fit in the cells around it',
  '#ERROR!': 'this cell or a cell it depends on could not be calculated',
  '#CYCLE!':
    'this cell or a cell it depends on has a cycle error, such as a formula that uses its own result, directly or through other cells',
};

export function errorValueMessage(code: ErrorCode): string {
  return `This cell shows ${code}, which means ${ERROR_EXPLANATIONS[code]}.`;
}

export function errorValueFinding(cell: CellRef, formula: string, code: ErrorCode): Finding {
  return { kind: 'errorValue', cell, formula, code, message: errorValueMessage(code) };
}

// Circular reference (10.8). The caller passes the cells already in tab order, then row, then
// column. Each cell is written as `Sheet!Address` with the sheet name as the workbook has it.
export function circularReferenceMessage(cells: readonly CellRef[]): string {
  const named = cells.map((c) => `${c.sheet}!${c.address}`);
  if (named.length === 1) {
    return `${named[0] ?? ''} refers to itself. Change its formula so that it no longer uses its own result.`;
  }
  return `These cells refer to each other in a circle: ${listNames(named)}. Change their formulas until none of these cells uses its own result, directly or through the others.`;
}

export function circularReferenceFinding(cells: { cell: CellRef; formula: string }[]): Finding {
  return {
    kind: 'circularReference',
    cells,
    message: circularReferenceMessage(cells.map((c) => c.cell)),
  };
}

// Out-of-scope texts (design, "Findings"; 12.1 to 12.3).
export const MACROS_MESSAGE = 'This file has macros. Coldspot does not run macros.';
export const EXTERNAL_LINK_MESSAGE =
  'This file links to other files. Coldspot does not follow links to other files.';

// `sheet` is absent when the pivot table's sheet cannot be resolved (task 13.3). The notice then
// says "A sheet in this file" with no quotes, and the finding carries no `sheet` field.
export function pivotTableMessage(sheet?: string): string {
  if (sheet === undefined) {
    return 'A sheet in this file has a pivot table. Coldspot does not test pivot tables.';
  }
  return `Sheet "${sheet}" has a pivot table. Coldspot does not test pivot tables.`;
}

export function macrosFinding(): Finding {
  return { kind: 'outOfScope', feature: 'macros', message: MACROS_MESSAGE };
}

export function pivotTableFinding(sheet?: string): Finding {
  const message = pivotTableMessage(sheet);
  if (sheet === undefined) return { kind: 'outOfScope', feature: 'pivotTable', message };
  return { kind: 'outOfScope', feature: 'pivotTable', sheet, message };
}

export function externalLinkFinding(): Finding {
  return { kind: 'outOfScope', feature: 'externalLink', message: EXTERNAL_LINK_MESSAGE };
}

// Name conflict (6.3). The spec gives no template text, only what the finding must state: the
// workbook defines the name and Coldspot uses its own boolean meaning instead.
export function nameConflictMessage(name: 'TRUE' | 'FALSE', scope: string | null): string {
  const where = scope === null ? '' : ` on sheet "${scope}"`;
  return `This file defines the name ${name}${where}. Coldspot uses its own boolean meaning of ${name} instead.`;
}

export function nameConflictFinding(name: 'TRUE' | 'FALSE', scope: string | null): Finding {
  return { kind: 'nameConflict', name, scope, message: nameConflictMessage(name, scope) };
}
