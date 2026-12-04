// The Finding_Detail, Step 3 (spec 3, Requirement 13; spec cold-read-design, Requirement 34,
// criteria 7 and 12 to 15). Parts in order: "Back to findings" as a text button, the "Broken" pill and
// the ref chip with "Broken at {Cell_Label}" as the one accessible text, the means sentence, the
// Rule_Sentence as the h1 in the small muted style, the Why_Line, the expected, actual and Off_By
// figures, the Compare_Row (the Before and After cards), then a second card with the sheet preview, the
// Breaking_Input rows, the foot with the Heat_Button "Copy the breaking input", the not-a-proof
// sentence and the Tried_Strip. It moves focus to its heading on mount. The clipboard is written only
// on the press, through `writeText` (by default `writeClipboard`, the one module that names the browser
// clipboard).

import { useEffect, useRef, useState } from 'react';
import type { DetailView } from '../../rules/view/detailView';
import { writeClipboard } from '../clipboard/copyText';
import { CompareRow } from '../parts/CompareRow';
import { CopyBlock } from '../parts/CopyBlock';
import { FigureLabel } from '../parts/FigureLabel';
import { FileLine } from '../parts/FileLine';
import { GhostMarker } from '../parts/GhostMarker';
import { HeatButton } from '../parts/HeatButton';
import { RefText } from '../parts/RefText';
import { SheetPreview } from '../parts/SheetPreview';
import { TriedStrip } from '../parts/TriedStrip';
import { TOAST_TEXT, Toast } from './Toast';
import type { ToastState } from './Toast';

export const COPY_FOOT_LINE = 'Paste it into the sheet to see the break yourself.';

export interface FindingDetailProps {
  detail: DetailView;
  onBack(): void;
  /** The means sentence of the finding (Requirement 34, criterion 1), the lead. When null the Why_Line leads. */
  means?: string | null;
  /** Writes the text to the clipboard and says whether it worked. Defaults to `writeClipboard`. */
  writeText?: (text: string) => Promise<boolean>;
}

function CopyIcon(): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </svg>
  );
}

export function FindingDetail({ detail, onBack, means = null, writeText = writeClipboard }: FindingDetailProps): React.JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [fallback, setFallback] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const onCopy = (): void => {
    void writeText(detail.copyText).then((ok) => {
      if (!alive.current) return;
      setFallback(!ok);
      setToast((old) => ({ text: ok ? TOAST_TEXT.copied : TOAST_TEXT.copyFailed, id: (old?.id ?? 0) + 1 }));
    });
  };

  // The lead is the means sentence. When there is none, the Why_Line leads and is not repeated below.
  const lead = means ?? detail.why;
  return (
    <div className="screen-detail">
      <div className="screen-card detail-summary-card">
        <div className="detail-top">
          <button type="button" className="link-button detail-back" onClick={onBack}>
            Back to findings
          </button>
        </div>
        <p className="detail-broken-at">
          <span className="detail-broken-pill">
            <GhostMarker name="Broken cell" size="inline" />
            <span aria-hidden="true">Broken</span>
          </span>
          <span className="detail-ref-chip" aria-hidden="true" data-workbook>
            {detail.brokenAt.replace(/^Broken at /, '')}
          </span>
          {/* The one accessible text, and the text that tests and the browser tests read. */}
          <span className="detail-broken-text" data-workbook>{detail.brokenAt}</span>
        </p>
        {lead === null ? null : (
          <p className="detail-means" data-workbook>
            <RefText text={lead} />
          </p>
        )}
        <h1 ref={heading} tabIndex={-1} className="detail-rq" data-workbook>
          <RefText text={detail.heading} />
        </h1>
        <FileLine />
        {detail.why === null || means === null ? null : (
          <p className="detail-why" data-workbook>
            {detail.why}
          </p>
        )}
        <dl className="detail-figures">
          <div className="detail-figure">
            <dt>
              <FigureLabel label={detail.expectedLabel} />
            </dt>
            <dd data-workbook>{detail.expected}</dd>
          </div>
          <div className="detail-figure detail-figure-actual">
            <dt>
              <FigureLabel label={detail.actualLabel} />
            </dt>
            <dd data-workbook>{detail.actual}</dd>
          </div>
          {detail.offBy === null ? null : (
            <div className="detail-figure detail-figure-off">
              <dt>Off by</dt>
              <dd data-workbook>{detail.offBy}</dd>
            </div>
          )}
        </dl>
        <CompareRow before={detail.compare.before} after={detail.compare.after} />
      </div>
      <div className="screen-card detail-input-card">
        <SheetPreview detail={detail} />
        <div className="detail-breaking-input">
          <h2 className="detail-subheading">Breaking input</h2>
          <ul className="inputs">
            {detail.inputRows.map((row, index) => (
              <li key={index} className="breaking-input-line" data-workbook>
                <span className="bi-cell">
                  <span className="ref">{row.cell}</span>
                  {row.role === null ? null : <span className="role">{row.role}</span>}
                </span>
                <span className="bi-value">{row.value}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="foot detail-actions actions-row">
          <span className="why">{COPY_FOOT_LINE}</span>
          <span className="btns">
            <HeatButton label="Copy the breaking input" onClick={onCopy} icon={<CopyIcon />} />
          </span>
        </div>
        {detail.narrowingNote === null ? null : <p className="detail-narrowing-note">{detail.narrowingNote}</p>}
        <p className="detail-not-proof">{detail.notAProof}</p>
        <TriedStrip view={detail.tried} />
      </div>
      {/* Mounted only while a toast shows, so the page has no empty extra status node. */}
      {toast === null ? null : <Toast message={toast.text} id={toast.id} onDismiss={() => setToast(null)} />}
      <CopyBlock text={detail.copyText} fallback={fallback} />
    </div>
  );
}
