// The Footer_Credit (spec 3, Requirement 1, criterion 7; spec cold-read-design, Requirement 34,
// criterion 19), as the Mock's `.appfoot`: a credit row with a logo slot and "Built with Kiro", then
// "Source on GitHub" and a "Runs in your browser" pill; under it the app's own sentence as a second,
// smaller line. The two links are plain anchors that start no request on load. No image or script.

import { KIRO_URL, SOURCE_URL } from '../guided/siteConfig';

export const FOOTER_CREDIT_TEXT =
  'Coldspot is open source under GPLv3. Built by Pavan Aripakula for Kiroween 2026. Sample sheets are invented test material.';

export function FooterCredit(): React.JSX.Element {
  return (
    <footer className="footer-credit appfoot">
      <div className="appfoot-row">
        <span className="credit">
          <span className="logo-slot" aria-hidden="true" />
          <span>
            Built with{' '}
            <a href={KIRO_URL} target="_blank" rel="noopener noreferrer">
              Kiro
            </a>
          </span>
        </span>
        <span className="links">
          <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
            Source on GitHub
          </a>
          <span className="runs-pill">Runs in your browser</span>
        </span>
      </div>
      <p className="appfoot-fine">{FOOTER_CREDIT_TEXT}</p>
    </footer>
  );
}
