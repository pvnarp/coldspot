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

export interface FindingsView {
  /** The partial-load entry, about the file that failed to load fully. Shown above every group. */
  partialLoad: PartialLoadMessage | null;
  /** Only groups that have rows, in the fixed order. */
  groups: FindingsGroup[];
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

  const candidates: FindingsGroup[] = [
    { kind: 'cannotTest', rows: cannotTestRows(cannotTest) },
    { kind: 'lookupWarning', rows: lookupWarning },
    { kind: 'errorValue', rows: errorValue },
    { kind: 'circularReference', rows: circularReference },
    { kind: 'nameConflict', rows: nameConflict },
    { kind: 'outOfScope', rows: outOfScope },
  ];

  return {
    partialLoad,
    groups: candidates.filter((group) => group.rows.length > 0),
    emptyMessage: findings.length === 0 ? NO_FINDINGS_MESSAGE : null,
  };
}
