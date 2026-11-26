// Result views (task 20.4; design "Text forms", Decision R4 and R5; Requirements 13, 14, 12.7 to
// 12.10 and 16.3). A pure function from a rule, its result, its binding and the Findings to plain
// text and structure. It changes none of its arguments and never decides a status: the status comes
// from the result, and a Lookup_Warning note sits beside it. Numbers are written with the format of
// their own cell and only for display (Requirement 2, criteria 13 and 15 to 17).

import type { CellRef, Finding } from '../../model/findings';
import { formatCellAddress, parseCellAddress } from '../../model/address';
import { describeRejection } from '../../model/rejections';
import { expandRange } from '../address/expand';
import { sheetKey } from '../cellIndex';
import { describeBindingIssue } from '../binding/reasons';
import { displayNumber, displayValue } from '../number/format';
import type { NumberFormatSource } from '../number/source';
import { cellLabel } from '../sentence/cellLabel';
import { ruleSentence } from '../sentence/ruleSentence';
import {
  NOT_NARROWED_TEXT,
  type BrokenDetail,
  type CellInput,
  type ExpectedValue,
  type ResolvedBinding,
  type ResolvedCell,
  type Rule,
  type RuleResult,
  type RuleSpec,
  type RuleStatus,
  type Slot,
} from '../types';

export const NOT_CHECKED_YET = 'Not checked yet';
export const CANT_TEST_LABEL = "Can't test";
export const CANT_TEST_STATEMENT = 'This rule was not checked.';
export const CELL_NOT_TESTABLE_TEXT = 'This cell cannot be tested.';
export const NOT_RUN_FALLBACK_TEXT = 'This rule could not be checked.';
export const NOT_PROOF_SENTENCE =
  'This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks.';

export interface BrokenView {
  /** Cell_Label of the Watched_Cell, or the Total_Cell for a Totals rule. */
  cell: string;
  /** One line per input, in Rule_Cell_Order. */
  inputs: string[];
  expected: string;
  actual: string;
  /** The sentence of Requirement 13, criterion 10. */
  notAProof: string;
  /** The Not_Narrowed_Note, shown beside the inputs, or null. */
  narrowingNote: string | null;
}

export interface CantTestCellView {
  cell: string;
  reasons: string[];
}

export interface RuleView {
  /** The Rule_Sentence, or null when the binding did not resolve. */
  sentence: string | null;
  /** `null` while the rule has no result. */
  status: RuleStatus | null;
  /** "Not checked yet", "Holds", "Broken", "Can't test" or "Not run". */
  statusLabel: string;
  /** The Holds sentence or the Can't test statement, else null. */
  summary: string | null;
  broken: BrokenView | null;
  cantTest: CantTestCellView[] | null;
  /** Reasons of a Not_Run rule, one per line, in plain words. */
  notRun: string[] | null;
  /** One "{Cell_Label}: {message}" per Lookup_Warning on a watched cell. */
  notes: string[];
}

