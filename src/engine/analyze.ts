import { MAX_COLUMN, MAX_ROW, parseCellAddress } from '../model/address';
import { compareReasons } from '../model/findings';
import type { CellRef, Finding } from '../model/findings';
import type { WorkbookModel } from '../model/workbook';
import { analyzeErrors } from './analyze/errors';
import { createArgEvaluator } from './analyze/evaluateArg';
import { analyzeLookups } from './analyze/lookups';
import { analyzeMarks } from './analyze/marks';
import type { MarkTable } from './analyze/marks';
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
  /** Reasons per marked cell, keyed `Sheet!Address` with the model's sheet name. Read it with
   * `get`, `has` and `keys`; the cells of an array range share one list of reasons. */
  marks: MarkTable;
  /** Lower-cased sheet name to the model's sheet name. */
  sheetKeys: Map<string, string>;
  cellKinds: Map<string, SheetCellKinds>;
  /** The content that load handed to the engine for each constant cell, by reference from the
   * loaded workbook (design, `analyze` step 6). Nothing is copied. */
  loadContent: LoadedWorkbook['loadContent'];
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

// Puts Findings in the order of the design (analyze step 6): by kind (KIND_ORDER), then by
// position in tab order, row and column, then `compareReasons` for marks of one cell. The facade
// uses it again to place the importer's notices among the engine Findings (PR #30 review round 1,
// blocking 1). Findings that tie keep the order of `lists`.
export function orderFindings(model: WorkbookModel, lists: readonly (readonly Finding[])[]): Finding[] {
  const sheetIndex = new Map<string, number>();
  model.sheets.forEach((sheet, index) => sheetIndex.set(sheet.name, index));
  const sheetIndexByKey = new Map<string, number>();
  model.sheets.forEach((sheet, index) => sheetIndexByKey.set(sheet.name.toLowerCase(), index));
  // One number per position: sheet (tab order), then row, then column. A name conflict is placed by
  // the sheet its scope names, and a workbook-scope conflict comes before every sheet.
  const position = (finding: Finding): number => {
    let sheet = 0;
    let row = 0;
    let column = 0;
    if (finding.kind === 'nameConflict') {
      const scoped = finding.scope === null ? undefined : sheetIndexByKey.get(finding.scope.toLowerCase());
      sheet = scoped === undefined ? 0 : scoped + 1;
    } else if (finding.kind === 'outOfScope') {
      // A notice for one sheet (a pivot table) is placed by that sheet's tab. A notice with no
      // sheet comes before every sheet.
      const named = 'sheet' in finding ? finding.sheet : undefined;
      const tab =
        named === undefined ? undefined : (sheetIndex.get(named) ?? sheetIndexByKey.get(named.toLowerCase()));
      sheet = tab === undefined ? 0 : tab + 1;
    } else {
      const cell = cellOf(finding);
      if (cell !== undefined) {
        const at = parseCellAddress(cell.address);
        sheet = (sheetIndex.get(cell.sheet) ?? 0) + 1;
        row = at.ok ? at.row : 0;
        column = at.ok ? at.column : 0;
      }
    }
    return (sheet * (MAX_ROW + 1) + row) * (MAX_COLUMN + 1) + column;
  };
  const compare = (a: Finding, b: Finding): number => {
    const at = position(a) - position(b);
    if (at !== 0) return at;
    return a.kind === 'cannotTest' && b.kind === 'cannotTest' ? compareReasons(a.reason, b.reason) : 0;
  };

  // Findings are grouped by kind (the order of KIND_ORDER) and each group is put in position
  // order. The analyses already produce their Findings in that order, so a group is checked in one
  // pass and sorted only when it is out of order (a name conflict, which load produces in
  // definition order). Array.prototype.sort is stable, so Findings that tie keep the order they
  // were produced in (the reasons of one cell were produced in the order of 9.2).
  const groups: Finding[][] = Object.keys(KIND_ORDER).map(() => []);
  for (const list of lists) {
    for (const finding of list) groups[KIND_ORDER[finding.kind]]?.push(finding);
  }
  const findings: Finding[] = [];
  for (const group of groups) {
    let ordered = true;
    for (let i = 1; i < group.length && ordered; i += 1) {
      ordered = compare(group[i - 1] as Finding, group[i] as Finding) <= 0;
    }
    const placed = ordered
      ? group
      : group
          .map((finding) => ({ finding, key: position(finding) }))
          .sort((a, b) => a.key - b.key || compare(a.finding, b.finding))
          .map((entry) => entry.finding);
    for (const finding of placed) findings.push(finding);
  }

  return findings;
}

export function analyze(loaded: LoadedWorkbook, model: WorkbookModel): AnalysisResult {
  // One evaluator for the marks and the warnings, so both read the same argument value.
  const evaluate = createArgEvaluator(loaded);
  const marked = analyzeMarks(loaded, model, evaluate);
  const errors = analyzeErrors(loaded, model, marked.marks);
  const lookups = analyzeLookups(loaded, model, evaluate, undefined, marked.volatileReach);

  const findings = orderFindings(model, [marked.findings, lookups.findings, errors.findings, loaded.findings]);

  return {
    findings,
    marks: marked.marks,
    sheetKeys: loaded.sheetKeys,
    cellKinds: loaded.cellKinds,
    loadContent: loaded.loadContent,
    cellKind: loaded.cellKind,
    holdsArrayFormula: loaded.holdsArrayFormula,
  };
}
