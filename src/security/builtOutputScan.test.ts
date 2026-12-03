import { build } from 'vite';
import type { Rollup } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildPolicy, renderHeaderValue } from './csp';

// Task 22.2 (spec 3, Requirements 3.7, 16.11, 17.1, 17.3 and 18.8; design, "Scans", build scan).
//
// Where it runs, and why. The task text allows "call the build function that the cspPlugin tests use,
// or else place it in the Browser_Guided_Tests". `cspPlugin.test.ts` calls the plugin's hooks by hand
// with a fake config, and that gives only the `_headers` text and the meta tag, not the built page or
// the built stylesheets. So this test calls Vite's own `build()` with the repository's `vite.config.ts`,
// in memory (`write: false`), inside the Vitest run. It builds the app fresh from source, so it cannot
// read a stale `dist/`, and it runs in `npm test`, which `check_app` runs. It is not a Browser_Guided_Test.
//
// What it reads: the built `index.html`, every built `.css` asset and the emitted `_headers`. Files that
// Vite copies from `public/` (fonts, icons, samples) are not part of an in-memory build, so this test
// does not check them; the CSS scan and the e2e request tests cover the font and icon addresses.
// `NODE_ENV` is set to `production` for the build and restored, because the plugin writes the meta
// policy only for a production build, and Vitest sets `test`.
//
// Limits: it reads text. It does not run the page, so it cannot see a style that script sets later.
// The check for `data:` looks at the whole built text of index.html and of each stylesheet.

let output: Rollup.RollupOutput | null = null;
const previous = process.env.NODE_ENV;

beforeAll(async () => {
  process.env.NODE_ENV = 'production';
  try {
    const built = await build({ logLevel: 'silent', build: { write: false } });
    const first = Array.isArray(built) ? built[0] : built;
    if (first === undefined || !('output' in first)) throw new Error('the build gave no output');
    output = first;
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
}, 120_000);

afterAll(() => {
  output = null;
});

function textOf(item: Rollup.OutputAsset | Rollup.OutputChunk): string {
  if (item.type === 'chunk') return item.code;
  return typeof item.source === 'string' ? item.source : new TextDecoder().decode(item.source);
}

function assets(): Rollup.OutputAsset[] {
  if (output === null) throw new Error('the build did not run');
  return output.output.filter((item): item is Rollup.OutputAsset => item.type === 'asset');
}

function assetText(fileName: string): string {
  const found = assets().find((asset) => asset.fileName === fileName);
  if (found === undefined) throw new Error(`the build holds no ${fileName}`);
  return textOf(found);
}

const FORBIDDEN: readonly (readonly [string, RegExp])[] = [
  ['a style attribute', /(?<![\w-])style\s*=/i],
  ['a style element', /<style\b/i],
  ['a data address', /(?<![\w$-])data:/i],
  ['an absolute url( address', /url\(\s*['"]?\s*https?:/i],
];

describe('build scan of the built page, stylesheets and headers', () => {
  it('builds index.html, at least one stylesheet and the _headers file', () => {
    const names = assets().map((asset) => asset.fileName);
    expect(names).toContain('index.html');
    expect(names).toContain('_headers');
    expect(names.filter((name) => name.endsWith('.css')).length).toBeGreaterThan(0);
  });

  it('holds no style attribute, style element, data address or absolute url( in index.html', () => {
    const html = assetText('index.html');
    expect(html.length).toBeGreaterThan(100);
    for (const [name, pattern] of FORBIDDEN) expect(pattern.test(html), `index.html holds ${name}`).toBe(false);
  });

  it('holds no style attribute, style element, data address or absolute url( in any built stylesheet', () => {
    const sheets = assets().filter((asset) => asset.fileName.endsWith('.css'));
    expect(sheets.length).toBeGreaterThan(0);
    for (const sheet of sheets) {
      const css = textOf(sheet);
      expect(css.length, sheet.fileName).toBeGreaterThan(100);
      // A stylesheet has no markup, so the markup rules do not apply to its text; `data:` and `url(http` do.
      for (const [name, pattern] of FORBIDDEN.filter(([n]) => n === 'a data address' || n === 'an absolute url( address')) {
        expect(pattern.test(css), `${sheet.fileName} holds ${name}`).toBe(false);
      }
    }
  });

  it('holds no inline script and no event-handler attribute in index.html', () => {
    const html = assetText('index.html');
    const inline = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(
      ([, attributes, body]) => !/\bsrc\s*=/.test(attributes ?? '') || (body ?? '').trim() !== '',
    );
    expect(inline).toEqual([]);
    expect(/\son[a-z]+\s*=/i.test(html)).toBe(false);
  });

  it('keeps _headers as one rule with one Content-Security-Policy line, the production policy', () => {
    const lines = assetText('_headers').split('\n').filter((line) => line.length > 0);
    expect(lines).toEqual(['/*', `  Content-Security-Policy: ${renderHeaderValue(buildPolicy('production'))}`]);
  });

  it('plants: the patterns of this scan do catch each banned form', () => {
    const planted: readonly (readonly [string, string])[] = [
      ['a style attribute', '<div style="a:b">'],
      ['a style element', '<style>a{}</style>'],
      ['a data address', 'a{background:url(data:image/png;base64,AAAA)}'],
      ['an absolute url( address', 'a{background:url(https://x.org/a.png)}'],
    ];
    for (const [name, text] of planted) {
      const pattern = FORBIDDEN.find(([n]) => n === name)?.[1];
      expect(pattern?.test(text), name).toBe(true);
    }
    expect(/\son[a-z]+\s*=/i.test('<a onclick="x()">')).toBe(true);
  });
});
