import { formatCellAddress, parseCellAddress } from '../../model/address';
import { lookupWarningFinding } from '../../model/findings';
import type { Finding } from '../../model/findings';
import type { WorkbookModel } from '../../model/workbook';
import { findFunctionCalls } from '../formula/calls';
import type { ArgSlot, FormulaCall } from '../formula/calls';
import { indexDefinitions } from '../formula/names';
import { toEngineFormula } from '../formula/normalize';
import { tokenizeFormula } from '../formula/tokenize';
import type { EngineResult, EngineValue } from '../hyperformulaAdapter';
import type { LoadedWorkbook } from '../loadWorkbook';
import { classifyLookup } from '../lookup/classify';
import type { ArgValue, LookupArg } from '../lookup/classify';
import { isSortedAscending, isSortedDescending } from '../lookup/order';
import type { SortValue } from '../lookup/order';
import { selectLookupVector } from '../lookup/vector';
import { declaredShapeOf, isComputedRange } from './declaredShape';
import { createArgEvaluator, evaluationThrew, substituteOrigin } from './evaluateArg';
import type { ArgEvaluator } from './evaluateArg';
import { analyzeMarks } from './marks';
import type { VolatileReach } from './volatileReach';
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

// What one call needs for its verdict: the matrix key, the verdict key and what the sort check
// reads. A call with no plan (a volatile argument, an exact match, a thrown mode) needs no matrix.
interface Plan {
  call: FormulaCall;
  sheet: string;
  key: string;
  verdictKey: string;
  args: LookupArg[];
  requiredOrder: 'ascending' | 'descending';
  rangeText: string;
}

interface FormulaCalls {
  sheet: string;
  at: { row: number; column: number };
  formula: string;
  calls: { name: string; plan: Plan | null }[];
}

