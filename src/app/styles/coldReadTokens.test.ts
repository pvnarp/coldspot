// Token coverage for the Cold Read design (cold-read-design task 1.3).
//
// Reads docs/design/cold-read-mock.html (the `.cr {` block) and src/app/styles/tokens.css as text and
// compares declared values. Limits: a text scan, not a CSS parser. It compares declared values, not
// painted colour. Values are compared in lower case with white space removed.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const MOCK = readFileSync(`${HERE}../../../docs/design/cold-read-mock.html`, 'utf8');
const TOKENS = readFileSync(`${HERE}tokens.css`, 'utf8');

export const LOCKED: readonly string[] = [
  '--ink', '--ink-2', '--ink-3', '--bg', '--surface', '--surface-2', '--line', '--frost', '--cold',
  '--raspberry', '--tangerine', '--deep', '--broken', '--broken-bg', '--holds', '--holds-bg', '--cant',
  '--cant-bg', '--ref-bg', '--ref-ink', '--thermal', '--heat', '--ring', '--f-sans', '--f-mono',
  '--fs-12', '--fs-13', '--fs-15', '--fs-18', '--fs-24', '--fs-34', '--s1', '--s2', '--s3', '--s4',
  '--s5', '--s6', '--s8', '--r-card', '--r-inner', '--r-field', '--r-pill', '--sh-1', '--sh-2',
  '--sh-heat', '--glow-cold', '--t-fast', '--t-base', '--t-enter', '--stagger', '--ease',
];

// Derived tokens: design.md, "Derived tokens", plus the rows this build added.
export const DERIVED: Readonly<Record<string, string>> = {
  '--field-bg': '#fbfdfe',
  '--drop-line': '#bfd3e1',
  '--bad-bg': '#fff7fa',
  '--grid-head': '#eef4f8',
  '--grid-gap-bg': '#f6f9fb',
  '--grid-in-bg': '#fff6ef',
  '--grid-in-ink': '#8a3b12',
  '--ghost-ink': '#083a57',
  '--ghost-icon': '#0b6a94',
  '--chip-line': '#9cc7e4',
  '--tpl-on-bg': '#eaf3ff',
  '--chip-on-bg': '#e3effc',
  '--disabled-bg': '#c9d6e0',
  '--map-empty': '#e2eaf0',
  '--map-formula': '#cde2f4',
  '--map-typed': '#ffd8c0',
  '--map-held': '#bfe9d4',
  '--map-cant': '#ffe3b0',
  '--strip-held': '#ffb98f',
  '--strip-cold': '#8fd8f2',
  '--tag-ink': '#a0124d',
  '--tag-bg': 'rgba(255,255,255,.75)',
  '--demo-bg': 'linear-gradient(135deg, #fff2ec 0%, #fde6f0 55%, #eaf2ff 100%)',
  '--demo-line': '#f3cddb',
  '--verdict-bg': 'linear-gradient(120deg, #fff1f5, #fde6ef 60%, #eef6ff)',
  '--verdict-line': '#f5c9d8',
  '--verdict-ok-bg': 'linear-gradient(120deg, #e6f7ef, #eef8f3 60%, #eef6ff)',
  '--ok-ring': '#7fd1ac',
  '--ghost-fill': 'radial-gradient(circle, rgba(71,198,240,.55), rgba(71,198,240,.15) 72%)',
  '--ghost-cell-fill': 'radial-gradient(circle at 50% 50%, rgba(71,198,240,.38), rgba(71,198,240,.08) 72%)',
  '--ghost-map-fill': 'radial-gradient(circle, rgba(71,198,240,.7), rgba(71,198,240,.2) 75%)',
  '--meter-fill': 'linear-gradient(90deg, var(--frost), var(--cold) 60%, var(--raspberry))',
  '--broken-shadow': '0 22px 44px -26px rgba(214,31,91,.5)',
  '--focus-glow': '0 0 0 3px rgba(29,111,224,.18)',
  '--band-mark': 'rgba(255,255,255,.18)',
  '--band-line': 'rgba(255,255,255,.55)',
  '--band-done': 'rgba(255,255,255,.92)',
  '--band-text': 'rgba(255,255,255,.9)',
  '--band-scrim': 'rgba(12,33,50,.32)',
  '--band-shadow': '0 12px 26px -14px rgba(0,0,0,.55)',
  '--cta-shadow': '0 14px 30px -14px rgba(12,33,50,.6)',
  '--means-bg': '#f2f8ff',
  '--means-line': '#cfe1f7',
  '--flag-bg': '#ffe9a8',
  '--flag-ink': '#6b4a00',
  '--broken-glow': '0 18px 40px -22px rgba(214,31,91,.55)',
  '--muted-cell': '#a5b8c6',
  '--pill-broken': 'linear-gradient(115deg, #ff7a3d, #d61f5b)',
};

export const COMPANIONS: readonly string[] = [
  '--heat-aa-a', '--heat-aa-b', '--heat-aa', '--broken-ink', '--holds-ink', '--cant-ink', '--cold-ink', '--control-line',
];

const HEX_RE = /#[0-9a-f]{3,8}\b/i;
const FN_RE = /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
const NAMES_RE = /\b(?:black|silver|gray|grey|white|maroon|red|purple|fuchsia|green|lime|olive|yellow|navy|blue|teal|aqua|orange|pink|brown|gold|crimson|tomato|coral|salmon|violet|indigo|cyan|magenta)\b/i;

