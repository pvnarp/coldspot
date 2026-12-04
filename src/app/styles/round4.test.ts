// Spec cold-read-design, Requirement 33 (task group 21): the round 4 rules in the stylesheets.
// Limit: a text scan of the CSS, not what a browser paints. The browser checks are in
// e2e-guided/round4.spec.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const screens = readFileSync(`${HERE}coldScreens.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = readFileSync(`${HERE}tokens.css`, 'utf8');
const phone = screens.slice(screens.lastIndexOf('@media (max-width: 640px)'));

function blocks(text: string, selector: string): string {
  const found: string[] = [];
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if ((match[1] ?? '').split(',').some((part) => part.trim().endsWith(selector))) found.push(match[2] ?? '');
  }
  expect(found.length, selector).toBeGreaterThan(0);
  return found.join('\n');
}

describe('round 4 styles', () => {
  it('A2: a heading that the app focuses draws no ring, and no control loses its ring', () => {
    expect(blocks(screens, 'h1[tabindex="-1"]:focus')).toContain('outline-color: transparent');
    expect(blocks(screens, 'h1[tabindex="-1"]:focus-visible')).toContain('outline-color: transparent');
    for (const m of screens.matchAll(/([^{}]+)\{[^{}]*outline-color: transparent[^{}]*\}/g)) {
      for (const part of (m[1] ?? '').split(',')) expect(part.trim()).toMatch(/^h1\[tabindex="-1"\]:focus(-visible)?$/);
    }
  });

  it('B1: the Landing drop zone is centred with a 40px icon tile and a 15px bold title', () => {
    expect(blocks(screens, '.drop-zone-landing')).toContain('justify-items: center');
    expect(blocks(screens, '.drop-zone-landing .ico')).toContain('width: 40px');
    const title = blocks(screens, '.drop-zone-landing .drop-zone-text');
    expect(title).toContain('font-size: var(--fs-15)');
    expect(title).toContain('font-weight: 700');
  });

  it('C1 and C3: the problem panel, its tiles and the said box', () => {
    expect(blocks(screens, '.file-problem.problem')).toContain('grid-template-columns: auto minmax(0, 1fr)');
    expect(blocks(screens, '.problem .pi::before')).toContain('content: "!"');
    expect(blocks(screens, '.problem.info .pi::before')).toContain('content: "i"');
    // Sans, not the Mock's mono: e2e/sample-and-responsiveness.spec.ts allows no font request after a
    // sample is chosen, and a first use of mono on a file problem fetches a font file.
    expect(blocks(screens, '.problem .said')).not.toContain('font-family');
  });

  it('D1: the tiles, the pressed tile and one shown card at every width', () => {
    expect(blocks(screens, '.tpl[aria-pressed="true"]')).toContain('border-color: var(--cold)');
    const hidden = blocks(screens, '.screen-say .template-card[data-shown="false"]');
    expect(hidden).toContain('display: none');
    expect(phone).toMatch(/\.screen-say \.tpls\.template-picker \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });

  it('D2: slot chips with a caret, white fill and the chip line', () => {
    expect(blocks(screens, '.template-sentence-parts.sentence')).toContain('line-height: 2.3');
    expect(blocks(screens, '.slotw::after')).toContain('border-top-color: var(--cold)');
    const chip = blocks(screens, '.flow .slotw input');
    expect(chip).toContain('background: var(--surface)');
    expect(chip).toContain('border: 1.5px solid var(--chip-line)');
    expect(chip).toContain('width: 12ch');
  });

  it('D3: three range columns on desktop and one on a phone', () => {
    expect(blocks(screens, '.fr.three')).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))');
    expect(phone).toMatch(/\.fr\.three \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });

  it('E1: warning lines, error lines and a disabled heat button in the foot', () => {
    expect(blocks(screens, '.hint.warn')).toContain('color: var(--broken-ink)');
    expect(blocks(screens, '.err::before')).toContain('content: "!"');
    const disabled = blocks(screens, '.foot .heat-button:disabled');
    expect(disabled).toContain('background: var(--disabled-bg)');
    expect(disabled).toContain('cursor: not-allowed');
  });

  it('J7: on a phone the current step fills the row and a done step is translucent', () => {
    expect(phone).toMatch(/\.cold-band \.step-item\.step-current \.step-button,[^{]*\{[^}]*width: 100%/);
    expect(phone).toMatch(/\.cold-band \.step-done:not\(\.step-current\) \.step-button,[^{]*\{[^}]*background: var\(--band-done-tile\)/);
    expect(tokens).toMatch(/--band-done-tile:\s*rgba\(255,255,255,\.08\);/);
  });
});
