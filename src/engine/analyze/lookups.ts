import { formatCellAddress, parseCellAddress } from '../../model/address';
import { lookupWarningFinding } from '../../model/findings';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { findFunctionCalls } from '../formula/calls';
import type { ArgSlot, FormulaCall } from '../formula/calls';
import { toEngineFormula } from '../formula/normalize';
import { VOLATILE_FUNCTIONS } from '../formula/ownReasons';
import { tokenizeFormula } from '../formula/tokenize';
import type { EngineResult, EngineValue } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import { classifyLookup } from '../lookup/classify';
import type { ArgValue, LookupArg } from '../lookup/classify';
import { isSortedAscending, isSortedDescending } from '../lookup/order';
import type { SortValue } from '../lookup/order';
import { selectLookupVector } from '../lookup/vector';
import { declaredShape, isComputedRange } from './declaredShape';
import { createArgEvaluator, evaluationThrew, substituteOrigin } from './evaluateArg';
import type { ArgEvaluator } from './evaluateArg';
import { rethrowFault } from './faults';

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

// A count of the evaluated matrices that the analysis holds, for tests. A matrix is held only
// while a later call needs it (see `analyzeLookups`).
export interface LookupStats {
  retainedMatrices: number;
  peakRetainedMatrices: number;
}