// The analysis reads the values of the range of each call once per distinct sheet and substituted
// text. The verdict cache is keyed by that text, the function, the vector form and the required
// order. Every call is planned first, which gives the verdict keys that still need a matrix. A
// matrix is cached only while a verdict key other than the one being settled still needs it, and
// is dropped when the last of its verdicts is known. Copying `=MATCH(2,$A$1:A1,1)` down 10,000
// rows therefore holds one prefix at a time and not 50 million entries, and a second block that
// repeats the same prefixes finds every verdict cached and keeps nothing.
export function analyzeLookups(
  loaded: LoadedWorkbook,
  model: WorkbookModel,
  evaluate: ArgEvaluator = createArgEvaluator(loaded),
  stats?: LookupStats,
  // The reach of the mark analysis. A caller that has none gets it from a mark analysis of its own,
  // so the result matches `analyze` (PR #30 review round 3, should fix 3). The reach needs no
  // argument value, so that run evaluates nothing and leaves the engine's calculations to this one.
  volatileReach: VolatileReach = analyzeMarks(loaded, model, () => ({ type: 'empty' })).volatileReach,
): LookupAnalysis {
  const matrices = new Map<string, SortValue[][]>();
  // The verdict keys of each matrix key that have no verdict yet.
  const unresolved = new Map<string, Set<string>>();
  // Sort verdict, keyed by the matrix key, the function, the vector form and the required order.
  const verdicts = new Map<string, boolean>();
  // The plan behind each verdict key, so one matrix read can settle every verdict that needs it.
  const plans = new Map<string, Plan>();
  const definitions = indexDefinitions(loaded.names);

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
    // Kept only when a verdict other than the one being made still needs it.
    if ((unresolved.get(key)?.size ?? 0) > 1) {
      matrices.set(key, matrix);
      noteRetained();
    }
    return matrix;
  };

  // Every verdict key of a matrix is settled: its verdicts are made or will be made from a fresh
  // read, so the matrix is dropped.
  const settleAll = (key: string): void => {
    unresolved.delete(key);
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

  // The plan of a call, or null when it needs no matrix and gets no warning.
  const planOf = (call: FormulaCall, sheet: string, row: number, column: number): Plan | null => {
    const rangeSlot = call.args[RANGE_SLOT];
    if (rangeSlot === undefined || rangeSlot.kind === 'empty') return null;
    // A call with a volatile function in any argument gets no order check: its cell is already
    // marked volatile, and one draw would be shared by the copies (owner decision 2026-11-25,
    // "Volatile lookup arguments"). Nothing in it is evaluated. The same holds for an argument
    // that reads a cell with volatile reach or uses a volatile name (owner decisions 2026-11-25,
    // "Lookup arguments that read volatile cells" and "Lookup arguments that use volatile names").
    if (call.args.some((slot) => slot.kind === 'expression' && volatileReach.argumentIsVolatile(slot.text, sheet))) {
      return null;
    }
    const modes = MODE_SLOTS[call.name] ?? [];
    // Slots the classifier does not read are present but carry no value, so only presence counts
    // (the 3-argument LOOKUP is told apart by a present third slot).
    const args: LookupArg[] = call.args.map((slot, index) =>
      modes.includes(index) ? slotArg(slot, sheet, row, column) : { type: 'empty' },
    );
    const { approximate, requiredOrder } = classifyLookup(call.name, args);
    if (!approximate || requiredOrder === 'none') return null;
    const key = matrixKey(sheet, rangeSlot.text, row, column);
    const form = call.name === 'LOOKUP' && args.length > 2 ? 'vector' : 'array';
    return {
      call,
      sheet,
      key,
      verdictKey: `${key}\u0000${call.name}\u0000${form}\u0000${requiredOrder}`,
      args,
      requiredOrder,
      rangeText: rangeSlot.text,
    };
  };

  // True when the call needs a warning. The first call to need a matrix judges every verdict that
  // is waiting for it, in both orders, so the matrix is dropped at once and a second block over the
  // same prefixes never holds one (PR #29 review round 3, should fix). All verdicts are planned
  // before the first evaluation, so every verdict key that needs the matrix is known by then.
  const judge = (plan: Plan, matrix: SortValue[][]): boolean => {
    const vector = selectLookupVector(
      plan.call.name,
      plan.args,
      matrix,
      declaredShapeOf(plan.rangeText, plan.sheet, definitions),
    );
    return plan.requiredOrder === 'ascending' ? isSortedAscending(vector) : isSortedDescending(vector);
  };

  const warns = (plan: Plan): boolean => {
    let sorted = verdicts.get(plan.verdictKey);
    if (sorted === undefined) {
      try {
        const matrix = readMatrix(plan.key, plan.sheet);
        if (matrix === null) return false;
        sorted = judge(plan, matrix);
        verdicts.set(plan.verdictKey, sorted);
        for (const other of [...(unresolved.get(plan.key) ?? [])]) {
          const otherPlan = plans.get(other);
          if (otherPlan === undefined || verdicts.has(other)) continue;
          try {
            verdicts.set(other, judge(otherPlan, matrix));
          } catch (error) {
            // That call reads the matrix again when its turn comes and fails on its own.
            rethrowFault(error);
          }
        }
      } finally {
        settleAll(plan.key);
      }
    }
    return !sorted;
  };

  // The lookup calls of every formula cell, in sheet then row-major order, each planned, and the
  // verdict keys that need each matrix.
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
      const planned = calls.map((call) => {
        let plan: Plan | null = null;
        try {
          plan = planOf(call, sheet.name, at.row, at.column);
        } catch (error) {
          // An ordinary throw gives no warning for this call and the load goes on.
          rethrowFault(error);
        }
        if (plan !== null) {
          plans.set(plan.verdictKey, plan);
          const pending = unresolved.get(plan.key) ?? new Set<string>();
          pending.add(plan.verdictKey);
          unresolved.set(plan.key, pending);
        }
        return { name: call.name, plan };
      });
      sheets.push({ sheet: sheet.name, at, formula, calls: planned });
    }
  }

  const findings: Finding[] = [];
  for (const { sheet, at, formula, calls } of sheets) {
    const warned: string[] = [];
    for (const { name, plan } of calls) {
      if (plan === null) continue;
      try {
        if (warns(plan)) warned.push(name);
      } catch (error) {
        // An ordinary throw gives no warning for this call and the load goes on.
        rethrowFault(error);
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
