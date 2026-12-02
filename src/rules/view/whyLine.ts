// The Why_Line (spec 3, Requirement 13, criterion 2; Requirement 11, criteria 10 and 11). One fixed
// template for each kind of Rule. Figures are written through `show` and `showValue` of
// `ruleView.ts` with `isMoney(rule.spec)`, so a cell number format wins and a money flag writes
// Money_Numbers. Pure: no DOM or React.

import { cellLabel } from '../sentence/cellLabel';
import type { NumberFormatSource } from '../number/source';
import type { BrokenDetail, ExpectedValue, ResolvedBinding, Rule, RuleResult } from '../types';
import { isMoney, show, showValue } from './ruleView';

/** The names of the two refund figures, for every Offsetting_Pair rule (Requirement 11, criterion 10). */
export const REFUND_NAMES = {
  before: 'pay before the refund',
  after: 'pay after the refund and rebooking',
} as const;

function expectedFigure(expected: ExpectedValue, code: string | undefined, money: boolean): string {
  switch (expected.kind) {
    case 'observed':
      return showValue(expected.value, code, money);
    case 'notBelow':
    case 'sum':
      return show(expected.value, code, money);
    case 'between':
    case 'aNumber':
    case 'notCalculable':
      return '';
  }
}

function directionLine(rule: Rule, detail: BrokenDetail, fmt: NumberFormatSource, money: boolean): string | null {
  if (rule.spec.kind !== 'direction') return null;
  const watched = cellLabel(detail.cell);
  const code = fmt.formatOf(detail.cell.sheet, detail.cell.address);
  const actual = showValue(detail.actual, code, money);
  if (detail.pair === undefined) return `${watched} gave ${actual} instead of a number.`;
  const input = rule.spec.input.cell;
  const inputCode = fmt.formatOf(input.sheet, input.address);
  const outputAtFrom = expectedFigure(detail.expected, code, money);
  return (
    `${watched} went down from ${outputAtFrom} to ${actual} when ${cellLabel(input)} rose from ` +
    `${show(detail.pair.from, inputCode, false)} to ${show(detail.pair.raised, inputCode, false)}.`
  );
}

function line(rule: Rule, detail: BrokenDetail, fmt: NumberFormatSource): string | null {
  const money = isMoney(rule.spec);
  const watched = cellLabel(detail.cell);
  const code = fmt.formatOf(detail.cell.sheet, detail.cell.address);
  const actual = showValue(detail.actual, code, money);
  const { spec } = rule;
  switch (spec.kind) {
    case 'unchanged':
      if (spec.pattern === 'offsettingPair') {
        // The sentence of Requirement 13, criterion 2 is the names without the word "pay".
        const before = REFUND_NAMES.before.replace(/^pay /, '');
        const after = REFUND_NAMES.after.replace(/^pay /, '');
        return `${watched} was ${expectedFigure(detail.expected, code, money)} ${before} and ${actual} ${after}.`;
      }
      return (
        `${watched} changed from ${expectedFigure(detail.expected, code, money)} to ${actual} when the rows of ` +
        `${cellLabel({ sheet: spec.sortBlock.sheet, address: spec.sortBlock.range })} were re-sorted.`
      );
    case 'direction':
      return directionLine(rule, detail, fmt, money);
    case 'bounds':
      if (detail.expected.kind !== 'between') return null;
      return `${watched} was ${actual}, outside ${show(detail.expected.lower, code, money)} to ${show(detail.expected.upper, code, money)}.`;
    case 'totals':
      if (detail.expected.kind === 'notCalculable') {
        const got = detail.expected;
        return `${watched} was ${actual}, but its rows cannot be added: ${cellLabel(got.cell)} gives ${showValue(got.got, code, money)}.`;
      }
      return `${watched} was ${actual}, but its rows add up to ${expectedFigure(detail.expected, code, money)}.`;
  }
}

/**
 * The Why_Line of a Broken rule, or null when the result is not a current Broken result with detail.
 * The binding is not needed: every cell it names is in the result or the spec, so an unresolved
 * binding still gives a line.
 */
export function whyLine(
  rule: Rule,
  result: RuleResult | null,
  _binding: ResolvedBinding | undefined,
  fmt: NumberFormatSource,
): string | null {
  if (result === null || result.ruleId !== rule.id || result.revision !== rule.revision) return null;
  if (result.status !== 'broken' || result.broken === undefined) return null;
  return line(rule, result.broken, fmt);
}
