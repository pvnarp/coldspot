// Result views (task 20.4; design "Text forms", Decision R4 and R5; Requirements 13, 14, 12.7 to
// 12.10 and 16.3). A pure function from a rule, its result, its binding and the Findings to plain
// text and structure. It changes none of its arguments and never decides a status: the status comes
// from the result, and a Lookup_Warning note sits beside it. Numbers are written with the format of
// their own cell and only for display (Requirement 2, criteria 13 and 15 to 17).

import type { CellRef, Finding } from '../../model/findings';
import { parseCellAddress } from '../../model/address';
import { describeRejection } from '../../model/rejections';
import { sheetKey } from '../cellIndex';
import { describeBindingIssue } from '../binding/reasons';
import { displayNumber, displayValue, parseNumberFormat } from '../number/format';
import { moneyNumber } from '../number/money';
import type { NumberFormatSource } from '../number/source';
import { cellLabel } from '../sentence/cellLabel';
import { ruleSentence } from '../sentence/ruleSentence';
import {
  type Observed,
  NOT_NARROWED_TEXT,
  type BrokenDetail,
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

/**
 * True only for a flagged `offsettingPair` or `totals` spec (guided-check-ui, Requirement 11,
 * criterion 1). The other variants have no `money` field, so they are never money.
 */
export function isMoney(spec: RuleSpec): boolean {
  if (spec.kind === 'unchanged') {
    return spec.pattern === 'offsettingPair' && spec.money === true;
  }
  return spec.kind === 'totals' && spec.money === true;
}

/**
 * Write one number. A supported Cell_Number_Format wins (Requirement 11, criterion 7), else a
 * Money_Number when the rule is flagged, else the Plain_Number as spec 2 writes it.
 */
export function show(n: number, code: string | undefined, money: boolean): string {
  if (parseNumberFormat(code) === undefined && money) {
    return moneyNumber(n);
  }
  return displayNumber(n, code);
}

/** As `displayValue`, with a number written through `show`. Other kinds are written as before. */
export function showValue(observed: Observed, code: string | undefined, money: boolean): string {
  return observed.kind === 'number' ? show(observed.value, code, money) : displayValue(observed, code);
}

export function slotText(value: Slot, code: string | undefined, money: boolean): string {
  if (typeof value === 'number') return show(value, code, money);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return value;
}

function inputLines(detail: BrokenDetail, fmt: NumberFormatSource, money: boolean): string[] {
  const { pair } = detail;
  if (pair !== undefined) {
    const first = detail.inputs[0];
    if (first !== undefined) {
      const code = formatOfCell(fmt, first.cell);
      return [
        `${cellLabel(first.cell)} raised to ${show(pair.raised, code, money)} (from ${show(pair.from, code, money)})`,
      ];
    }
  }
  return detail.inputs.map(
    (input) =>
      `${cellLabel(input.cell)} set to ${slotText(input.value, formatOfCell(fmt, input.cell), money)}`,
  );
}

function expectedText(expected: ExpectedValue, code: string | undefined, money: boolean): string {
  switch (expected.kind) {
    case 'observed':
      return showValue(expected.value, code, money);
    case 'notBelow':
      return `not below ${show(expected.value, code, money)}`;
    case 'aNumber':
      return 'a number';
    case 'between':
      return `between ${show(expected.lower, code, money)} and ${show(expected.upper, code, money)}`;
    case 'sum':
      return show(expected.value, code, money);
    case 'notCalculable':
      return `not calculable because ${cellLabel(expected.cell)} gives ${showValue(expected.got, code, money)}`;
  }
}

function brokenView(detail: BrokenDetail, fmt: NumberFormatSource, money: boolean): BrokenView {
  const code = formatOfCell(fmt, detail.cell);
  return {
    cell: cellLabel(detail.cell),
    inputs: inputLines(detail, fmt, money),
    expected: expectedText(detail.expected, code, money),
    actual: showValue(detail.actual, code, money),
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

/** A rectangle of cells on one sheet, by sheet key. One cell is a rectangle of one. */
interface WatchedArea {
  key: string;
  column1: number;
  row1: number;
  column2: number;
  row2: number;
}

/**
 * The area of one cell ("B2") or, where `range` allows it, one range ("B2:C3") as written, or null
 * when the text is not one valid address or range, or the range is reversed (the readings of
 * `expandRange`). It is not
 * expanded, so a range over the 1,000 cell limit still counts (PR #50 review round 2, blocking 1).
 */
function areaOf(sheet: string, text: string, range: boolean): WatchedArea | null {
  const parts = text.split(':');
  if (parts.length !== 1 && !(range && parts.length === 2)) return null;
  const first = parseCellAddress(parts[0] ?? '');
  const second = parts.length === 2 ? parseCellAddress(parts[1] ?? '') : first;
  if (!first.ok || !second.ok || first.column > second.column || first.row > second.row) return null;
  return { key: sheetKey(sheet), column1: first.column, row1: first.row, column2: second.column, row2: second.row };
}

/**
 * The watched areas named by the rule's text, for a rule whose binding did not resolve. A failed
 * binding of one parameter must not hide the note of a valid watched cell (Requirement 16.3; PR #50
 * review round 1, blocking 1). Text that cannot be read is left out.
 */
function specWatchedAreas(spec: RuleSpec): WatchedArea[] {
  const areas =
    spec.kind === 'totals'
      ? [areaOf(spec.total.sheet, spec.total.address, false), ...spec.rows.map((row) => areaOf(row.sheet, row.range, true))]
      : [areaOf(spec.watched.sheet, spec.watched.address, false)];
  return areas.filter((a): a is WatchedArea => a !== null);
}

function inArea(area: WatchedArea, cell: CellRef): boolean {
  if (sheetKey(cell.sheet) !== area.key) return false;
  const parsed = parseCellAddress(cell.address);
  return (
    parsed.ok &&
    parsed.column >= area.column1 &&
    parsed.column <= area.column2 &&
    parsed.row >= area.row1 &&
    parsed.row <= area.row2
  );
}

function lookupNotes(
  spec: RuleSpec,
  binding: ResolvedBinding | undefined,
  findings: readonly Finding[],
): string[] {
  const inWatched = (cell: CellRef): boolean =>
    binding === undefined
      ? specWatchedAreas(spec).some((area) => inArea(area, cell))
      : watchedCells(binding).some((watched) => sameCell(cell, watched));
  const notes: string[] = [];
  for (const finding of findings) {
    if (finding.kind !== 'lookupWarning') continue;
    if (inWatched(finding.cell)) {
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
          broken: brokenView(result.broken, fmt, isMoney(rule.spec)),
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
  // A Can't test result still states that the rule was not checked (Requirement 12.9; round 2,
  // should fix 1).
  return {
    ...base,
    status: result.status,
    statusLabel: result.status === 'broken' ? 'Broken' : CANT_TEST_LABEL,
    summary: result.status === 'cantTest' ? CANT_TEST_STATEMENT : null,
    notes,
  };
}
