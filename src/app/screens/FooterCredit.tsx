// The Footer_Credit (spec 3, Requirement 1, criterion 7; spec cold-read-design, Requirements 34
// (criterion 19) and 37), on every screen. Left: the ghost mark, the name and the tagline. Right: two
// links, "Start a check" (a button styled as a link that takes the same path as the Step 1 tracker
// button, so it needs `onStart`) and "Source on GitHub" (a plain anchor that starts no request on
// load). Under them a fine print row: where the sheet is processed, then the licence and credit
// sentence. The mark is the one inline svg of the header; there is no image, script or style attribute.

import { SOURCE_URL } from '../guided/siteConfig';
import { MarkIcon } from '../parts/MarkIcon';

export const FOOTER_TAGLINE = 'AI writes the sheet, Coldspot tests it.';

/** True of the code today; the evidence is in the report of IAC-739 and `src/security/*DataStaysInBrowser*`. */
export const FOOTER_PRIVACY_TEXT = 'Runs in your browser. Your sheet never leaves your device.';

export const FOOTER_CREDIT_TEXT =
  'Open source under GPLv3. Built by Pavan Aripakula for Kiroween 2026 with Kiro. Sample sheets are invented test material.';

export interface FooterCreditProps {
  /** Goes to the start page: the handler of the Step 1 tracker button. */
  onStart(): void;
}

export function FooterCredit({ onStart }: FooterCreditProps): React.JSX.Element {
  return (
    <footer className="footer-credit appfoot">
      <div className="appfoot-row">
        <div className="appfoot-brand">
          <span className="brand-mark">
            <MarkIcon />
          </span>
          <span className="appfoot-name">Coldspot</span>
          <span className="appfoot-tagline">{FOOTER_TAGLINE}</span>
        </div>
        <nav className="links" aria-label="Footer">
          <button type="button" className="foot-link" onClick={onStart}>
            Start a check
          </button>
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            Source on GitHub
          </a>
        </nav>
      </div>
      <div className="appfoot-fine">
        <p className="appfoot-privacy">{FOOTER_PRIVACY_TEXT}</p>
        <p className="appfoot-credit">{FOOTER_CREDIT_TEXT}</p>
      </div>
    </footer>
  );
}
