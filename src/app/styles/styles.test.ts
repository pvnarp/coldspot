// CSS scan for the stylesheets in src/app/styles (guided-check-ui task 3.2).
//
// What the scan handles: it removes comments, then walks the text one character at a time and
// tracks braces, so it sees each at-rule prelude, each selector block and each declaration with
// the at-rules around it. Semicolons and braces inside quotes or parentheses (for example in a
// `url(...)`) do not split a statement. It fails on:
//   - `prefers-color-scheme` anywhere, and a `color-scheme` value that names dark;
//   - a `transition`, `animation` or `@keyframes` outside `@media (prefers-reduced-motion: no-preference)`;
//   - a time above 200 ms in a transition or animation declaration;
//   - a `url(` that is not a `/fonts/` path or a same-document `#fragment`;
//   - an `@import` of another origin;
//   - a colour outside `tokens.css` that is not a plain `var(--name)`: hex, colour functions and a
//     list of common colour names;
//   - an `@media` or at-rule it cannot classify.
// It also checks that `tokens.css` declares `color-scheme: light` on `:root`.
//
// Limits: no CSS parser, so it does not expand nesting, `@supports`, `@layer` or `@container`
// (those count as unclassified and fail on purpose). The colour-name list is short, not the full
// CSS list. It reads the files on disk, not the painted page, and it does not read the built CSS.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Violation {
  readonly rule: string;
  readonly detail: string;
}

interface ScanResult {
  readonly violations: readonly Violation[];
  readonly declaresLightScheme: boolean;
}

interface Frame {
  readonly selector: string;
  readonly motionAllowed: boolean;
}

const COLOUR_NAMES: readonly string[] = [
  'black', 'silver', 'gray', 'grey', 'white', 'maroon', 'red', 'purple', 'fuchsia', 'green',
  'lime', 'olive', 'yellow', 'navy', 'blue', 'teal', 'aqua', 'orange', 'pink', 'brown', 'gold',
  'crimson', 'tomato', 'coral', 'salmon', 'violet', 'indigo', 'cyan', 'magenta',
];
const COLOUR_NAME_RE = new RegExp(`\\b(?:${COLOUR_NAMES.join('|')})\\b`, 'i');
const COLOUR_FN_RE = /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix)\(/i;
const HEX_RE = /#[0-9a-f]{3,8}\b/i;
const MAX_MS = 200;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function toMs(amount: string, unit: string): number {
  const n = Number(amount);
  return unit === 's' ? n * 1000 : n;
}

function checkUrls(text: string, out: Violation[]): void {
  for (const m of text.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    const target = (m[2] ?? '').trim();
    if (!(target.startsWith('/fonts/') || target.startsWith('#'))) {
      out.push({ rule: 'url', detail: target });
    }
  }
}

function checkColours(prop: string, value: string, out: Violation[]): void {
  if (prop === 'font-family' || prop === 'content') return;
  const bare = value
    .replace(/url\([^)]*\)/gi, '')
    .replace(/var\(\s*--[\w-]+\s*\)/g, '');
  if (HEX_RE.test(bare) || COLOUR_FN_RE.test(bare) || COLOUR_NAME_RE.test(bare)) {
    out.push({ rule: 'colour-outside-tokens', detail: `${prop}: ${value}` });
  }
}

function classifyAtRule(prelude: string, parentMotion: boolean, out: Violation[]): Frame {
  const text = prelude.trim().replace(/\s+/g, ' ');
  const lower = text.toLowerCase();
  if (lower.startsWith('@media')) {
    const query = lower.slice('@media'.length).trim();
    if (query === '(prefers-reduced-motion: no-preference)') {
      return { selector: text, motionAllowed: true };
    }
    if (
      query === '(prefers-reduced-motion: reduce)' ||
      /^\((?:max|min)-width: \d+px\)$/.test(query)
    ) {
      return { selector: text, motionAllowed: parentMotion };
    }
    out.push({ rule: 'unclassified-media', detail: text });
    return { selector: text, motionAllowed: parentMotion };
  }
  if (lower.startsWith('@keyframes')) {
    if (!parentMotion) out.push({ rule: 'motion-outside-gate', detail: text });
    return { selector: text, motionAllowed: parentMotion };
  }
  if (lower === '@font-face') {
    return { selector: text, motionAllowed: parentMotion };
  }
  out.push({ rule: 'unclassified-at-rule', detail: text });
  return { selector: text, motionAllowed: parentMotion };
}

