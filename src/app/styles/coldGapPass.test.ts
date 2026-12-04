import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Cold Read gap pass (task 16.3). Scans the text of coldBase.css and coldScreens.css. Limit: a text
// scan, not a painted measurement; the browser look is recorded by eye in docs/design/README.md.

const HERE = fileURLToPath(new URL('./', import.meta.url));
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const BASE = strip(readFileSync(`${HERE}coldBase.css`, 'utf8'));
const SCREENS = strip(readFileSync(`${HERE}coldScreens.css`, 'utf8'));

function block(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>]/g, '\\$&');
  const out = Array.from(css.matchAll(new RegExp(`(?:^|[}\\s,])${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, 'g'))).map((m) => m[1] ?? '');
  return out.join(';');
}

describe('the gap pass styles', () => {
  it('the View_Switch is an inline pill that does not stretch on desktop', () => {
    expect(block(BASE, '.flow .screen-overview > .vswitch')).toMatch(/align-self:\s*flex-start/);
    expect(block(BASE, '.flow .screen-results > .vswitch')).toMatch(/align-self:\s*flex-start/);
  });

  it('the Screen root of the Overview and Findings is no card, and .screen-card is', () => {
    expect(block(BASE, '.flow .screen-overview')).toMatch(/box-shadow:\s*none/);
    expect(block(BASE, '.screen-card')).toMatch(/box-shadow:\s*var\(--sh-2\)/);
  });

  it('the broken cell is the frost ghost cell, with a centred glow and no scale or offset (Requirement 32.4)', () => {
    const cell = block(SCREENS, '.map i.gh');
    expect(cell).toMatch(/background:\s*var\(--ghost-map-fill\)/);
    expect(cell).toMatch(/inset 0 0 0 2px var\(--frost\)/);
    expect(cell).toMatch(/var\(--map-glow\)/);
    expect(cell).not.toMatch(/scale\(|translate|drop-shadow/);
    expect(readFileSync(`${HERE}tokens.css`, 'utf8')).toMatch(/--map-glow:\s*0 0 \d+px \d+px rgba/);
  });

  it('the Checking count is regular weight and the meter fill is the gradient', () => {
    expect(block(SCREENS, '.checking-progress-text')).toMatch(/font-weight:\s*400/);
    expect(block(SCREENS, '.checking-bar::-webkit-progress-value')).toMatch(/background:\s*var\(--meter-fill\)/);
    expect(block(SCREENS, '.checking-bar::-moz-progress-bar')).toMatch(/background:\s*var\(--meter-fill\)/);
  });

  it('cell slots are compact chips at desktop width only, and the phone block keeps 16px fields', () => {
    const at = BASE.lastIndexOf('@media (min-width: 641px)');
    expect(at).toBeGreaterThan(-1);
    const chunk = BASE.slice(at, BASE.indexOf('@media (max-width: 640px)', at));
    expect(chunk).toMatch(/\.flow \.cell-slot input[\s\S]*height:\s*30px[\s\S]*border-radius:\s*8px[\s\S]*var\(--ref-bg\)/);
    expect(BASE).toMatch(/@media \(max-width: 640px\)[\s\S]*\.flow \.cell-slot input,[\s\S]*font-size:\s*var\(--size-field-text\)/);
  });
});
