import {
  compareReasons,
  type CannotTestReason,
  type CellRef,
  type Finding,
} from './findings';
import type { PartialLoadMessage } from './summary';

export const NO_FINDINGS_MESSAGE =
  'No Findings were found. This does not mean any rule has been tested.';

// Group order of 14.3.
export type FindingsGroupKind =
  | 'cannotTest'
  | 'lookupWarning'
  | 'errorValue'
  | 'circularReference'
  | 'nameConflict'
  | 'outOfScope';

export const FINDINGS_GROUP_ORDER: readonly FindingsGroupKind[] = [
  'cannotTest',
  'lookupWarning',
  'errorValue',
  'circularReference',
  'nameConflict',
  'outOfScope',
];

export interface CellRow {
  sheet: string;
  address: string;
  formula: string;
  message: string;
}

export interface CannotTestRow extends CellRow {
  reason: CannotTestReason;
}

export interface CircularReferenceRow {
  cells: { sheet: string; address: string; formula: string }[];
  message: string;
}

export interface NameConflictRow {
  name: 'TRUE' | 'FALSE';
  scope: string | null;
  message: string;
}

export interface OutOfScopeRow {
  feature: 'macros' | 'pivotTable' | 'externalLink';
  sheet?: string;
  message: string;
}

export type FindingsGroup =
  | { kind: 'cannotTest'; rows: CannotTestRow[] }
  | { kind: 'lookupWarning'; rows: CellRow[] }
  | { kind: 'errorValue'; rows: CellRow[] }
  | { kind: 'circularReference'; rows: CircularReferenceRow[] }
  | { kind: 'nameConflict'; rows: NameConflictRow[] }
  | { kind: 'outOfScope'; rows: OutOfScopeRow[] };

/** The partial-load entry, about the file that failed to load fully. */
export interface PartialLoadEntry {
  kind: 'partialLoad';
  message: PartialLoadMessage;
}

export type FindingsEntry = PartialLoadEntry | FindingsGroup;

// The entries are in display order, so the order is data and not left to the renderer (PR #35
// review round 1, blocking).
export interface FindingsView {
  /** The partial-load entry first when there is one, then only groups that have rows, in the fixed order. */
  entries: FindingsEntry[];
  /** Set exactly when there are no Findings. */
  emptyMessage: string | null;
}

function cellKey(cell: CellRef): string {
  return JSON.stringify([cell.sheet, cell.address]);
}

type CannotTestFinding = Extract<Finding, { kind: 'cannotTest' }>;

// Rows of one cell stay together, cells in order of first appearance, and the reasons of one cell
// are in the order of 9.2. The sort is stable, so equal reasons keep their input order.
function cannotTestRows(findings: readonly CannotTestFinding[]): CannotTestRow[] {
  const order: string[] = [];
  const byCell = new Map<string, CannotTestFinding[]>();
  for (const finding of findings) {
    const key = cellKey(finding.cell);
    const list = byCell.get(key);
    if (list === undefined) {
      order.push(key);
      byCell.set(key, [finding]);
    } else {
      list.push(finding);
    }
  }
  const rows: CannotTestRow[] = [];
  for (const key of order) {
    const list = byCell.get(key) ?? [];
    const sorted = [...list].sort((a, b) => compareReasons(a.reason, b.reason));
    for (const finding of sorted) {
      rows.push({
        sheet: finding.cell.sheet,
        address: finding.cell.address,
        formula: finding.formula,
        message: finding.message,
        reason: finding.reason,
      });
    }
  }
  return rows;
}

export function buildFindingsView(
  findings: readonly Finding[],
  partialLoad: PartialLoadMessage | null,
): FindingsView {
  const cannotTest: CannotTestFinding[] = [];
  const lookupWarning: CellRow[] = [];
  const errorValue: CellRow[] = [];
  const circularReference: CircularReferenceRow[] = [];
  const nameConflict: NameConflictRow[] = [];
  const outOfScope: OutOfScopeRow[] = [];

  for (const finding of findings) {
    switch (finding.kind) {
      case 'cannotTest':
        cannotTest.push(finding);
        break;
      case 'lookupWarning':
        lookupWarning.push({
          sheet: finding.cell.sheet,
          address: finding.cell.address,
          formula: finding.formula,
          message: finding.message,
        });
        break;
      case 'errorValue':
        errorValue.push({
          sheet: finding.cell.sheet,
          address: finding.cell.address,
          formula: finding.formula,
          message: finding.message,
        });
        break;
      case 'circularReference':
        circularReference.push({
          cells: finding.cells.map((c) => ({
            sheet: c.cell.sheet,
            address: c.cell.address,
            formula: c.formula,
          })),
          message: finding.message,
        });
        break;
      case 'nameConflict':
        nameConflict.push({ name: finding.name, scope: finding.scope, message: finding.message });
        break;
      case 'outOfScope': {
        const row: OutOfScopeRow = { feature: finding.feature, message: finding.message };
        if (finding.sheet !== undefined) row.sheet = finding.sheet;
        outOfScope.push(row);
        break;
      }
    }
  }

  const byKind: { [K in FindingsGroupKind]: Extract<FindingsGroup, { kind: K }> } = {
    cannotTest: { kind: 'cannotTest', rows: cannotTestRows(cannotTest) },
    lookupWarning: { kind: 'lookupWarning', rows: lookupWarning },
    errorValue: { kind: 'errorValue', rows: errorValue },
    circularReference: { kind: 'circularReference', rows: circularReference },
    nameConflict: { kind: 'nameConflict', rows: nameConflict },
    outOfScope: { kind: 'outOfScope', rows: outOfScope },
  };
  // The one group order, the exported constant (PR #35 review round 1, nit).
  const groups: FindingsGroup[] = FINDINGS_GROUP_ORDER.map((kind) => byKind[kind]).filter((group) => group.rows.length > 0);

  return {
    entries: partialLoad === null ? groups : [{ kind: 'partialLoad', message: partialLoad }, ...groups],
    emptyMessage: findings.length === 0 ? NO_FINDINGS_MESSAGE : null,
  };
}
