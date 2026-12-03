// Self-hosted fonts (guided-check-ui task 3.1).
//
// Checks, with node:fs and no CSS parser: every `url(` in `fonts.css` points under `/fonts/` and names
// a file that exists in `public/fonts/`; every `@font-face` sets `font-display: swap`; the design
// tokens name the two families first; the licence files exist; `public/fonts/SOURCES.md` lists every
// `.woff2` and `.txt` file in the folder with a sha256 that matches the file; and `main.tsx` imports
// `fonts.css` once.
//
// Limits: it reads files on disk. It does not check that a browser loads or paints the fonts, that the
// font files are the upstream release files (SOURCES.md records the npm archive they came from), or
// the Content Security Policy (see `src/security`).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const stylesDir = new URL('./', import.meta.url);
const fontsDir = new URL('../../../public/fonts/', import.meta.url);
const fontsCss = readFileSync(new URL('fonts.css', stylesDir), 'utf8');
const tokensCss = readFileSync(new URL('tokens.css', stylesDir), 'utf8');
const mainSource = readFileSync(new URL('../../main.tsx', import.meta.url), 'utf8');

function faceBlocks(source: string): string[] {
  return [...source.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1] ?? '');
}

describe('fonts.css', () => {
  it('declares exactly two families, with three faces', () => {
    const faces = faceBlocks(fontsCss);
    expect(faces).toHaveLength(3);
    const families = new Set(faces.map((b) => /font-family:\s*'([^']+)'/.exec(b)?.[1]));
    expect([...families].sort()).toEqual(['IBM Plex Mono', 'Plus Jakarta Sans']);
  });

  it('sets font-display: swap on every face', () => {
    for (const block of faceBlocks(fontsCss)) {
      expect(block).toMatch(/font-display:\s*swap\s*;/);
    }
  });

  it('points every url under /fonts/ at a file that exists in public/fonts', () => {
    const urls = [...fontsCss.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g)].map((m) => m[1] ?? '');
    expect(urls).toHaveLength(3);
    for (const url of urls) {
      expect(url).toMatch(/^\/fonts\/[A-Za-z0-9_.-]+\.woff2$/);
      expect(existsSync(new URL(url.slice('/fonts/'.length), fontsDir)), url).toBe(true);
    }
    for (const block of faceBlocks(fontsCss)) {
      expect(block).toMatch(/format\('woff2'\)/);
    }
  });

  it('gives the variable file a weight range and Plex Mono weights 400 and 500', () => {
    const faces = faceBlocks(fontsCss);
    const jakarta = faces.filter((b) => b.includes("'Plus Jakarta Sans'"));
    expect(jakarta).toHaveLength(1);
    expect(jakarta[0]).toMatch(/font-weight:\s*200 800\s*;/);
    const plexWeights = faces
      .filter((b) => b.includes("'IBM Plex Mono'"))
      .map((b) => /font-weight:\s*(\d+)\s*;/.exec(b)?.[1])
      .sort();
    expect(plexWeights).toEqual(['400', '500']);
  });

  it('is named first by --font-body and --font-mono, with the system fallbacks kept', () => {
    expect(tokensCss).toMatch(/--font-body\s*:\s*'Plus Jakarta Sans',[^;]*sans-serif/);
    expect(tokensCss).toMatch(/--font-mono\s*:\s*'IBM Plex Mono',[^;]*monospace/);
  });

  it('is imported once from main.tsx', () => {
    expect(mainSource.match(/styles\/fonts\.css/g)).toHaveLength(1);
  });
});

describe('public/fonts', () => {
  const files = readdirSync(fontsDir).sort();

  it('holds the licence text of each family', () => {
    expect(files).toContain('OFL-PlusJakartaSans.txt');
    expect(files).toContain('OFL-IBMPlexMono.txt');
    for (const name of ['OFL-PlusJakartaSans.txt', 'OFL-IBMPlexMono.txt']) {
      expect(readFileSync(new URL(name, fontsDir), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
    }
  });

  it('lists every woff2 and licence file in SOURCES.md with the sha256 of the file', () => {
    const sources = readFileSync(new URL('SOURCES.md', fontsDir), 'utf8');
    const listed = new Map<string, string>();
    for (const line of sources.split('\n')) {
      const name = /^\|\s*`([^`]+)`/.exec(line)?.[1];
      const sha = /`([0-9a-f]{64})`/.exec(line)?.[1];
      if (name !== undefined && sha !== undefined) listed.set(name, sha);
    }
    const shipped = files.filter((f) => f.endsWith('.woff2') || f.endsWith('.txt'));
    expect(shipped.filter((f) => f.endsWith('.woff2'))).toHaveLength(3);
    expect([...listed.keys()].sort()).toEqual(shipped);
    for (const name of shipped) {
      const actual = createHash('sha256').update(readFileSync(new URL(name, fontsDir))).digest('hex');
      expect(listed.get(name), name).toBe(actual);
    }
  });

  it('lists a package and an exact version for every file', () => {
    const sources = readFileSync(new URL('SOURCES.md', fontsDir), 'utf8');
    const rows = sources.split('\n').filter((l) => /^\|\s*`[^`]+\.(woff2|txt)`/.test(l));
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row).toMatch(/`@fontsource(-variable)?\/[a-z-]+`\s*\|\s*\d+\.\d+\.\d+\s*\|/);
    }
  });

  it('records an npm sha512 integrity for each package and version row (no network)', () => {
    const sources = readFileSync(new URL('SOURCES.md', fontsDir), 'utf8');
    const fileRows = sources.split('\n').filter((l) => /^\|\s*`[^`]+\.(woff2|txt)`/.test(l));
    const packages = new Map<string, string>();
    for (const row of fileRows) {
      const m = /`(@fontsource(?:-variable)?\/[a-z-]+)`\s*\|\s*(\d+\.\d+\.\d+)\s*\|/.exec(row);
      if (m?.[1] !== undefined && m[2] !== undefined) packages.set(m[1], m[2]);
    }
    expect([...packages.keys()].sort()).toEqual(['@fontsource-variable/plus-jakarta-sans', '@fontsource/ibm-plex-mono']);
    const integrityRows = sources
      .split('\n')
      .filter((l) => /^\|\s*`@fontsource(-variable)?\/[a-z-]+`\s*\|\s*\d+\.\d+\.\d+\s*\|\s*`sha512-/.test(l));
    expect(integrityRows).toHaveLength(packages.size);
    for (const [pkg, version] of packages) {
      const row = integrityRows.find((l) => l.includes(`\`${pkg}\``));
      expect(row, pkg).toBeDefined();
      expect(row, pkg).toMatch(new RegExp(`\\|\\s*${version.replace(/\./g, '\\.')}\\s*\\|`));
      expect(row, pkg).toMatch(/`sha512-[A-Za-z0-9+/]{86}==`/);
    }
  });
});
