// The Fix_Screen, Step 2 (spec 3, design "Step 2" and "Rule edit", Requirement 7). It shows the
// heading, one Fix_Hint with its Suggested_Fix for each problem, and the template form as the user
// typed it. It adds no validation of its own: the caller runs spec 2's `validateBinding` on every
// edit and passes the hints (Requirement 7, criteria 10 and 12). The one Heat_Button, "Add rule", is
// enabled when no hint is left. Differences from the design's props: `sheets` (for the form's sheet
// choice) and `onBack`, which the design lists, is a plain button here.

import { useEffect, useRef } from 'react';
import type { RuleSpec } from '../../rules/types';
import type { FixHint } from '../../rules/view/fixHints';
import type { FixDraft } from '../guided/navState';
import { buildSpec, isTemplateId, templateOf } from '../guided/templates';
import { FileLine } from '../parts/FileLine';
import { HeatButton } from '../parts/HeatButton';
import type { RangeField } from '../parts/RangeFields';
import { RuleTemplate } from './RuleTemplate';

export interface FixScreenProps {
  draft: FixDraft;
  sheets: string[];
  hints: FixHint[];
  /**
   * The text the user typed that each hint names (the issue subject), one for each hint in order. Only that
   * text is marked as Workbook_Data; the rest of the hint is fixed copy. Without it the whole hint is marked.
   */
  subjects?: readonly string[];
  /** The fields of each `{id}.range` slot at fault. Without it, a range slot at fault marks all three fields. */
  fields?: Readonly<Record<string, readonly RangeField[]>>;
  onEdit(draft: FixDraft): void;
  onAdd(spec: RuleSpec): void;
  onBack(): void;
}

const hintId = (i: number): string => `fix-hint-${i}`;

// The hint as three parts: fixed copy, the typed text, fixed copy. Without a subject the whole hint is
// the data. A subject the hint does not hold as written (a sheet name read out of a cell label) leaves
// the whole hint as fixed copy.
function hintParts(hint: string, subject: string | undefined): { before: string; data: string; after: string } {
  if (subject === undefined) return { before: '', data: hint, after: '' };
  const at = subject === '' ? -1 : hint.indexOf(subject);
  if (at < 0) return { before: hint, data: '', after: '' };
  return { before: hint.slice(0, at), data: subject, after: hint.slice(at + subject.length) };
}

export function FixScreen({ draft, sheets, hints, subjects, fields, onEdit, onAdd, onBack }: FixScreenProps): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null);

  // The focus goes to the first slot or field at fault when the Screen is shown (Requirement 7,
  // criterion 9). The frame leaves the focus alone on this Screen. With nothing at fault it goes to the heading.
  useEffect(() => {
    const first = root.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? null;
    const target = first ?? root.current?.querySelector<HTMLElement>('h1') ?? null;
    if (target === null) return;
    if (!target.hasAttribute('tabindex') && target.tagName === 'H1') target.setAttribute('tabindex', '-1');
    target.focus();
  }, []);

  const describedBy: Record<string, string> = {};
  hints.forEach((hint, i) => {
    const now = describedBy[hint.slotId];
    describedBy[hint.slotId] = now === undefined ? hintId(i) : `${now} ${hintId(i)}`;
  });

  // One line per problem (E2): the hint, then its fix. A hint of a range sits under its fields as the
  // Mock's `.err` line; every other hint sits under the sentence as a `.hint.warn` line (E1).
  const line = (hint: FixHint, i: number): React.JSX.Element => {
    const parts = hintParts(hint.hint, subjects === undefined ? undefined : subjects[i]);
    return (
      <>
        <span className="fix-hint-text">
          {parts.before}
          {parts.data === '' ? null : <span data-workbook>{parts.data}</span>}
          {parts.after}
        </span>{' '}
        <span className="fix-hint-fix">{hint.fix}</span>
      </>
    );
  };
  // A hint of a range the card draws goes under its fields; any other hint, also one whose slot the
  // card does not draw, goes under the sentence, so no hint is ever dropped.
  const probeIds = isTemplateId(draft.templateId) ? templateOf(draft.templateId).probes.map((p) => `${p.id}.range`) : [];
  const isRange = (hint: FixHint): boolean => probeIds.includes(hint.slotId);
  const sentenceHints = hints.map((hint, i) => ({ hint, i })).filter(({ hint }) => !isRange(hint));
  const rangeErrors: Record<string, React.ReactNode> = {};
  hints.forEach((hint, i) => {
    if (!isRange(hint)) return;
    rangeErrors[hint.slotId] = (
      <>
        {rangeErrors[hint.slotId]}
        <span id={hintId(i)} className="fix-hint err">
          {line(hint, i)}
        </span>
      </>
    );
  });
  const why =
    hints.length === 0
      ? null
      : hints.length === 1
        ? 'Fix the marked part to check this rule.'
        : `Fix the ${hints.length} marked parts to check this rule.`;

  return (
    <div className="screen-fix" ref={root}>
      <h1>This rule needs a fix</h1>
      <FileLine />
      {isTemplateId(draft.templateId) ? (
        <RuleTemplate
          template={templateOf(draft.templateId)}
          sheets={sheets}
          shown
          initialSlots={draft.slots}
          fix={{
            describedBy,
            ...(fields === undefined ? {} : { fields }),
            onEdit: (slots) => onEdit({ ...draft, slots }),
            hints:
              sentenceHints.length === 0 ? undefined : (
                <ul className="fix-hints">
                  {sentenceHints.map(({ hint, i }) => (
                    <li key={hintId(i)} id={hintId(i)} className="fix-hint hint warn">
                      {line(hint, i)}
                    </li>
                  ))}
                </ul>
              ),
            rangeErrors,
            why,
          }}
          onSubmit={() => undefined}
          footer={
            <HeatButton
              label="Add rule"
              disabled={hints.length > 0}
              onClick={() => {
                if (isTemplateId(draft.templateId)) onAdd(buildSpec(draft.templateId, draft.slots));
              }}
            />
          }
        />
      ) : (
        <>
          <ul className="fix-hints">
            {hints.map((hint, i) => (
              <li key={hintId(i)} id={hintId(i)} className="fix-hint hint warn">
                {line(hint, i)}
              </li>
            ))}
          </ul>
          <HeatButton label="Add rule" disabled onClick={() => undefined} />
        </>
      )}
      <button type="button" className="fix-back btn text" onClick={onBack}>
        Back to the rules
      </button>
    </div>
  );
}