/** "1,234". Whole numbers only. */
function groupCount(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function holdsSentence(scenariosTried: number): string {
  const word = scenariosTried === 1 ? 'scenario' : 'scenarios';
  return `Holds. Coldspot tried ${groupCount(scenariosTried)} ${word} and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried.`;
}

function formatOfCell(fmt: NumberFormatSource, cell: ResolvedCell): string | undefined {
  return fmt.formatOf(cell.sheet, cell.address);
}

function slotText(value: Slot, code: string | undefined): string {
  if (typeof value === 'number') return displayNumber(value, code);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return value;
}

function inputLines(detail: BrokenDetail, fmt: NumberFormatSource): string[] {
  const { pair } = detail;
  if (pair !== undefined) {
    const first = detail.inputs[0];
    if (first !== undefined) {
      const code = formatOfCell(fmt, first.cell);
      return [
        `${cellLabel(first.cell)} raised to ${displayNumber(pair.raised, code)} (from ${displayNumber(pair.from, code)})`,
      ];
    }
  }
  return detail.inputs.map(
    (input) =>
      `${cellLabel(input.cell)} set to ${slotText(input.value, formatOfCell(fmt, input.cell))}`,
  );
}

function expectedText(expected: ExpectedValue, code: string | undefined): string {
  switch (expected.kind) {
    case 'observed':
      return displayValue(expected.value, code);
    case 'notBelow':
      return `not below ${displayNumber(expected.value, code)}`;
    case 'aNumber':
      return 'a number';
    case 'between':
      return `between ${displayNumber(expected.lower, code)} and ${displayNumber(expected.upper, code)}`;
    case 'sum':
      return displayNumber(expected.value, code);
    case 'notCalculable':
      return `not calculable because ${cellLabel(expected.cell)} gives ${displayValue(expected.got, code)}`;
  }
}

function brokenView(detail: BrokenDetail, fmt: NumberFormatSource): BrokenView {
  const code = formatOfCell(fmt, detail.cell);
  return {
    cell: cellLabel(detail.cell),
    inputs: inputLines(detail, fmt),
    expected: expectedText(detail.expected, code),
    actual: displayValue(detail.actual, code),
    notAProof: NOT_PROOF_SENTENCE,
    narrowingNote: detail.note === undefined ? null : NOT_NARROWED_TEXT[detail.note],
  };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(
    (key) => Object.prototype.hasOwnProperty.call(right, key) && deepEqual(left[key], right[key]),
  );
}

function sameCell(a: CellRef, b: ResolvedCell): boolean {
  return a.sheet === b.sheet && a.address === b.address;
}

function reasonText(
  cell: ResolvedCell,
  reason: CantTestReasonOf,
  findings: readonly Finding[],
): string {
  for (const finding of findings) {
    if (finding.kind === 'cannotTest' && sameCell(finding.cell, cell) && deepEqual(finding.reason, reason)) {
      return finding.message;
    }
  }
  return CELL_NOT_TESTABLE_TEXT;
}

type CantTestReasonOf = NonNullable<RuleResult['cantTest']>['cells'][number]['reasons'][number];

function watchedCells(binding: ResolvedBinding): ResolvedCell[] {
  switch (binding.kind) {
    case 'totals':
      return [binding.total, ...binding.rows];
    case 'resort':
    case 'offsetting':
    case 'direction':
    case 'bounds':
      return [binding.watched];
  }
}

/** A cell of the rule's own text, as the sheet key and the canonical address, or null if unreadable. */
function specCell(input: CellInput): { key: string; address: string } | null {
  const parsed = parseCellAddress(input.address);
  return parsed.ok ? { key: sheetKey(input.sheet), address: formatCellAddress(parsed.column, parsed.row) } : null;
}

/**
 * The watched cells named by the rule's text, for a rule whose binding did not resolve. A failed
 * binding of one parameter must not hide the note of a valid watched cell (Requirement 16.3; PR #50
 * review round 1, blocking 1). Cells that cannot be read are left out.
 */
function specWatchedCells(spec: RuleSpec): { key: string; address: string }[] {
  const cells: ({ key: string; address: string } | null)[] = [];
  if (spec.kind === 'totals') {
    cells.push(specCell(spec.total));
    for (const row of spec.rows) {
      const expanded = expandRange(sheetKey(row.sheet), row.range);
      if (expanded.ok) cells.push(...expanded.cells.map((address) => ({ key: sheetKey(row.sheet), address })));
    }
  } else {
    cells.push(specCell(spec.watched));
  }
  return cells.filter((c): c is { key: string; address: string } => c !== null);
}

function lookupNotes(
  spec: RuleSpec,
  binding: ResolvedBinding | undefined,
  findings: readonly Finding[],
): string[] {
  const watched =
    binding === undefined
      ? specWatchedCells(spec)
      : watchedCells(binding).map((cell) => ({ key: sheetKey(cell.sheet), address: cell.address }));
  const notes: string[] = [];
  for (const finding of findings) {
    if (finding.kind !== 'lookupWarning') continue;
    const key = sheetKey(finding.cell.sheet);
    if (watched.some((cell) => cell.key === key && cell.address === finding.cell.address)) {
      notes.push(`${cellLabel(finding.cell)}: ${finding.message}`);
    }
  }
  return notes;
}

function notRunReasons(result: RuleResult): string[] {
  const reasons: string[] = [];
  const detail = result.notRun;
  if (detail?.issues !== undefined) reasons.push(...detail.issues.map(describeBindingIssue));
  if (detail?.rejection !== undefined) reasons.push(...describeRejection(detail.rejection));
  return reasons.length > 0 ? reasons : [NOT_RUN_FALLBACK_TEXT];
}

/**
 * Build the panel view of one rule. `binding` is `undefined` when validation failed. `findings` is
 * read only, for the words of a cannot-test reason and for Lookup_Warning notes. A result that
 * belongs to another rule or revision is not shown. A result missing its detail keeps its status.
 */
export function buildRuleView(
  rule: Rule,
  result: RuleResult | null,
  binding: ResolvedBinding | undefined,
  findings: readonly Finding[],
  fmt: NumberFormatSource,
): RuleView {
  const sentence = binding === undefined ? null : ruleSentence(binding, fmt);
  const base: RuleView = {
    sentence,
    status: null,
    statusLabel: NOT_CHECKED_YET,
    summary: null,
    broken: null,
    cantTest: null,
    notRun: null,
    notes: [],
  };
  if (result === null || result.ruleId !== rule.id || result.revision !== rule.revision) {
    return base;
  }
  const notes = lookupNotes(rule.spec, binding, findings);
  switch (result.status) {
    case 'holds':
      return {
        ...base,
        status: 'holds',
        statusLabel: 'Holds',
        summary: holdsSentence(result.scenariosTried),
        notes,
      };
    case 'broken':
      if (result.broken !== undefined) {
        return {
          ...base,
          status: 'broken',
          statusLabel: 'Broken',
          broken: brokenView(result.broken, fmt),
          notes,
        };
      }
      break;
    case 'cantTest':
      if (result.cantTest !== undefined) {
        return {
          ...base,
          status: 'cantTest',
          statusLabel: CANT_TEST_LABEL,
          summary: CANT_TEST_STATEMENT,
          cantTest: result.cantTest.cells.map((entry) => ({
            cell: cellLabel(entry.cell),
            reasons: entry.reasons.map((reason) => reasonText(entry.cell, reason, findings)),
          })),
          notes,
        };
      }
      break;
    case 'notRun':
      return {
        ...base,
        status: 'notRun',
        statusLabel: 'Not run',
        notRun: notRunReasons(result),
        notes,
      };
  }
  // A broken or cannot-test result with no detail keeps the status the Check gave, with no detail.
  // The view never decides a status (PR #50 review round 1, should fix 3), and it never reads as
  // holding.
  return {
    ...base,
    status: result.status,
    statusLabel: result.status === 'broken' ? 'Broken' : CANT_TEST_LABEL,
    notes,
  };
}
