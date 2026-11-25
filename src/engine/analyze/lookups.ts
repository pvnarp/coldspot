import { formatCellAddress, parseCellAddress } from '../../model/address';
import { lookupWarningFinding } from '../../model/findings';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { isNetworkDisabledError } from '../../worker/lockdown';
import { EngineFaultError } from '../cellResult';
import { findFunctionCalls } from '../formula/calls';
import type { ArgSlot, FormulaCall } from '../formula/calls';
import { toEngineFormula } from '../formula/normalize';
import { tokenizeFormula } from '../formula/tokenize';
import type { EngineResult, EngineValue } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import { classifyLookup } from '../lookup/classify';
import type { ArgValue, LookupArg } from '../lookup/classify';
import { isSortedAscending, isSortedDescending } from '../lookup/order';
import type { SortValue } from '../lookup/order';
import { selectLookupVector } from '../lookup/vector';
import { createArgEvaluator, substituteOrigin } from './evaluateArg';
import type { ArgEvaluator } from './evaluateArg';

// Lookup warning analysis (design, "Lookup analysis"; requirements 11.1, 11.4 to 11.7, 11.9,
// 11.16, 11.18). The verdict is made once, at load, from the values the range has with no
// Input_Assignment applied. It reads values only and changes nothing in the engine.

const LOOKUP_FUNCTIONS: ReadonlySet<string> = new Set([
  'VLOOKUP',
  'HLOOKUP',
  'MATCH',
  'XLOOKUP',
  'LOOKUP',
]);

// Slot of the argument that holds the searched data, for every lookup function (the table, the
// lookup vector or array, the lookup array).
const RANGE_SLOT = 1;

// The slots that `classifyLookup` reads, per function. Other slots are not evaluated.
const MODE_SLOTS: Record<string, readonly number[]> = {
  VLOOKUP: [3],
  HLOOKUP: [3],
  MATCH: [2],
  XLOOKUP: [4, 5],
  LOOKUP: [],
};

export interface LookupAnalysis {
  /** One `lookupWarning` Finding per cell that has a warned call: sheet, then row-major order. */
  findings: Finding[];
}

function toSortValue(value: EngineValue | undefined): SortValue {
  if (value === undefined || value === null) return { t: 'empty' };
  if (typeof value === 'number') return { t: 'number', v: value };
  if (typeof value === 'string') return { t: 'text', v: value };
  if (typeof value === 'boolean') return { t: 'boolean', v: value };
  return { t: 'error' };
}

function toMatrix(result: EngineResult): SortValue[][] {
  if (typeof result === 'object' && result !== null && 'matrix' in result) {
    return result.matrix.map((row) => row.map(toSortValue));
  }
  return [[toSortValue(result)]];
}

function rethrowFault(error: unknown): void {
  if (error instanceof EngineFaultError || isNetworkDisabledError(error)) throw error;
}

export function analyzeLookups(
  loaded: LoadedWorkbook,
  model: WorkbookModel,
  evaluate: ArgEvaluator = createArgEvaluator(loaded),
): LookupAnalysis {
  // Evaluated range, keyed by sheet and substituted text. It identifies the matrix only.
  const matrices = new Map<string, SortValue[][]>();
  // Sort verdict, keyed by the matrix key, the function, the vector form and the required order.
  const verdicts = new Map<string, boolean>();

  const readMatrix = (sheet: string, text: string, row: number, column: number): {
    key: string;
    matrix: SortValue[][];
  } | null => {
    const substituted = substituteOrigin(toEngineFormula(text), row, column);
    const key = `${sheet}\u0000${substituted}`;
    const cached = matrices.get(key);
    if (cached !== undefined) return { key, matrix: cached };
    const sheetId = loaded.engine.sheetId(sheet);
    if (sheetId === undefined) return null;
    const matrix = toMatrix(loaded.engine.calculateFormula('=' + substituted, sheetId));
    matrices.set(key, matrix);
    return { key, matrix };
  };

  const slotArg = (
    slot: ArgSlot | undefined,
    sheet: string,
    row: number,
    column: number,
  ): ArgValue | 'omitted' => {
    if (slot === undefined) return 'omitted';
    if (slot.kind === 'empty') return { type: 'empty' };
    return evaluate(toEngineFormula(slot.text), { sheet, row, column });
  };

  // True when the call needs a warning.
  const warns = (call: FormulaCall, sheet: string, row: number, column: number): boolean => {
    const rangeSlot = call.args[RANGE_SLOT];
    if (rangeSlot === undefined || rangeSlot.kind === 'empty') return false;
    const modes = MODE_SLOTS[call.name] ?? [];
    // Slots the classifier does not read are present but carry no value, so only presence counts
    // (the 3-argument LOOKUP is told apart by a present third slot).
    const args: LookupArg[] = call.args.map((slot, index) =>
      modes.includes(index) ? slotArg(slot, sheet, row, column) : { type: 'empty' },
    );
    const { approximate, requiredOrder } = classifyLookup(call.name, args);
    if (!approximate || requiredOrder === 'none') return false;
    const read = readMatrix(sheet, rangeSlot.text, row, column);
    if (read === null) return false;
    const form = call.name === 'LOOKUP' && args.length > 2 ? 'vector' : 'array';
    const verdictKey = `${read.key}\u0000${call.name}\u0000${form}\u0000${requiredOrder}`;
    let sorted = verdicts.get(verdictKey);
    if (sorted === undefined) {
      const vector = selectLookupVector(call.name, args, read.matrix);
      sorted = requiredOrder === 'ascending' ? isSortedAscending(vector) : isSortedDescending(vector);
      verdicts.set(verdictKey, sorted);
    }
    return !sorted;
  };

  const findings: Finding[] = [];
  for (const sheet of model.sheets) {
    const formulas = sheet.cells.flatMap((cell) => {
      if (cell.kind !== 'formula') return [];
      const at = parseCellAddress(cell.address);
      return at.ok ? [{ at, formula: cell.formula }] : [];
    });
    formulas.sort((a, b) => a.at.row - b.at.row || a.at.column - b.at.column);
    for (const { at, formula } of formulas) {
      const warned: string[] = [];
      for (const call of findFunctionCalls(tokenizeFormula(formula))) {
        if (!LOOKUP_FUNCTIONS.has(call.name)) continue;
        try {
          if (warns(call, sheet.name, at.row, at.column)) warned.push(call.name);
        } catch (error) {
          // An ordinary throw gives no warning for this call and the load goes on.
          rethrowFault(error);
        }
      }
      if (warned.length > 0) {
        findings.push(
          lookupWarningFinding(
            { sheet: sheet.name, address: formatCellAddress(at.column, at.row) },
            formula,
            warned,
          ),
        );
      }
    }
  }
  return { findings };
}
