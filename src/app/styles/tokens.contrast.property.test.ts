// Feature: guided-check-ui, Property 23: Every text and background pair of the tokens has enough contrast
//
// Exhaustive over a finite list of token pairs, so there is no generator and no random run.
// It reads tokens.css, resolves each var(--name), and computes the WCAG 2 contrast ratio with a
// function written here. It checks token values only, not the colour a browser paints.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const BODY = 4.5; // body text and chip text
const LARGE = 3; // large text, control boundaries, the focus ring, shapes

interface Pair {
  readonly fg: string;
  readonly bg: string;
  readonly min: number;
}

const TINTS: readonly string[] = [
  '--tint-neutral',
  '--tint-broken',
  '--tint-holds',
  '--tint-cant-test',
  '--tint-needs-fix',
];
const PAGES: readonly string[] = ['--color-page', '--color-surface'];
const TILES: readonly string[] = [
  '--tile-broken',
  '--tile-holds',
  '--tile-cant-test',
  '--tile-needs-fix',
  '--tile-neutral',
];

const PAIRS: readonly Pair[] = [
  ...[...PAGES, ...TINTS].flatMap((bg) => [
    { fg: '--color-text', bg, min: BODY },
    { fg: '--color-text-muted', bg, min: BODY },
    { fg: '--color-link', bg, min: BODY },
    { fg: '--color-focus', bg, min: LARGE },
    { fg: '--color-border', bg, min: LARGE },
  ]),
  { fg: '--color-on-heat', bg: '--color-heat', min: BODY },
  { fg: '--color-heat', bg: '--color-page', min: LARGE },
  { fg: '--color-heat', bg: '--color-surface', min: LARGE },
  ...TILES.flatMap((fg) => PAGES.map((bg) => ({ fg, bg, min: LARGE }))),
  // The ghost on a broken tile (task 13.11): its backing edge on the tile fill. The ghost body,
  // --color-text on --color-surface, is in the list above.
  { fg: '--color-surface', bg: '--tile-broken', min: LARGE },
];

function parseTokens(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    map.set(m[1] ?? '', (m[2] ?? '').trim());
  }
  return map;
}

function resolve(tokens: ReadonlyMap<string, string>, name: string, seen: string[] = []): string {
  if (seen.includes(name)) throw new Error(`token cycle at ${name}`);
  const value = tokens.get(name);
  if (value === undefined) throw new Error(`missing token ${name}`);
  const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
  return ref === null ? value : resolve(tokens, ref[1] ?? '', [...seen, name]);
}

function parseHex(value: string): [number, number, number] {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value);
  if (m === null) throw new Error(`not a hex colour: ${value}`);
  let hex = m[1] ?? '';
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join('');
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function luminance(rgb: readonly [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = luminance(parseHex(a));
  const lb = luminance(parseHex(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const tokens = parseTokens(
  readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8'),
);

describe('Feature: guided-check-ui, Property 23: Every text and background pair of the tokens has enough contrast', () => {
  it('contrast function matches known values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777', '#777777')).toBeCloseTo(1, 5);
    expect(contrast('#767676', '#ffffff')).toBeGreaterThan(4.5);
    expect(contrast('#777777', '#ffffff')).toBeLessThan(4.6);
  });

  it('a planted low-contrast pair is caught', () => {
    expect(contrast('#999999', '#ffffff')).toBeLessThan(BODY);
  });

  it.each(PAIRS.map((p) => [`${p.fg} on ${p.bg} at ${p.min}`, p] as const))('%s', (_label, pair) => {
    const ratio = contrast(resolve(tokens, pair.fg), resolve(tokens, pair.bg));
    expect(ratio).toBeGreaterThanOrEqual(pair.min);
  });

  it('every colour, tint and tile token is in at least one pair', () => {
    const used = new Set(PAIRS.flatMap((p) => [p.fg, p.bg]));
    const colourTokens = [...tokens.keys()].filter((n) => /^--(?:color|tint|tile)-/.test(n));
    expect(colourTokens.length).toBeGreaterThan(0);
    expect(colourTokens.filter((n) => !used.has(n))).toEqual([]);
  });

  it('the focus ring is drawn in the focus colour', () => {
    expect(tokens.get('--focus-ring')).toContain('var(--color-focus)');
  });
});
