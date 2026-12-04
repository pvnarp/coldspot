// The draft that "Fix this rule" on the Overview opens the Say_Screen with (task 13.10): the rule's own
// values in its template form. A sheet the workbook lacks is left out, so the form falls back to its
// first sheet instead of showing a name the workbook does not have.

import type { RuleSpec } from '../../rules/types';
import type { FixDraft } from './navState';
import { slotsFromSpec } from './templates';

export function draftForRule(spec: RuleSpec, id: number, sheetNames: readonly string[]): FixDraft {
  const { templateId, slots: all } = slotsFromSpec(spec);
  const slots = Object.fromEntries(
    Object.entries(all).filter(([key, value]) => !key.endsWith('.sheet') || sheetNames.includes(value)),
  );
  return { templateId, slots, editing: id };
}
