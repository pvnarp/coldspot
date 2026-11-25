import { parseCellAddress } from '../model/address';
import { compareReasons } from '../model/findings';
import type { CannotTestReason, CellRef, Finding } from '../model/findings';
import type { WorkbookModel } from '../model/workbook';
import { analyzeErrors } from './analyze/errors';
import { createArgEvaluator } from './analyze/evaluateArg';
import { analyzeLookups } from './analyze/lookups';
import { analyzeMarks } from './analyze/marks';
import type { CellKind, LoadedWorkbook, SheetCellKinds } from './loadWorkbook';

// Analysis of a loaded workbook (design, "analyze steps"). It runs the four analyses in order
// (marks and propagation, errors, cycles, lookups), merges the nameConflict Findings of load and
// sorts every Finding. `cellKinds`, `cellKind` and `holdsArrayFormula` are taken from the loaded
// workbook as `loadWorkbook` built them and are not rebuilt from the model, so the engine's answer
// for an unannotated spill stays available to `validateRequest`.
//
// An ordinary throw while analyzing one cell leaves the other cells analyzed (the analyses catch
// it per cell). An `EngineFaultError` and a `NetworkDisabledError` are caught nowhere in here and
// reach the worker host.

export interface AnalysisResult {
  /** Every Finding of the load, in the order of the design (step 6 of `analyze`). */
  findings: Finding[];
  /** Reasons per marked cell, keyed `Sheet!Address` with the model's sheet name. */
  marks: Map<string, CannotTestReason[]>;
  /** Lower-cased sheet name to the model's sheet name. */
  sheetKeys: Map<string, string>;
  cellKinds: Map<string, SheetCellKinds>;
  cellKind(sheet: string, address: string): CellKind | undefined;
  holdsArrayFormula(sheet: string, address: string): boolean;
}

// The order of the Finding kinds: cannot test, lookup warning, error value, circular reference,
// name conflict, out of scope.
const KIND_ORDER: Record<Finding['kind'], number> = {
  cannotTest: 0,
  lookupWarning: 1,
  errorValue: 2,
  circularReference: 3,
  nameConflict: 4,
  outOfScope: 5,
};

function cellOf(finding: Finding): CellRef | undefined {
  switch (finding.kind) {
    case 'cannotTest':
    case 'lookupWarning':
    case 'errorValue':
      return finding.cell;
    case 'circularReference':
      return finding.cells[0]?.cell;
    case 'nameConflict':
    case 'outOfScope':
      return undefined;
  }
}

export function analyze(loaded: LoadedWorkbook, model: WorkbookModel): AnalysisResult {
  // One evaluator for the marks and the warnings, so both read the same argument value.
  const evaluate = createArgEvaluator(loaded);
  const marked = analyzeMarks(loaded, model, evaluate);
  const errors = analyzeErrors(loaded, model, marked.marks);
  const lookups = analyzeLookups(loaded, model, evaluate);

  const sheetIndex = new Map<string, number>();
  model.sheets.forEach((sheet, index) => sheetIndex.set(sheet.name, index));
  const position = (finding: Finding): [number, number, number] => {
    const cell = cellOf(finding);
    if (cell === undefined) return [0, 0, 0];
    const at = parseCellAddress(cell.address);
    return [sheetIndex.get(cell.sheet) ?? 0, at.ok ? at.row : 0, at.ok ? at.column : 0];
  };

  const all: Finding[] = [
    ...marked.findings,
    ...lookups.findings,
    ...errors.findings,
    ...loaded.findings,
  ];
  // Array.prototype.sort is stable, so Findings that tie keep the order they were produced in
  // (the reasons of one cell were produced in the order of 9.2).
  const findings = all
    .map((finding, index) => ({ finding, index, at: position(finding) }))
    .sort((a, b) => {
      const kind = KIND_ORDER[a.finding.kind] - KIND_ORDER[b.finding.kind];
      if (kind !== 0) return kind;
      for (let i = 0; i < 3; i += 1) {
        const diff = (a.at[i] as number) - (b.at[i] as number);
        if (diff !== 0) return diff;
      }
      if (a.finding.kind === 'cannotTest' && b.finding.kind === 'cannotTest') {
        const reasons = compareReasons(a.finding.reason, b.finding.reason);
        if (reasons !== 0) return reasons;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.finding);

  return {
    findings,
    marks: marked.marks,
    sheetKeys: loaded.sheetKeys,
    cellKinds: loaded.cellKinds,
    cellKind: loaded.cellKind,
    holdsArrayFormula: loaded.holdsArrayFormula,
  };
}
