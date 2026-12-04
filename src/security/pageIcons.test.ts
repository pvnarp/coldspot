import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterAll, describe, expect, it } from 'vitest';
import { OG_IMAGE_URL } from '../app/guided/siteConfig';
import { buildPolicy, renderHeaderValue } from './csp';

// Task 20.1 (spec 3, Requirement 18). Reads the four files in public/, index.html and MarkIcon.tsx
// as text or bytes, and runs one real build into a temporary folder to see what reaches dist/.
// Limits: the PNG size is read from the IHDR header, not by decoding the picture; the ICO check is
// the header bytes and the entry count, not a decode.

const ROOT = process.cwd();
const read = (path: string): Buffer => readFileSync(join(ROOT, path));
const text = (path: string): string => read(path).toString('utf8');
const FILES = ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'og-image.png'] as const;

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(bytes.subarray(12, 16).toString('latin1')).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const DESCRIPTION =
  "Coldspot tests a spreadsheet's formulas against plain-English rules with generated inputs. It tests a sheet. It does not prove it.";

function metaContent(html: string, key: 'name' | 'property', name: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/g) ?? []) {
    if (tag.includes(`${key}="${name}"`)) return /content="([^"]*)"/.exec(tag)?.[1] ?? null;
  }
  return null;
}

describe('page icons and share image (task 20.1)', () => {
  it('holds each of the four files', () => {
    for (const name of FILES) expect(existsSync(join(ROOT, 'public', name)), name).toBe(true);
  });

  it('gives the PNG sizes from their headers', () => {
    expect(pngSize(read('public/apple-touch-icon.png'))).toEqual({ width: 180, height: 180 });
    expect(pngSize(read('public/og-image.png'))).toEqual({ width: 1200, height: 630 });
  });

  it('starts favicon.ico with the icon header and holds PNG images of 16, 32 and 48', () => {
    const ico = read('public/favicon.ico');
    expect([...ico.subarray(0, 4)]).toEqual([0, 0, 1, 0]);
    const count = ico.readUInt16LE(4);
    expect(count).toBe(3);
    const sizes: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const entry = 6 + 16 * i;
      const size = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      const dims = pngSize(ico.subarray(offset, offset + size));
      expect(dims.width).toBe(dims.height);
      expect(ico.readUInt8(entry)).toBe(dims.width);
      sizes.push(dims.width);
    }
    expect(sizes).toEqual([16, 32, 48]);
  });

  it('keeps favicon.svg free of script elements and external references', () => {
    const svg = text('public/favicon.svg');
    expect(svg).toMatch(/^<svg\b/);
    // The xmlns attribute names the SVG namespace, which a standalone file needs. It is not a reference.
    const rest = svg.replace(/\sxmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '');
    expect(/<script\b/i.test(rest)).toBe(false);
    expect(/\son[a-z]+\s*=/i.test(rest)).toBe(false);
    expect(/https?:|\/\/|data:|url\(|href\s*=|<image\b|<use\b|<foreignObject\b|@import/i.test(rest)).toBe(false);
  });

  it('keeps index.html tags, with one absolute address equal to OG_IMAGE_URL', () => {
    const html = text('index.html');
    expect(html).toContain('<link rel="icon" href="/favicon.ico" sizes="32x32" />');
    expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    expect(metaContent(html, 'name', 'description')).toBe(DESCRIPTION);
    expect(metaContent(html, 'property', 'og:title')).toBe('Coldspot');
    expect(metaContent(html, 'property', 'og:description')).toBe(DESCRIPTION);
    expect(metaContent(html, 'property', 'og:type')).toBe('website');
    expect(metaContent(html, 'property', 'og:image')).toBe(OG_IMAGE_URL);
    expect(metaContent(html, 'property', 'og:image:width')).toBe('1200');
    expect(metaContent(html, 'property', 'og:image:height')).toBe('630');
    expect((metaContent(html, 'property', 'og:image:alt') ?? '').length).toBeGreaterThan(0);
    expect(metaContent(html, 'name', 'twitter:card')).toBe('summary_large_image');
    expect(html.match(/https?:\/\/[^\s"'<>]+/g)).toEqual([OG_IMAGE_URL]);
  });

  it('makes MarkIcon the same drawing as favicon.svg', () => {
    const mark = text('src/app/parts/MarkIcon.tsx');
    const svg = text('public/favicon.svg');
    const drawing = (source: string): string[] => [
      ...(source.match(/<path\b[^>]*>/g) ?? []),
      ...(source.match(/<circle\b[^>]*>/g) ?? []),
    ].map((tag) =>
      ['d', 'fill', 'cx', 'cy', 'r'].map((attr) => `${attr}=${new RegExp(`\\b${attr}="([^"]*)"`).exec(tag)?.[1] ?? ''}`).join(' '),
    );
    const fromSvg = drawing(svg);
    expect(fromSvg).toHaveLength(3);
    expect(drawing(mark)).toEqual(fromSvg);
    expect(/viewBox="0 0 32 32"/.test(mark) && /viewBox="0 0 32 32"/.test(svg)).toBe(true);
  });
});

describe('page icons in the built output (task 20.1)', () => {
  const out = mkdtempSync(join(tmpdir(), 'coldspot-icons-'));
  const previous = process.env.NODE_ENV;
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('copies the four files into dist and keeps _headers as one rule and one policy line', async () => {
    process.env.NODE_ENV = 'production';
    try {
      await build({ logLevel: 'silent', build: { outDir: out, emptyOutDir: true } });
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
    for (const name of FILES) {
      expect(read(`public/${name}`).equals(readFileSync(join(out, name))), name).toBe(true);
    }
    const lines = readFileSync(join(out, '_headers'), 'utf8').split('\n').filter((line) => line.length > 0);
    expect(lines).toEqual(['/*', `  Content-Security-Policy: ${renderHeaderValue(buildPolicy('production'))}`]);
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(html).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png"');
    expect(html).toContain(`content="${OG_IMAGE_URL}"`);
  }, 120_000);
});
