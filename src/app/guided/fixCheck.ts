// What the Fix_Screen checks for a draft (spec 3, task 10.3; Requirement 7, criteria 10 and 12). The
// check is spec 2's `validateBinding`: this file only builds the spec the draft stands for and calls
// it, so the page and the Fix_Screen hold no rule of their own about which cells are valid. A rule
// that is being changed keeps the list entries its template card cannot show, merged before the
// check, so a failure of the whole rule is found (PR #91 behaviour of the Say_Screen). Pure.

import { validateBinding } from '../../rules/binding/validate';
import type { BindingIssue } from '../../rules/binding/validate';
import type { CellIndex } from '../../rules/cellIndex';
import type { RuleSpec } from '../../rules/types';
import type { RangeField } from '../parts/RangeFields';
import type { FixDraft } from './navState';
import { buildSpec, isTemplateId, keepListEntries } from './templates';

/** A rule parameter whose slot has another id in the templates: the refund amounts are the range of the refund slot. */
export const PARAMETER_SLOTS: Readonly<Record<string, string>> = { refundAmount: 'refund' };

/**
 * The spec the draft stands for, or null when its template id names no template (a bug). `original`
 * is the spec of the rule being changed, or undefined for a new rule.
 */
export function specOfDraft(draft: FixDraft, original: RuleSpec | undefined): RuleSpec | null {
  if (!isTemplateId(draft.templateId)) return null;
  const built = buildSpec(draft.templateId, draft.slots);
  return original === undefined ? built : keepListEntries(original, built);
}

const BOUND_SLOTS: ReadonlySet<string> = new Set(['lower', 'upper']);
const RANGE_KEYS: ReadonlyArray<readonly [RangeField, string]> = [
  ['from', 'min'],
  ['to', 'max'],
  ['step', 'step'],
];
const BLANK_NUMBER = 'The value left blank';

// The same reading of a number as `buildSpec`: blank is not a number, anything else goes through Number.
const isUsableNumber = (text: string): boolean => text.trim() !== '' && Number.isFinite(Number(text));

const slotIdOf = (parameter: string): string =>
  Object.prototype.hasOwnProperty.call(PARAMETER_SLOTS, parameter) ? (PARAMETER_SLOTS[parameter] ?? parameter) : parameter;

/**
 * The issues with each subject that came from a number put back to the text as typed (Requirement 7,
 * criterion 2). `buildSpec` turns text into a number before spec 2 checks it, so a Bounds number that
 * is not a number reaches the check as NaN, and a Probe_Range field names its cell. The reasons and
 * the order are spec 2's and are not touched.
 */
export function presentedIssues(issues: BindingIssue[], slots: Readonly<Record<string, string>>): BindingIssue[] {
  return issues.map((issue) => {
    const first = issue.reasons[0];
    const slotId = slotIdOf(issue.parameter);
    if (BOUND_SLOTS.has(issue.parameter) && (first === 'non_finite_number' || first === 'lower_above_upper')) {
      const typed = (slots[issue.parameter] ?? '').trim();
      return { ...issue, subject: typed === '' ? BLANK_NUMBER : typed };
    }
    if (first === 'non_finite_number' && !BOUND_SLOTS.has(issue.parameter)) {
      for (const [, key] of RANGE_KEYS) {
        const typed = (slots[`${slotId}.${key}`] ?? '').trim();
        if (typed !== '' && !isUsableNumber(typed)) return { ...issue, subject: typed };
      }
    }
    return issue;
  });
}

const FAULT_FIELDS: Readonly<Partial<Record<BindingIssue['reasons'][number], readonly RangeField[]>>> = {
  min_above_max: ['from', 'to'],
  resolution_not_positive: ['step'],
  negative_refund_amount: ['from'],
  probe_range_missing: ['from', 'to', 'step'],
};

/**
 * For each range slot (`{id}.range`) with an issue, the from, to and step fields the issue names
 * (Requirement 7, criterion 9), so only those are marked. A non finite number names the fields whose
 * text is not a number. Spec 2 judged the issue: this only says where it sits on the line.
 */
export function rangeFaultsOf(
  issues: readonly BindingIssue[],
  slots: Readonly<Record<string, string>>,
): Record<string, RangeField[]> {
  const out: Record<string, RangeField[]> = {};
  for (const issue of issues) {
    const slotId = slotIdOf(issue.parameter);
    const found = new Set<RangeField>(out[`${slotId}.range`] ?? []);
    let onRange = false;
    for (const reason of issue.reasons) {
      const fixed = FAULT_FIELDS[reason];
      if (fixed !== undefined) {
        onRange = true;
        fixed.forEach((f) => found.add(f));
      } else if (reason === 'non_finite_number' && !BOUND_SLOTS.has(issue.parameter)) {
        onRange = true;
        for (const [field, key] of RANGE_KEYS) if (!isUsableNumber(slots[`${slotId}.${key}`] ?? '')) found.add(field);
      }
    }
    if (onRange) out[`${slotId}.range`] = RANGE_KEYS.map(([f]) => f).filter((f) => found.has(f));
  }
  return out;
}

/** The problems spec 2 finds in the draft as it stands. None for an id that names no template. */
export function issuesOfDraft(draft: FixDraft, original: RuleSpec | undefined, index: CellIndex): BindingIssue[] {
  const spec = specOfDraft(draft, original);
  if (spec === null) return [];
  const result = validateBinding(spec, index);
  return result.ok ? [] : result.issues;
}
