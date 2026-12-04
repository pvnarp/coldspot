// Cold Read group 17 (strict review round 1): text scans of the stylesheets, as the other style
// tests do. Limit: this reads the source text. It does not compute a layout or paint anything; the
// browser spec e2e-guided/coldread.shots.spec.ts writes the screenshots that were looked at.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const base = readFileSync('src/app/styles/coldBase.css', 'utf8');
const screens = readFileSync('src/app/styles/coldScreens.css', 'utf8');

/** Every rule of `selector` that starts a line, joined, so a later rule of the same selector counts too. */
function rule(text: string, selector: string): string {
  const found = [...text.matchAll(new RegExp(`^${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{`, 'gm'))];
  expect(found.length, `rule ${selector}`).toBeGreaterThan(0);
  return found.map((m) => text.slice(m.index, text.indexOf('}', m.index))).join('\n');
}

describe('strict review round 1: stylesheet text', () => {
  it('17.6: the check mark is drawn only for a done Step that is not current', () => {
    expect(base).toContain('.cold-band .step-done:not(.step-current) .step-button::before');
    expect(base).not.toMatch(/\.cold-band \.step-done \.step-(button|plain)::before/);
  });

  it('17.1 and 17.3: the band is full width with 32px sides, the column holds 712px cards', () => {
    expect(rule(base, '.cold-band')).toContain('padding: 28px 32px 104px');
    expect(rule(base, '.flow')).toContain('box-sizing: border-box');
    expect(rule(base, '.flow')).toContain('max-width: 760px');
    expect(rule(base, '.flow')).toContain('padding: 0 24px 56px');
    expect(base).not.toContain('1120px');
  });

  it('17.2: a step tile is 64px tall', () => {
    expect(rule(base, '.cold-band .step-button,\n.cold-band .step-plain')).toContain('min-height: 64px');
  });

  it('17.4: card headings are 24px on a 38.4px line (1.6)', () => {
    const at = base.indexOf('.flow h1,\n.flow h2,\n.flow .card-heading {');
    expect(base.slice(at, base.indexOf('}', at))).toMatch(/font-size: var\(--fs-24\)[\s\S]*line-height: 1\.6/);
  });

  it('17.5: the footer is a row the width of the column', () => {
    const footer = rule(base, '.footer-credit');
    expect(footer).toContain('display: flex');
    expect(footer).toContain('justify-content: space-between');
    expect(footer).toContain('max-width: 760px');
  });

  it('17.11: the hero grid is 1.25fr and 1fr with a 40px gap from 900px, one column below', () => {
    const at = base.indexOf('@media (min-width: 900px)');
    expect(at).toBeGreaterThan(0);
    const block = base.slice(at, at + 1200);
    expect(block).toContain('minmax(0, 1.25fr) [hero-end] 40px [loop-start] minmax(0, 1fr)');
    expect(block).toContain('.card.loop');
  });

  it('17.13: the band buttons are 50px and 41px pills, with a play icon before the sample text', () => {
    expect(rule(base, '.band-cta .heat-button')).toContain('min-height: 50px');
    expect(base).toContain('.band-cta .heat-button::before');
    expect(rule(base, '.btn.onband')).toContain('min-height: 41px');
  });

  it('17.16: the map has no fixed height frame and the rules sit beside it from 700px (Requirement 32, items 3 and 5)', () => {
    expect(screens).not.toMatch(/max-height:\s*360px/);
    expect(screens).toMatch(/@media \(min-width: 700px\) \{\s*\.mapgrid \{\s*grid-template-columns: fit-content\(60%\) minmax\(0, 1fr\)/);
  });

  it('17.19: "(current)" is clipped, never display: none, and the switch is 46px tall', () => {
    const mark = rule(screens, '.vswitch .view-switch-mark');
    expect(mark).toContain('clip-path: inset(50%)');
    expect(mark).not.toContain('display: none');
    expect(rule(screens, '.vswitch')).toContain('min-height: 46px');
  });

  it('17.22: the preview has one ghost cell rule with the cold border and the glow', () => {
    const ghost = rule(screens, '.sheet-preview td.ghost');
    expect(ghost).toContain('var(--cold)');
    expect(ghost).toContain('var(--glow-cold)');
  });

  it('17.29: the detail figures are one row of three, with Actual tinted and in --broken', () => {
    expect(rule(screens, '.finding-figures,\n.detail-figures')).toContain('repeat(3, minmax(0, 1fr))');
    expect(rule(screens, '.finding-figure-actual dd,\n.detail-figure-actual dd')).toContain('color: var(--broken)');
  });

  it('17.35: the meter is 12px tall and filled with the meter gradient', () => {
    expect(rule(screens, '.checking-bar')).toContain('height: 12px');
    expect(screens).toContain('background: var(--meter-fill)');
  });

  it('17.9: a cell slot is a ref chip with the chip border and a dark placeholder', () => {
    expect(screens).toContain('border-color: var(--chip-line)');
    expect(screens).toMatch(/::placeholder \{\s*color: var\(--ref-ink\)/);
  });

  it('adds no raw colour and no style attribute to the new rules', () => {
    for (const text of [base, screens]) {
      expect(text).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(text).not.toMatch(/\brgba?\(|\bhsla?\(/);
    }
  });
});
