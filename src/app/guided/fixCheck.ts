// What the Fix_Screen checks for a draft (spec 3, task 10.3; Requirement 7, criteria 10 and 12). The
// check is spec 2's `validateBinding`: this file only builds the spec the draft stands for and calls
// it, so the page and the Fix_Screen hold no rule of their own about which cells are valid. A rule
// that is being changed keeps the list entries its template card cannot show, merged before the
// check, so a failure of the whole rule is found (PR #91 behaviour of the Say_Screen). Pure.

import { validateBinding } from '../../rules/binding/validate';
import type { BindingIssue } from '../../rules/binding/validate';
import type { CellIndex } from '../../rules/cellIndex';
import type { RuleSpec } from '../../rules/types';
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

/** The problems spec 2 finds in the draft as it stands. None for an id that names no template. */
export function issuesOfDraft(draft: FixDraft, original: RuleSpec | undefined, index: CellIndex): BindingIssue[] {
  const spec = specOfDraft(draft, original);
  if (spec === null) return [];
  const result = validateBinding(spec, index);
  return result.ok ? [] : result.issues;
}