function inspectDeclaration(
  statement: string,
  frames: readonly Frame[],
  isTokensFile: boolean,
  out: Violation[],
  state: { light: boolean },
): void {
  const colon = statement.indexOf(':');
  if (colon < 0) return;
  const prop = statement.slice(0, colon).trim().toLowerCase();
  const value = statement.slice(colon + 1).trim();
  const top = frames[frames.length - 1];
  const motionAllowed = top?.motionAllowed ?? false;

  if (prop === 'color-scheme') {
    if (/dark/i.test(value)) out.push({ rule: 'color-scheme', detail: value });
    if (value.toLowerCase() === 'light' && top?.selector === ':root') state.light = true;
  }
  if (/^(?:-webkit-)?(?:transition|animation)(?:-|$)/.test(prop)) {
    if (!motionAllowed) out.push({ rule: 'motion-outside-gate', detail: `${prop}: ${value}` });
    for (const m of value.matchAll(/(-?\d*\.?\d+)(ms|s)\b/gi)) {
      if (toMs(m[1] ?? '0', (m[2] ?? '').toLowerCase()) > MAX_MS) {
        out.push({ rule: 'duration', detail: `${prop}: ${value}` });
      }
    }
  }
  checkUrls(value, out);
  if (!isTokensFile) checkColours(prop, value, out);
}

export function scanCss(source: string, isTokensFile: boolean): ScanResult {
  const css = stripComments(source);
  const out: Violation[] = [];
  const state = { light: false };
  if (/prefers-color-scheme/i.test(css)) {
    out.push({ rule: 'prefers-color-scheme', detail: 'found' });
  }
  const frames: Frame[] = [];
  let buf = '';
  let depth = 0;
  let quote = '';
  const flush = (): void => {
    const statement = buf.trim();
    buf = '';
    if (statement === '') return;
    if (statement.startsWith('@')) {
      if (/^@import\b/i.test(statement) && /(?:https?:)?\/\//i.test(statement)) {
        out.push({ rule: 'import-origin', detail: statement });
      }
      checkUrls(statement, out);
      return;
    }
    inspectDeclaration(statement, frames, isTokensFile, out, state);
  };
  for (const ch of css) {
    if (quote !== '') {
      buf += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth > 0 || ch === ')') {
      buf += ch;
      continue;
    }
    if (ch === '{') {
      const prelude = buf.trim();
      buf = '';
      const parentMotion = frames[frames.length - 1]?.motionAllowed ?? false;
      frames.push(
        prelude.startsWith('@')
          ? classifyAtRule(prelude, parentMotion, out)
          : { selector: prelude, motionAllowed: parentMotion },
      );
    } else if (ch === '}') {
      flush();
      frames.pop();
    } else if (ch === ';') {
      flush();
    } else {
      buf += ch;
    }
  }
  flush();
  return { violations: out, declaresLightScheme: state.light };
}

const rulesOf = (css: string, tokens = false): string[] =>
  scanCss(css, tokens).violations.map((v) => v.rule);