// True when an argument holds a call to a function of 9.9 (the set the volatile mark uses).
function hasVolatileCall(slot: ArgSlot): boolean {
  if (slot.kind === 'empty') return false;
  return findFunctionCalls(tokenizeFormula(slot.text)).some((call) => VOLATILE_FUNCTIONS.has(call.name));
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

interface FormulaCalls {
  sheet: string;
  at: { row: number; column: number };
  formula: string;
  calls: FormulaCall[];
}

// The analysis reads the values of the range of each call once per distinct sheet and substituted
// text. The verdict cache is keyed by that text, the function, the vector form and the required
// order, so it stays small. A matrix is cached only while a later call has the same key: the
// calls are counted first, a matrix that one call alone uses is judged and dropped, and a shared
// matrix is dropped after its last call. Copying `=MATCH(2,$A$1:A1,1)` down 10,000 rows therefore
// holds one prefix at a time and not 50 million entries.
export function analyzeLookups(
  loaded: LoadedWorkbook,
  model: WorkbookModel,
  evaluate: ArgEvaluator = createArgEvaluator(loaded),
  stats?: LookupStats,
): LookupAnalysis {
  const matrices = new Map<string, SortValue[][]>();
  const remaining = new Map<string, number>();
  // Sort verdict, keyed by the matrix key, the function, the vector form and the required order.
  const verdicts = new Map<string, boolean>();

  const noteRetained = (): void => {
    if (stats === undefined) return;
    stats.retainedMatrices = matrices.size;
    stats.peakRetainedMatrices = Number.isNaN(stats.peakRetainedMatrices)
      ? matrices.size
      : Math.max(stats.peakRetainedMatrices, matrices.size);
  };
  if (stats !== undefined) {
    stats.retainedMatrices = 0;
    stats.peakRetainedMatrices = 0;
  }

  const matrixKey = (sheet: string, text: string, row: number, column: number): string =>
    `${sheet}\u0000${substituteOrigin(toEngineFormula(text), row, column)}`;

  const readMatrix = (key: string, sheet: string): SortValue[][] | null => {
    const cached = matrices.get(key);
    if (cached !== undefined) return cached;
    const sheetId = loaded.engine.sheetId(sheet);
    if (sheetId === undefined) return null;
    const substituted = key.slice(sheet.length + 1);
    // A computed range is wrapped in ARRAYFORMULA so that it yields the array the engine uses
    // when it computes the argument inside a function such as FILTER (PR #29 review round 1,
    // owner decision 2026-11-25, "Computed lookup ranges"). The key stays the substituted text.
    const text = isComputedRange(substituted) ? `ARRAYFORMULA(${substituted})` : substituted;
    const matrix = toMatrix(loaded.engine.calculateFormula('=' + text, sheetId));
    if ((remaining.get(key) ?? 0) > 1) {
      matrices.set(key, matrix);
      noteRetained();
    }
    return matrix;
  };

  const release = (key: string): void => {
    const left = (remaining.get(key) ?? 1) - 1;
    if (left > 0) {
      remaining.set(key, left);
      return;
    }
    remaining.delete(key);
    if (matrices.delete(key)) noteRetained();
  };

  const slotArg = (
    slot: ArgSlot | undefined,
    sheet: string,
    row: number,
    column: number,
  ): ArgValue | 'omitted' => {
    if (slot === undefined) return 'omitted';
    if (slot.kind === 'empty') return { type: 'empty' };
    const value = evaluate(toEngineFormula(slot.text), { sheet, row, column });
    // A thrown evaluation is not an error value that the engine returned (11.12): the call is
    // skipped, as for any other throw (task 16.3).
    if (evaluationThrew(value)) throw new Error('evaluation of an argument threw');
    return value;
  };

  // True when the call needs a warning.
  const warns = (
    call: FormulaCall,
    key: string,
    sheet: string,
    row: number,
    column: number,
  ): boolean => {
    const rangeSlot = call.args[RANGE_SLOT];
    if (rangeSlot === undefined || rangeSlot.kind === 'empty') return false;
    // A call with a volatile function in any argument gets no order check: its cell is already
    // marked volatile, and one draw would be shared by the copies (owner decision 2026-11-25,
    // "Volatile lookup arguments"). Nothing in it is evaluated.
    if (call.args.some(hasVolatileCall)) return false;
    const modes = MODE_SLOTS[call.name] ?? [];
    // Slots the classifier does not read are present but carry no value, so only presence counts
    // (the 3-argument LOOKUP is told apart by a present third slot).
    const args: LookupArg[] = call.args.map((slot, index) =>
      modes.includes(index) ? slotArg(slot, sheet, row, column) : { type: 'empty' },
    );
    const { approximate, requiredOrder } = classifyLookup(call.name, args);
    if (!approximate || requiredOrder === 'none') return false;
    const form = call.name === 'LOOKUP' && args.length > 2 ? 'vector' : 'array';
    const verdictKey = `${key}\u0000${call.name}\u0000${form}\u0000${requiredOrder}`;
    let sorted = verdicts.get(verdictKey);
    if (sorted === undefined) {
      const matrix = readMatrix(key, sheet);
      if (matrix === null) return false;
      const vector = selectLookupVector(call.name, args, matrix, declaredShape(rangeSlot.text));
      sorted = requiredOrder === 'ascending' ? isSortedAscending(vector) : isSortedDescending(vector);
      verdicts.set(verdictKey, sorted);
    }
    return !sorted;
  };

  // The lookup calls of every formula cell, in sheet then row-major order, and how many calls
  // read each matrix.
  const sheets: FormulaCalls[] = [];
  for (const sheet of model.sheets) {
    const formulas = sheet.cells.flatMap((cell) => {
      if (cell.kind !== 'formula') return [];
      const at = parseCellAddress(cell.address);
      return at.ok ? [{ at, formula: cell.formula }] : [];
    });
    formulas.sort((a, b) => a.at.row - b.at.row || a.at.column - b.at.column);
    for (const { at, formula } of formulas) {
      const calls = findFunctionCalls(tokenizeFormula(formula)).filter((call) =>
        LOOKUP_FUNCTIONS.has(call.name),
      );
      if (calls.length === 0) continue;
      sheets.push({ sheet: sheet.name, at, formula, calls });
      for (const call of calls) {
        const rangeSlot = call.args[RANGE_SLOT];
        if (rangeSlot === undefined || rangeSlot.kind === 'empty') continue;
        const key = matrixKey(sheet.name, rangeSlot.text, at.row, at.column);
        remaining.set(key, (remaining.get(key) ?? 0) + 1);
      }
    }
  }

  const findings: Finding[] = [];
  for (const { sheet, at, formula, calls } of sheets) {
    const warned: string[] = [];
    for (const call of calls) {
      const rangeSlot = call.args[RANGE_SLOT];
      const key =
        rangeSlot === undefined || rangeSlot.kind === 'empty'
          ? undefined
          : matrixKey(sheet, rangeSlot.text, at.row, at.column);
      try {
        if (key !== undefined && warns(call, key, sheet, at.row, at.column)) warned.push(call.name);
      } catch (error) {
        // An ordinary throw gives no warning for this call and the load goes on.
        rethrowFault(error);
      } finally {
        if (key !== undefined) release(key);
      }
    }
    if (warned.length > 0) {
      findings.push(
        lookupWarningFinding(
          { sheet, address: formatCellAddress(at.column, at.row) },
          formula,
          warned,
        ),
      );
    }
  }
  return { findings };
}
