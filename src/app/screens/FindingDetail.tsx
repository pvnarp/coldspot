// The Finding_Detail, Step 3 (spec 3, Requirement 13). It prints a `DetailView` in the order of
// criterion 1: the Rule_Sentence as the heading, "Broken at {Cell_Label}" with the Ghost_Marker, the
// Why_Line, the expected, actual and Off_By figures, the Compare_Row, the Breaking_Input with its
// Not_Narrowed_Note, the not-a-proof sentence, the Tried_Strip, the Heat_Button "Copy the breaking
// input" and the button "Back to findings". It moves focus to its heading on mount. The clipboard is
// written only on the press, through `writeText` (by default `writeClipboard`, the one module that
// names the browser clipboard).

import { useEffect, useRef, useState } from 'react';
import type { DetailView } from '../../rules/view/detailView';
import { writeClipboard } from '../clipboard/copyText';
import { CompareRow } from '../parts/CompareRow';
import { CopyBlock } from '../parts/CopyBlock';
import { FileLine } from '../parts/FileLine';
import { GhostMarker } from '../parts/GhostMarker';
import { HeatButton } from '../parts/HeatButton';
import { SheetPreview } from '../parts/SheetPreview';
import { TriedStrip } from '../parts/TriedStrip';
import { TOAST_TEXT, Toast } from './Toast';
import type { ToastState } from './Toast';

export interface FindingDetailProps {
  detail: DetailView;
  onBack(): void;
  /** Writes the text to the clipboard and says whether it worked. Defaults to `writeClipboard`. */
  writeText?: (text: string) => Promise<boolean>;
}

export function FindingDetail({ detail, onBack, writeText = writeClipboard }: FindingDetailProps): React.JSX.Element {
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

  return (
    <div className="screen-detail">
      <div className="screen-card detail-summary-card">
        <h1 ref={heading} tabIndex={-1} data-workbook>
          {detail.heading}
        </h1>
        <FileLine />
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
        {detail.why === null ? null : (
          <p className="detail-why" data-workbook>
            {detail.why}
          </p>
        )}
        <dl className="detail-figures">
          <div className="detail-figure">
            <dt>{detail.expectedLabel}</dt>
            <dd data-workbook>{detail.expected}</dd>
          </div>
          <div className="detail-figure detail-figure-actual">
            <dt>{detail.actualLabel}</dt>
            <dd data-workbook>{detail.actual}</dd>
          </div>
          {detail.offBy === null ? null : (
            <div className="detail-figure">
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
          <ul>
            {detail.inputs.map((line, index) => (
              <li key={index} className="breaking-input-line" data-workbook>
                {line}
              </li>
            ))}
          </ul>
          {detail.narrowingNote === null ? null : (
            <p className="detail-narrowing-note">{detail.narrowingNote}</p>
          )}
        </div>
        <p className="detail-not-proof">{detail.notAProof}</p>
        <TriedStrip view={detail.tried} />
        <div className="detail-actions actions-row">
          <HeatButton label="Copy the breaking input" onClick={onCopy} />
          <button type="button" className="detail-back" onClick={onBack}>
            Back to findings
          </button>
        </div>
      </div>
      {/* Mounted only while a toast shows, so the page has no empty extra status node. */}
      {toast === null ? null : <Toast message={toast.text} id={toast.id} onDismiss={() => setToast(null)} />}
      <CopyBlock text={detail.copyText} fallback={fallback} />
    </div>
  );
}
