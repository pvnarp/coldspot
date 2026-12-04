// Spec cold-read-design, Requirement 34 (task group 22): the round 4 rules of the results, detail,
// checking, all clear and shell screens in the stylesheets. Limit: a text scan of the CSS, not what a
// browser paints. The browser checks are in e2e-guided/round4b.spec.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const screens = readFileSync(`${HERE}coldScreens.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = readFileSync(`${HERE}tokens.css`, 'utf8');
const phoneStart = screens.search(/@media \(max-width: 640px\) \{\s*\.vswitch/);
const phone = phoneStart < 0 ? '' : screens.slice(phoneStart);

function blocks(text: string, selector: string): string {
  const found: string[] = [];
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if ((match[1] ?? '').split(',').some((part) => part.trim().endsWith(selector))) found.push(match[2] ?? '');
  }
  expect(found.length, selector).toBeGreaterThan(0);
  return found.join('\n');
}

describe('round 4b styles', () => {
  it('has its own phone block, found for these checks', () => {
    expect(phoneStart).toBeGreaterThan(0);
  });

  it('G2: the view switch fills the card at phone width, in two equal halves', () => {
    expect(blocks(phone, '.vswitch')).toContain('width: 100%');
    expect(blocks(phone, '.vswitch .view-switch-button')).toContain('flex: 1 1 0');
  });

  it('G3: the count pills sit in the row of the first label, absolute on desktop and in the flow on a phone', () => {
    expect(blocks(screens, '.group-head > .count-pills')).toContain('position: absolute');
    expect(blocks(phone, '.screen-card-body .group-head > .count-pills')).toContain('position: static');
    expect(blocks(screens, '.group-head')).toContain('display: flex');
  });

  it('G4: two compare columns on a phone, with Off by below at the left', () => {
    expect(blocks(phone, '.screen-card .finding-figures')).toContain('repeat(2, minmax(0, 1fr))');
    expect(blocks(phone, '.screen-card .detail-figures')).toContain('repeat(2, minmax(0, 1fr))');
    expect(blocks(phone, '.screen-card .finding-figures > :nth-child(3)')).toContain('grid-column: 1');
  });

  it('G5: a ref chip is mono on the ref tokens', () => {
    const ref = blocks(screens, '.ref');
    expect(ref).toContain('font-family: var(--f-mono)');
    expect(ref).toContain('background: var(--ref-bg)');
    expect(ref).toContain('color: var(--ref-ink)');
  });

  it('G6: "See the details" stays in the header row, at the right', () => {
    const link = blocks(screens, '.screen-results .overview-rule-broken > .link-button');
    expect(link).toMatch(/grid-row: 1/);
    expect(link).toMatch(/justify-self: end/);
  });

  it('G8: a typed preview cell is --ink on the typed token', () => {
    const typed = screens.slice(screens.lastIndexOf('.sheet-preview td.in'));
    expect(typed.slice(0, typed.indexOf('}'))).toMatch(/background: var\(--preview-typed\);\s*color: var\(--ink\)/);
    expect(tokens).toMatch(/--preview-typed:\s*#fff4ec;/);
  });

  it('G9: the Fixed it? card has the tile at the left, and the phone button is left aligned', () => {
    expect(blocks(screens, '.recheck-row .ico')).toContain('width: 32px');
    expect(blocks(phone, '.app-page .recheck-row .drop-zone-button')).toContain('justify-self: start');
    expect(blocks(phone, '.app-page .recheck-row .drop-zone-button')).toContain('width: auto');
  });

  it('H1: the rule is the small muted h1, the means sentence is 20px', () => {
    const rq = blocks(screens, '.flow .detail-summary-card h1.detail-rq');
    expect(rq).toContain('font-size: var(--fs-13)');
    expect(rq).toContain('color: var(--ink-2)');
    expect(blocks(screens, '.flow .detail-summary-card .detail-means')).toContain('font-size: 1.25rem');
  });

  it('H2: the After value is mono and --broken, at 16.8px', () => {
    expect(blocks(screens, '.compare-watched dd')).toContain('font-size: 1.05rem');
    expect(blocks(screens, '.compare-side:last-child .compare-watched dd')).toContain('color: var(--broken)');
  });

  it('H3 and H4: the input rows split chip and value, and the copy row stacks on a phone', () => {
    expect(blocks(screens, '.breaking-input-line .bi-value')).toContain('margin-left: auto');
    expect(blocks(phone, '.foot.detail-actions')).toContain('flex-direction: column');
  });

  it('F1: the live region and the budget line are clipped, not removed; the hint has the frost dot', () => {
    expect(blocks(screens, '.screen-checking > .checking-progress-text')).toContain('clip-path: inset(50%)');
    expect(blocks(screens, '.screen-checking > .checking-budget')).toContain('clip-path: inset(50%)');
    expect(blocks(screens, '.checking-running::before')).toContain('background: var(--frost)');
  });

  it('F2: the count is mono, 24px and 600', () => {
    const n = blocks(screens, '.bignum > .n');
    expect(n).toContain('font-family: var(--f-mono)');
    expect(n).toContain('font-size: var(--fs-24)');
    expect(n).toContain('font-weight: 600');
  });

  it('A1 (round 5): the footer has links in the cold ink without underline, a 44px start button and a smaller fine print', () => {
    expect(blocks(screens, '.appfoot a')).toContain('text-decoration: none');
    expect(blocks(screens, '.appfoot a')).toContain('min-height: 44px');
    expect(blocks(screens, '.appfoot .appfoot-fine')).toContain('font-size: 0.6875rem');
  });

  it('A3: the file line has a green dot and a mono name, sans on Step 2, and an unlined Change', () => {
    expect(blocks(screens, '.flow .file-line::before')).toContain('background: var(--holds)');
    expect(blocks(screens, '.flow .file-line')).toContain('font-family: var(--f-mono)');
    expect(blocks(screens, '.flow .file-line.file-line-plain')).toContain('font-family: var(--f-sans)');
    expect(blocks(screens, '.flow .file-row .file-change')).toContain('text-decoration: none');
  });

  it('A4 and J8: the band buttons are stacked and full width on a phone', () => {
    expect(blocks(phone, '.band-cta')).toContain('flex-direction: column');
    expect(blocks(phone, '.band-cta .btn.onband')).toContain('width: 100%');
    expect(blocks(phone, '.band-cta .heat-button')).toContain('width: 100%');
  });

  it('J10: the toast is a dark pill', () => {
    const toast = blocks(screens, '.toast .toast-text');
    expect(toast).toContain('border-radius: var(--r-pill)');
    expect(toast).toContain('background: var(--ink)');
  });

  it('J6: the per-slot sheet select is hidden under 560px', () => {
    expect(screens).toContain('@media (max-width: 559px) {');
    expect(blocks(screens, '.flow .cell-slot select')).toContain('display: none');
  });
});
