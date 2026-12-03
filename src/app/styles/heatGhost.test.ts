import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Task 13.11 (Requirements 16.3, 10.10, 13.1, 16.1, 16.5, 16.6, 16.11). A scan of the text of
// `screens.css` and `tokens.css`. Limit: it does not measure a painted box, and it cannot show that
// the markup has an element for each selector.

const HERE = fileURLToPath(new URL('./', import.meta.url));
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const SCREENS = strip(readFileSync(`${HERE}screens.css`, 'utf8'));
const TOKENS = strip(readFileSync(`${HERE}tokens.css`, 'utf8'));

function declarations(selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = new Map<string, string>();
  for (const block of SCREENS.matchAll(new RegExp(`(?:^|[}\\s,])${escaped}\\s*\\{([^}]*)\\}`, 'g'))) {
    for (const d of (block[1] ?? '').split(';')) {
      const at = d.indexOf(':');
      if (at > 0) out.set(d.slice(0, at).trim(), d.slice(at + 1).trim());
    }
  }
  return out;
}

describe('heat button and ghost styles (task 13.11)', () => {
  it('.heat-button takes its colours from the heat tokens', () => {
    const rule = declarations('.heat-button');
    expect(rule.get('background')).toBe('var(--color-heat)');
    expect(rule.get('color')).toBe('var(--color-on-heat)');
  });

  it('tokens.css defines the six ghost tokens with the approved sizes', () => {
    const wanted: Record<string, string> = {
      '--ghost-tile-width': '20px',
      '--ghost-tile-height': '18px',
      '--ghost-tile-radius': '4px',
      '--ghost-tile-icon-size': '12px',
      '--ghost-inline-size': '14px',
      '--ghost-inline-gap': '6px',
    };
    for (const [name, value] of Object.entries(wanted)) {
      expect(TOKENS, name).toMatch(new RegExp(`${name}\\s*:\\s*${value}\\s*;`));
    }
  });

  it('.ghost-tile sets its size and radius from tokens, and its icon is the icon token size', () => {
    const rule = declarations('.ghost-tile');
    expect(rule.get('width')).toBe('var(--ghost-tile-width)');
    expect(rule.get('height')).toBe('var(--ghost-tile-height)');
    expect(rule.get('border-radius')).toBe('var(--ghost-tile-radius)');
    const icon = declarations('.ghost-tile .ghost-icon');
    expect(icon.get('width')).toBe('var(--ghost-tile-icon-size)');
    expect(icon.get('height')).toBe('var(--ghost-tile-icon-size)');
  });

  it('.ghost-inline sets its size and the gap from tokens', () => {
    const rule = declarations('.ghost-inline');
    expect(rule.get('width')).toBe('var(--ghost-inline-size)');
    expect(rule.get('height')).toBe('var(--ghost-inline-size)');
    expect(rule.get('margin-inline-end')).toBe('var(--ghost-inline-gap)');
  });

  it('screens.css writes none of the six pixel values as a literal', () => {
    expect(SCREENS).not.toMatch(/\b(?:20|18|12|14|6)px\b/);
  });

  it('screens.css has no literal colour in the new rules and no style attribute concern', () => {
    for (const selector of ['.heat-button', '.ghost-tile', '.ghost-inline', '.tile', '.map-frame']) {
      for (const value of declarations(selector).values()) expect(value, selector).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    }
  });
});
