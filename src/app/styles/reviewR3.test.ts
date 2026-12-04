// Cold Read group 19 (deep review round 3): text scans of the stylesheets, as the other style tests
// do. Limit: this reads the source text. It does not compute a layout or paint anything; the browser
// spec e2e-guided/reviewR3.recheck.spec.ts measures the recheck card in Chromium.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string): string => readFileSync(`src/app/styles/${name}`, 'utf8');
const base = read('coldBase.css');
const screens = read('coldScreens.css');
const ALL = ['tokens.css', 'layout.css', 'screens.css', 'guided.css', 'coldBase.css', 'coldScreens.css'].map(read);

/** The declaration blocks whose selector text (before the brace) contains `selector`, joined. */
function blocks(text: string, selector: string): string {
  const found: string[] = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of text.matchAll(pattern)) {
    const selectors = (match[1] ?? '').split(',').map((part) => part.trim());
    if (selectors.some((part) => part.endsWith(selector))) found.push(match[2] ?? '');
  }
  expect(found.length, selector).toBeGreaterThan(0);
  return found.join('\n');
}

describe('review round 3: finding 1, placeholders and invalid fields', () => {
  it('19.1: a placeholder is drawn in --ink-2, lighter than the typed --ref-ink, on all three field kinds', () => {
    for (const selector of [
      '.flow .cell-slot input::placeholder',
      '.flow .template-sentence-parts > span > input::placeholder',
      '.flow .range-fields input::placeholder',
    ]) {
      const last = blocks(screens, selector).trim().split('\n').join(' ');
      expect(last, selector).toContain('color: var(--ink-2)');
      expect(last, selector).toContain('opacity: 1');
    }
  });

  it('19.1: an invalid field has the --broken border and the --bad-bg wash, with more weight than the chip rule', () => {
    for (const selector of [
      '.flow .cell-slot input[aria-invalid="true"]',
      '.flow .template-sentence-parts > span > input[aria-invalid="true"]',
      '.flow .range-fields input[aria-invalid="true"]',
    ]) {
      const body = blocks(screens, selector);
      expect(body, selector).toContain('border-color: var(--broken)');
      expect(body, selector).toContain('background: var(--bad-bg)');
    }
  });
});

describe('review round 3: finding 2, the recheck card', () => {
  it('19.2: the card is a grid of icon, text and button, and the zone lays its parts into it', () => {
    expect(blocks(screens, '.recheck-row')).toContain('grid-template-columns: 40px minmax(0, 1fr) auto');
    expect(blocks(screens, '.recheck-row .drop-zone-recheck')).toContain('display: contents');
    expect(blocks(screens, '.recheck-row .drop-zone-button')).toContain('grid-column: 3');
  });

  it('19.2: at phone width the card is two columns and the quiet button runs the full width', () => {
    const phone = screens.slice(screens.lastIndexOf('@media (max-width: 640px)'));
    expect(phone).toMatch(/\.recheck-row \{[^}]*grid-template-columns: 40px minmax\(0, 1fr\)/);
    expect(phone).toMatch(/\.recheck-row \.drop-zone-button \{[^}]*grid-column: 1 \/ -1/);
  });

  it('19.2: the zone sentence and size limit are clipped, not removed, so assistive technology keeps them', () => {
    const body = blocks(screens, '.recheck-row .drop-zone-limit');
    expect(body).toContain('clip-path: inset(50%)');
    expect(body).not.toContain('display: none');
  });
});

describe('review round 3: finding 3, fonts and the band row', () => {
  it('19.3: buttons, inputs, selects and textareas inherit the page font', () => {
    expect(base).toMatch(/button,\s*input,\s*select,\s*textarea\s*\{\s*font: inherit;\s*\}/);
  });

  it('19.3: "Use my own workbook" has the Mock padding and shares the centre line of the band row', () => {
    expect(blocks(base, '.btn.onband')).toContain('padding: 9px 16px');
    expect(blocks(base, '.band-cta')).toContain('align-items: center');
    expect(blocks(screens, '.band-cta .btn.onband')).toContain('align-self: center');
  });
});

describe('review round 3: finding 4, the ink colour', () => {
  it('19.4: the old text colour #1f2328 is written once, in the pinned --color-text token', () => {
    const hits = ALL.join('\n').match(/#1f2328/gi) ?? [];
    expect(hits).toHaveLength(1);
    expect(read('tokens.css')).toContain('--color-text: #1f2328');
  });

  it('19.4: only the ghost tile body still uses --color-text as a colour', () => {
    const users: string[] = [];
    for (const [index, text] of ALL.entries()) {
      for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (/(?:^|[;\s])color:\s*var\(--color-text\)/.test(match[2] ?? '')) users.push(`${String(index)}:${(match[1] ?? '').trim()}`);
      }
    }
    expect(users).toHaveLength(1);
    expect(users[0]).toContain('.ghost-tile');
  });

  it('19.4: the body and the loop card heading use the Mock colours', () => {
    expect(blocks(read('layout.css'), 'body')).toContain('color: var(--ink)');
    const heading = blocks(base, '.card.loop .card-heading');
    expect(heading).toContain('color: var(--ink-2)');
    expect(heading).toContain('font-size: var(--fs-12)');
    expect(heading).toContain('letter-spacing: 0.08em');
  });
});