const norm = (v: string): string => v.toLowerCase().replace(/\s+/g, '');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

function declarations(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of stripComments(text).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1] ?? '', (m[2] ?? '').trim());
  return out;
}

export function mockBlock(html: string): string {
  const start = html.indexOf('.cr {');
  if (start < 0) return '';
  const open = html.indexOf('{', start);
  const close = html.indexOf('\n  background:', open);
  return html.slice(open + 1, close < 0 ? html.indexOf('}', open) : close);
}

export function lockedMismatches(
  mock: ReadonlyMap<string, string>,
  tokens: ReadonlyMap<string, string>,
  names: readonly string[],
): string[] {
  const out: string[] = [];
  for (const name of names) {
    const want = mock.get(name);
    const have = tokens.get(name);
    if (want === undefined) out.push(`${name}: missing from the Mock`);
    else if (have === undefined) out.push(`${name}: missing from tokens.css (Mock ${want})`);
    else if (norm(want) !== norm(have)) out.push(`${name}: tokens.css has ${have}, Mock has ${want}`);
  }
  return out;
}

export function rawColour(text: string): boolean {
  const bare = text.replace(/url\([^)]*\)/gi, '').replace(/var\(\s*--[\w-]+\s*\)/g, '');
  return HEX_RE.test(bare) || FN_RE.test(bare) || NAMES_RE.test(bare);
}

const mock = declarations(mockBlock(MOCK));
const tokens = declarations(TOKENS);

describe('Cold Read tokens', () => {
  it('the list holds the 51 Locked_Tokens', () => {
    expect(LOCKED.length).toBe(51);
    expect(new Set(LOCKED).size).toBe(51);
  });

  it('the Mock still declares every Locked_Token', () => {
    expect(LOCKED.filter((n) => !mock.has(n))).toEqual([]);
  });

  it('tokens.css declares every Locked_Token with the Mock value', () => {
    expect(lockedMismatches(mock, tokens, LOCKED)).toEqual([]);
  });

  it('tokens.css declares every Derived_Token with the design.md value', () => {
    const bad = Object.entries(DERIVED).filter(([n, v]) => norm(tokens.get(n) ?? '') !== norm(v)).map(([n]) => n);
    expect(bad).toEqual([]);
  });

  it('every Companion_Token has a comment before it that names the token it replaces', () => {
    for (const name of COMPANIONS) {
      const at = TOKENS.indexOf(`${name}:`);
      expect(at, name).toBeGreaterThan(0);
      const before = TOKENS.slice(0, at);
      const comment = before.slice(before.lastIndexOf('/*'));
      expect(comment, name).toMatch(/Replaces --[\w-]+/);
      expect(comment.includes('*/'), name).toBe(true);
    }
  });

  it('no stylesheet other than tokens.css holds a raw colour', () => {
    const files = readdirSync(HERE).filter((n) => n.endsWith('.css') && n !== 'tokens.css');
    for (const name of files) {
      for (const m of stripComments(readFileSync(`${HERE}${name}`, 'utf8')).matchAll(/([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) {
        const prop = m[1] ?? '';
        if (prop === 'font-family' || prop === 'content') continue;
        expect(rawColour(m[2] ?? ''), `${name}: ${prop}: ${m[2] ?? ''}`).toBe(false);
      }
    }
  });

  it('every old alias resolves to a hex colour and --color-heat keeps 4.5:1 with --color-on-heat', () => {
    const resolve = (name: string, seen: string[] = []): string => {
      const v = tokens.get(name);
      if (v === undefined || seen.includes(name)) throw new Error(`cannot resolve ${name}`);
      const ref = /^var\(\s*(--[\w-]+)\s*\)$/.exec(v);
      return ref === null ? v : resolve(ref[1] ?? '', [...seen, name]);
    };
    const old = [...tokens.keys()].filter((n) => /^--(?:color|tint|tile)-/.test(n));
    expect(old.length).toBeGreaterThan(10);
    for (const name of old) expect(resolve(name), name).toMatch(/^#[0-9a-f]{6}$/i);
    const lum = (hex: string): number => {
      const c = [1, 3, 5].map((i) => {
        const s = parseInt(hex.slice(i, i + 2), 16) / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      }) as [number, number, number];
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const a = lum(resolve('--color-heat'));
    const b = lum(resolve('--color-on-heat'));
    expect((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  describe('negative cases', () => {
    it('a planted wrong value is caught', () => {
      const planted = new Map(tokens).set('--ink', '#000000');
      expect(lockedMismatches(mock, planted, LOCKED)).toEqual([expect.stringContaining('--ink:')]);
    });

    it('a planted missing token is caught', () => {
      const planted = new Map(tokens);
      planted.delete('--frost');
      expect(lockedMismatches(mock, planted, LOCKED)).toEqual([expect.stringContaining('--frost: missing from tokens.css')]);
    });

    it('a planted raw colour is caught, and a var() reference is not', () => {
      expect(rawColour('1px solid #fff')).toBe(true);
      expect(rawColour('rgba(1,2,3,.5)')).toBe(true);
      expect(rawColour('white')).toBe(true);
      expect(rawColour('1px solid var(--line)')).toBe(false);
    });
  });
});