describe('CSS scan, planted snippets', () => {
  it('passes a clean snippet', () => {
    const css = `
      .a { color: var(--color-text); background: var(--tint-holds); }
      @media (max-width: 640px) { .a { padding: var(--space-2); } }
      @media (prefers-reduced-motion: no-preference) { .a { transition: color 150ms ease; } }
      @font-face { font-family: X; src: url('/fonts/x.woff2') format('woff2'); }
      .b { fill: url(#pat); }`;
    expect(rulesOf(css)).toEqual([]);
  });

  it('fails on prefers-color-scheme', () => {
    expect(rulesOf('@media (prefers-color-scheme: dark) { .a { margin: 0; } }')).toContain(
      'prefers-color-scheme',
    );
  });

  it('fails on a dark color-scheme', () => {
    expect(rulesOf(':root { color-scheme: light dark; }', true)).toContain('color-scheme');
  });

  it('fails on a transition outside the no-preference media block', () => {
    expect(rulesOf('.a { transition: color 100ms; }')).toContain('motion-outside-gate');
    expect(
      rulesOf('@media (prefers-reduced-motion: reduce) { .a { transition: color 100ms; } }'),
    ).toContain('motion-outside-gate');
  });

  it('fails on an animation or keyframes outside the gate', () => {
    expect(rulesOf('.a { animation: spin 100ms; }')).toContain('motion-outside-gate');
    expect(rulesOf('@keyframes spin { from { opacity: 0; } to { opacity: 1; } }')).toContain(
      'motion-outside-gate',
    );
  });

  it('fails on a duration above 200 ms, in ms and in s', () => {
    const gate = (decl: string): string =>
      `@media (prefers-reduced-motion: no-preference) { .a { ${decl} } }`;
    expect(rulesOf(gate('transition: color 201ms;'))).toContain('duration');
    expect(rulesOf(gate('transition: color 0.3s;'))).toContain('duration');
    expect(rulesOf(gate('transition: color 200ms;'))).toEqual([]);
  });

  it('fails on a url that is not a fonts path or a fragment', () => {
    expect(rulesOf('.a { background: url(data:image/png;base64,AAAA); }')).toContain('url');
    expect(rulesOf('.a { background: url("https://example.test/a.png"); }')).toContain('url');
    expect(rulesOf('.a { background: url(/img/a.png); }')).toContain('url');
  });

  it('fails on an @import of another origin', () => {
    expect(rulesOf('@import "https://example.test/a.css";')).toContain('import-origin');
    expect(rulesOf('@import url(//example.test/a.css);')).toContain('import-origin');
  });

  it('fails on a colour that is not a token reference, outside tokens.css', () => {
    expect(rulesOf('.a { color: #fff; }')).toContain('colour-outside-tokens');
    expect(rulesOf('.a { color: rgb(1, 2, 3); }')).toContain('colour-outside-tokens');
    expect(rulesOf('.a { background: white; }')).toContain('colour-outside-tokens');
    expect(rulesOf('.a { color: var(--color-text, #000); }')).toContain('colour-outside-tokens');
    expect(rulesOf(':root { --color-text: #111111; }', true)).toEqual([]);
  });

  it('fails on a media query or at-rule it cannot classify', () => {
    expect(rulesOf('@media print { .a { margin: 0; } }')).toContain('unclassified-media');
    expect(rulesOf('@supports (display: grid) { .a { margin: 0; } }')).toContain(
      'unclassified-at-rule',
    );
  });

  it('reads color-scheme: light on :root only', () => {
    expect(scanCss(':root { color-scheme: light; }', true).declaresLightScheme).toBe(true);
    expect(scanCss('.a { color-scheme: light; }', true).declaresLightScheme).toBe(false);
    expect(scanCss(':root { margin: 0; }', true).declaresLightScheme).toBe(false);
  });
});

const STYLES_DIR = fileURLToPath(new URL('./', import.meta.url));
const cssFiles = readdirSync(STYLES_DIR)
  .filter((name) => name.endsWith('.css'))
  .sort();

describe('stylesheets in src/app/styles', () => {
  it('holds tokens.css, layout.css and screens.css', () => {
    for (const name of ['tokens.css', 'layout.css', 'screens.css']) {
      expect(cssFiles).toContain(name);
    }
  });

  for (const name of ['tokens.css', 'layout.css', 'screens.css']) {
    it(`${name} has no scan violation`, () => {
      const source = readFileSync(`${STYLES_DIR}${name}`, 'utf8');
      expect(scanCss(source, name === 'tokens.css').violations).toEqual([]);
    });
  }

  it('tokens.css declares color-scheme: light on :root', () => {
    const source = readFileSync(`${STYLES_DIR}tokens.css`, 'utf8');
    expect(scanCss(source, true).declaresLightScheme).toBe(true);
  });

  it('tokens.css defines the named tokens', () => {
    const source = readFileSync(`${STYLES_DIR}tokens.css`, 'utf8');
    const required = [
      '--tint-neutral',
      '--tint-broken',
      '--tint-holds',
      '--tint-cant-test',
      '--tint-needs-fix',
      '--tile-broken',
      '--tile-holds',
      '--tile-cant-test',
      '--tile-needs-fix',
      '--tile-neutral',
      '--font-body',
      '--font-mono',
      '--focus-ring',
    ];
    for (const token of required) {
      expect(source, token).toMatch(new RegExp(`${token}\\s*:`));
    }
    expect(source).toMatch(/--color-[\w-]+\s*:/);
    expect(source).toMatch(/--space-[\w-]+\s*:/);
    expect(source).toMatch(/--radius-[\w-]+\s*:/);
  });

  it('font tokens end in a system fallback list and name no font file', () => {
    const source = readFileSync(`${STYLES_DIR}tokens.css`, 'utf8');
    expect(source).toMatch(/--font-body\s*:[^;]*system-ui[^;]*sans-serif/);
    expect(source).toMatch(/--font-mono\s*:[^;]*monospace/);
    expect(source).not.toMatch(/url\(|\.woff2?/);
  });

  it('src/main.tsx imports the three stylesheets', () => {
    const main = readFileSync(fileURLToPath(new URL('../../main.tsx', import.meta.url)), 'utf8');
    for (const name of ['tokens.css', 'layout.css', 'screens.css']) {
      expect(main).toContain(`./app/styles/${name}`);
    }
  });
});
