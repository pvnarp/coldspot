// The Footer_Credit (spec 3, Requirement 1, criterion 7): fixed plain text on every Screen. No link,
// image or script.

export const FOOTER_CREDIT_TEXT =
  'Coldspot is open source under GPLv3. Built by Pavan Aripakula for Kiroween 2026 with Kiro. Sample sheets are invented test material.';

export function FooterCredit(): React.JSX.Element {
  return <footer className="footer-credit">{FOOTER_CREDIT_TEXT}</footer>;
}
