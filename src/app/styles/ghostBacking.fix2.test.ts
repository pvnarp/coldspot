import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// PR #94 fix round 2 (task 13.11; Requirement 16.5). Scans the text of `screens.css` and `tokens.css`,
// and computes the contrast of the two pairs the ghost tile paints. Limit: it does not measure a painted
// colour. A browser paint check is not possible here.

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

function token(name: string): string {
  const m = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(TOKENS);
  if (m === null) throw new Error(`missing token ${name}`);
  const v = (m[1] ?? '').trim();
  const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(v);
  return ref === null ? v : token(ref[1] ?? '');
}

function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const s = parseInt(full.slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(token(a));
  const lb = luminance(token(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('the ghost tile backing is painted by a shape (Requirement 16.5)', () => {
  it('.ghost-backing is filled from --color-surface, with corners and size from tokens', () => {
    const rule = declarations('.ghost-backing');
    expect(rule.get('fill')).toBe('var(--color-surface)');
    expect(rule.get('rx')).toBe('var(--ghost-tile-radius)');
    expect(rule.get('width')).toBe('var(--ghost-tile-width)');
    expect(rule.get('height')).toBe('var(--ghost-tile-height)');
  });

  it('the ghost body is --color-text on the backing, and 3 to 1 or more (body on backing)', () => {
    expect(declarations('.ghost-tile').get('color')).toBe('var(--color-text)');
    const ratio = contrast('--color-text', '--color-surface');
    expect(ratio).toBeCloseTo(15.8, 1);
    expect(ratio).toBeGreaterThanOrEqual(3);
  });

  it('the backing edge --color-surface against --tile-broken is 3 to 1 or more', () => {
    const ratio = contrast('--color-surface', '--tile-broken');
    expect(ratio).toBeCloseTo(5.44, 1);
    expect(ratio).toBeGreaterThanOrEqual(3);
  });
});