describe('review round 3: finding 5, the compare figures', () => {
  it('19.5: labels are 11.2px with 0.07em tracking, values are 18.4px, and the value is pinned to the bottom', () => {
    const label = blocks(screens, '.detail-figure dt');
    expect(label).toContain('font-size: 0.7rem');
    expect(label).toContain('letter-spacing: 0.07em');
    expect(blocks(screens, '.finding-figure dd')).toContain('font-size: 1.15rem');
    expect(blocks(screens, '.detail-figure dd')).toContain('font-size: 1.15rem');
    const box = blocks(screens, '.finding-figure');
    expect(box).toContain('grid-template-rows: 1fr auto');
    expect(blocks(screens, '.finding-figure dd')).toContain('align-self: end');
  });
});

describe('review round 3: findings 6 to 8, the detail header and the Findings card', () => {
  it('19.6: the detail header is a sans heat pill and a mono ref chip, and the lead is 20px', () => {
    const pill = blocks(screens, '.detail-broken-pill');
    expect(pill).toContain('background: var(--pill-broken)');
    expect(pill).toContain('font-family: var(--f-sans)');
    expect(blocks(screens, '.detail-ref-chip')).toContain('font-family: var(--f-mono)');
    expect(blocks(screens, '.detail-broken-text')).toContain('clip-path: inset(50%)');
    expect(screens.slice(screens.indexOf('Deep review round 3'))).toMatch(/\.detail-summary-card h1,\s*\.detail-why \{\s*font-size: 1\.25rem/);
  });

  it('19.7: each count pill takes the colours of its status, with the AA inks', () => {
    expect(blocks(screens, '.count-pill-broken')).toMatch(/background: var\(--broken-bg\);\s*color: var\(--broken-ink\)/);
    expect(blocks(screens, '.count-pill-holds')).toMatch(/background: var\(--holds-bg\);\s*color: var\(--holds-ink\)/);
    expect(blocks(screens, '.count-pill-cant-test')).toMatch(/background: var\(--cant-bg\);\s*color: var\(--cant-ink\)/);
  });

  it('19.7: on desktop the pills sit on the heading row of the card', () => {
    const body = blocks(screens, '.screen-card-body > .count-pills');
    expect(body).toContain('position: absolute');
    expect(body).toContain('right: 32px');
  });

  it('19.8: the prose line follows the compare row as a small muted line', () => {
    const tail = screens.slice(screens.indexOf('Deep review round 3'));
    expect(tail).toMatch(/\.overview-rule-broken > \.finding-evidence \{\s*grid-row: 3/);
    expect(tail).toMatch(/\.overview-rule-broken > \.overview-rule-why \{\s*grid-row: 4;\s*color: var\(--ink-2\);\s*font-size: var\(--fs-12\)/);
  });
});

describe('review round 3: findings 9 to 11 and 14 to 16', () => {
  it('19.9: Change and Remove sit side by side, and the picker has token rows and a cap legend', () => {
    const phone = screens.slice(screens.lastIndexOf('@media (max-width: 640px)'));
    expect(phone).toMatch(/\.say-rule \{[^}]*display: flex;[^}]*flex-wrap: wrap/);
    expect(phone).toMatch(/\.say-rule button \{[^}]*width: auto/);
    expect(blocks(screens, '.template-picker')).toContain('accent-color: var(--cold)');
    expect(blocks(screens, '.template-picker-option')).toMatch(/border-radius: var\(--r-inner\);\s*background: var\(--surface-2\)/);
    const legend = blocks(screens, '.template-picker legend');
    expect(legend).toContain('color: var(--ink-2)');
    expect(legend).toContain('text-transform: uppercase');
  });

  it('19.10: the Landing grid has no column gap, so its inset is the 16px column; cards run 12px from the edge', () => {
    expect(blocks(base, '.app-page:has(.screen-landing)')).toContain('column-gap: 0');
    const phone = base.slice(base.lastIndexOf('@media (max-width: 640px) {\n  .app-page:has(.screen-landing) {'));
    expect(phone).toContain('margin-inline: 12px');
    expect(phone).toContain('[full-start] 16px [content-start]');
  });

  // Edited for C1 (spec cold-read-design, Requirement 33): the owner's round 4 mock draws "Choose
  // another file" as the heat button of the `.problem` foot row, so the quiet rule of 19.11 is gone.
  it('19.11, replaced by C1: the Choose another file button of a bad-file message is not drawn quiet', () => {
    const quiet = [...screens.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) =>
      (m[1] ?? '').split(',').some((part) => part.trim().endsWith('.file-problem .heat-button')),
    );
    expect(quiet).toEqual([]);
    expect(blocks(screens, '.problem .problem-foot')).toContain('border-top: 0');
  });

  it('19.14: "See the details" has no underline until hover or focus', () => {
    expect(blocks(screens, '.screen-results .overview-rule-broken > .link-button')).toContain('text-decoration: none');
    expect(screens).toContain('.screen-results .overview-rule-broken > .link-button:hover');
  });

  it('19.15: step labels are 700 and a tile with no second line is 52px', () => {
    expect(blocks(screens, '.cold-band .step-button')).toContain('font-weight: 700');
    expect(blocks(screens, '.cold-band .step-item:not([data-line]) .step-button')).toContain('min-height: 52px');
  });

  it('19.16: the preview table scrolls inside its frame', () => {
    expect(blocks(screens, '.sheet-preview-frame')).toContain('overflow-x: auto');
    expect(blocks(screens, '.sheet-preview')).toContain('width: max-content');
  });
});
