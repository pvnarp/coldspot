// The verdict of the Overview and the Results_View as plain text (spec cold-read-design, Requirement
// 34, criterion 1). "{B} of {N} rules broke." and, for the first broken rule, a means sentence built
// from the finding: for an Offsetting_Pair rule "{label} in {cell} goes up by {off by} when a
// {amount} sale is refunded and then rebooked."; for any other kind the rule's Why_Line. The label is
// text the sheet holds (`sheetLabel`), never a fixed word. Pure: no DOM or React.

import type { WorkbookModel } from '../../model/workbook';
import type { NumberFormatSource } from '../number/source';
import type { CellIndex } from '../cellIndex';
import { validateBinding } from '../binding/validate';
import type { Rule, RuleResult } from '../types';
import type { RuleEntry } from '../state/rulesState';
import { detailView, type DetailView } from './detailView';
import { sheetLabel } from './sheetLabel';

export interface Verdict {
  /** "1 of 1 rule broke." */
  headline: string;
  /** The means sentence of the first broken rule, or null. */
  means: string | null;
  /** The Rule_Sentence of the first broken rule, or null. */
  small: string | null;
  /** The short "means" line of the first broken rule's kind, or null when the kind has none (round 4, 24.0). */
  line: string | null;
  /** The headline and the means sentence as one sentence group. */
  sentence: string;
}

/** The means sentence of a Broken rule, or null when the result is not a current Broken result. */
export function meansSentence(
  rule: Rule,
  result: RuleResult | null,
  view: DetailView | null,
  model: WorkbookModel,
): string | null {
  if (view === null) return null;
  const spec = rule.spec;
  const broken = result?.broken;
  if (result === null || broken === undefined || spec.kind !== 'unchanged' || spec.pattern !== 'offsettingPair') return view.why;
  const expected = broken.expected;
  if (broken.actual.kind !== 'number' || expected.kind !== 'observed' || expected.value.kind !== 'number') return view.why;
  if (view.offBy === null) return view.why;
  const up = broken.actual.value > expected.value.value;
  const at = (cell: { sheet: string; address: string }): number =>
    broken.inputs.findIndex((i) => i.cell.sheet.toLowerCase() === cell.sheet.toLowerCase() && i.cell.address === cell.address);
  const rebook = at(spec.rebooking);
  const row = rebook < 0 ? undefined : view.compare.after.rows[rebook];
  if (row === undefined) return view.why;
  const amount = row.value.replace(/^-/, '');
  const cell = view.brokenAt.replace(/^Broken at /, '');
  const label = sheetLabel(model, broken.cell.sheet, broken.cell.address);
  const subject = label === null ? cell : `${label} in ${cell}`;
  return `${subject} goes ${up ? 'up' : 'down'} by ${view.offBy.replace(/^[+-]/, '')} when a ${amount} sale is refunded and then rebooked.`;
}

/** The short line a rule kind has under the verdict, or null. Only the offsetting pair has one. */
export function kindLine(rule: Rule): string | null {
  const spec = rule.spec;
  return spec.kind === 'unchanged' && spec.pattern === 'offsettingPair'
    ? 'A refund that is rebooked should leave the result where it was.'
    : null;
}

export function verdictOf(
  model: WorkbookModel,
  entries: readonly RuleEntry[],
  index: CellIndex,
  fmt: NumberFormatSource,
): Verdict {
  const brokenEntries = entries.filter((e) => e.result !== null && e.result.status === 'broken');
  const n = entries.length;
  const headline = `${brokenEntries.length} of ${n} ${n === 1 ? 'rule' : 'rules'} broke.`;
  const first = brokenEntries[0];
  let means: string | null = null;
  let small: string | null = null;
  let line: string | null = null;
  if (first !== undefined) {
    line = kindLine(first.rule);
    const resolved = validateBinding(first.rule.spec, index);
    const view = detailView(first.rule, first.result, resolved.ok ? resolved.binding : undefined, fmt);
    means = meansSentence(first.rule, first.result, view, model);
    small = view === null ? null : view.heading;
  }
  return { headline, means, small, line, sentence: means === null ? headline : `${headline} ${means}` };
}
