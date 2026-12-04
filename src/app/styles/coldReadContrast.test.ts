// Cold Read task 15.1: contrast of the text and background pairs that coldBase.css and coldScreens.css
// set, computed from token values with the WCAG 2 function of tokens.contrast.property.test.ts
// (copied here, not imported from a test). Limits: token values, not painted colour; the gradients are
// measured at their end colours; the pairs were found by reading the two stylesheets.
//
// KNOWN_LIMITS are pairs the Mock itself sets that fall below 4.5 for text. The owner decided on
// 2026-12-04 ("match the mock; core functionality over perfection") to keep the locked colours. Each
// is pinned to its measured ratio, so a change shows up, and each is listed in docs/design/README.md.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const read = (name: string): string => readFileSync(`${HERE}${name}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const TOKENS = new Map<string, string>();
for (const m of read('tokens.css').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) TOKENS.set(m[1] ?? '', (m[2] ?? '').trim());

function hex(name: string, seen: string[] = []): string {
  const v = TOKENS.get(name);
  if (v === undefined || seen.includes(name)) throw new Error(`cannot resolve ${name}`);
  const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(v);
  return ref === null ? v : hex(ref[1] ?? '', [...seen, name]);
}

function lum(h: string): number {
  const c = [1, 3, 5].map((i) => {
    const s = parseInt(h.slice(i, i + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

export function ratio(fg: string, bg: string): number {
  const a = lum(hex(fg));
  const b = lum(hex(bg));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const TEXT = 4.5;
const SHAPE = 3;

const PAIRS: readonly (readonly [string, string, number])[] = [
  ['--ink', '--surface', TEXT], ['--ink', '--bg', TEXT], ['--ink', '--surface-2', TEXT],
  ['--ink', '--broken-bg', TEXT], ['--ink', '--cant-bg', TEXT], ['--ink', '--holds-bg', TEXT],
  ['--ink', '--ref-bg', TEXT],
  ['--ink-2', '--surface', TEXT], ['--ink-2', '--surface-2', TEXT], ['--ink-2', '--bg', TEXT],
  ['--ink-2', '--ref-bg', TEXT], ['--ink-2', '--broken-bg', TEXT],
  ['--color-link', '--surface', TEXT], ['--color-link', '--surface-2', TEXT], ['--color-link', '--ref-bg', TEXT],
  ['--ref-ink', '--ref-bg', TEXT], ['--ref-ink', '--surface', TEXT], ['--ref-ink', '--surface-2', TEXT],
  ['--broken', '--surface', TEXT],
  ['--surface', '--ink', TEXT],
  ['--surface', '--deep', TEXT],
  ['--cold', '--surface', TEXT],
  // Shapes and control boundaries (3:1).
  ['--control-line', '--surface', SHAPE], ['--control-line', '--field-bg', SHAPE],
  ['--cold', '--surface', SHAPE], ['--holds', '--holds-bg', SHAPE], ['--broken', '--broken-bg', SHAPE],
  ['--cold', '--ref-bg', SHAPE],
];

// [foreground, background, where it is set, measured ratio]
const KNOWN_LIMITS: readonly (readonly [string, string, string, number])[] = [
  ['--surface', '--tangerine', 'white text on the start of the heat gradient (every .heat-button)', 2.59],
  ['--surface', '--raspberry', 'white text on the end of the heat gradient (every .heat-button)', 3.97],
  ['--broken', '--broken-bg', 'the first digit tile of .landing-finds (bold 13px)', 4.27],
  ['--holds', '--holds-bg', 'the third digit tile of .landing-finds (bold 13px)', 3.78],
  ['--cold', '--ref-bg', 'the other digit tiles of .landing-finds, the disclosure marker (bold 13px)', 4.16],
];

describe('contrast of the pairs the Cold Read stylesheets set', () => {
  it('the ratio function matches known values', () => {
    expect(ratio('--ink', '--ink')).toBeCloseTo(1, 5);
    expect(ratio('--surface', '--ink')).toBeGreaterThan(16);
  });

  it.each(PAIRS.map((p) => [`${p[0]} on ${p[1]} at ${p[2]}`, p] as const))('%s', (_label, [fg, bg, min]) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(min);
  });

  it.each(KNOWN_LIMITS.map((p) => [`${p[0]} on ${p[1]}: ${p[2]}`, p] as const))('known limit %s', (_label, [fg, bg, , measured]) => {
    const r = ratio(fg, bg);
    expect(r).toBeLessThan(TEXT);
    expect(Math.abs(r - measured)).toBeLessThan(0.06);
  });

  it('a planted low pair is caught', () => {
    expect(ratio('--ink-3', '--surface')).toBeLessThan(TEXT);
  });

  it('--ink-3 colours no text in the new stylesheets', () => {
    for (const name of ['coldBase.css', 'coldScreens.css']) {
      expect(read(name), name).not.toMatch(/(?:^|[;{\s])color:\s*var\(--ink-3\)/);
    }
  });
});
