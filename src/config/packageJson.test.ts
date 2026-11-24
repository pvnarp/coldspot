import { describe, expect, it } from 'vitest';
import packageJson from '../../package.json';
import { isExactVersionSpec } from './exactVersion';

// Requirements 15.2 and 15.3: every dependency is pinned to one exact
// version, and the app is licensed GPL-3.0-only.

type DependencyMap = Readonly<Record<string, string>>;

const manifest: {
  license?: string;
  dependencies?: DependencyMap;
  devDependencies?: DependencyMap;
} = packageJson;

describe('isExactVersionSpec', () => {
  it.each([
    '3.5.0',
    '19.3.1',
    '0.0.1',
    '1.0.0-rc.1',
    '1.0.0+build.5',
    'npm:typescript@7.0.2',
    'npm:@typescript/typescript6@6.0.2',
    'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'https://example.com/pkg-1.2.3.tgz',
    'https://example.com/downloads/pkg-1.2.3.tgz',
    'https://example.com/pkg-1.0.0-rc.1.tgz',
    'https://example.com/pkg-1.2.3.tar.gz',
    'https://example.com/pkg-1.0.0+build.5.tgz',
    'https://example.com/pkg-1.2.3.tgz?download=1',
    '1.2.3-0',
    '1.2.3-0a',
    '1.2.3-alpha.1',
    '1.2.3+001',
  ])('accepts the exact version %s', (spec) => {
    expect(isExactVersionSpec(spec)).toBe(true);
  });

  it.each([
    '^3.5.0',
    '~3.5.0',
    '*',
    'x',
    '1.x',
    '1.2.x',
    '1.2',
    '1',
    'latest',
    'next',
    '',
    '>=1.0.0',
    '1.0.0 - 2.0.0',
    '1.0.0 || 2.0.0',
    '=1.0.0',
    'v1.0.0',
    '01.0.0',
    '1.2.3-01',
    '1.2.3-rc.01',
    '1.2.3-',
  ])('rejects the version %s', (spec) => {
    expect(isExactVersionSpec(spec)).toBe(false);
  });

  it.each([
    'npm:typescript@^7.0.2',
    'npm:typescript@~7.0.2',
    'npm:typescript@7.x',
    'npm:typescript@>=7.0.0',
    'npm:typescript@latest',
    'npm:typescript@*',
    'npm:typescript',
    'npm:typescript@',
    'npm:@typescript/typescript6',
    'npm:@typescript/typescript6@^6.0.2',
    'npm:https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'npm:xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
  ])('rejects the alias %s', (spec) => {
    expect(isExactVersionSpec(spec)).toBe(false);
  });

  it.each([
    'https://cdn.sheetjs.com/xlsx-latest/xlsx-latest.tgz',
    'https://cdn.sheetjs.com/xlsx-0.20/xlsx-0.20.tgz',
    'https://example.com/package.tgz',
    'https://example.com/pkg-1.2.tgz',
    'https://example.com/pkg-1.2.3.4.tgz',
    'https://example.com/pkg-latest.tgz',
    'http://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'https://cdn.sheetjs.com/xlsx.tgz?v=0.20.3',
    'https://example.com/pkg-01.2.3.tgz',
    'https://example.com/pkg-1.02.3.tgz',
    'https://example.com/pkg-1.2.3.tgz#sha512-abc',
    'https://example.com/pkg-1.2.3-01.tgz',
    'https://example.com/pkg-1.2.3-rc.01.tgz',
    'https://example.com/pkg-1.2.3-.tgz',
    'https://example.com/pkg-1.2.3.04.tgz',
    'https://example.com/1.2.3/pkg-1.2.3-01.tgz',
    'https://example.com/pkg-1.2.3.tgz?download=1#top',
    'git+https://github.com/example/repo.git#1.0.0',
    'github:example/repo',
    'file:../local-package',
  ])('rejects the source %s', (spec) => {
    expect(isExactVersionSpec(spec)).toBe(false);
  });
});

describe('package.json', () => {
  it('is licensed GPL-3.0-only', () => {
    expect(manifest.license).toBe('GPL-3.0-only');
  });

  const entries = [
    ...Object.entries(manifest.dependencies ?? {}),
    ...Object.entries(manifest.devDependencies ?? {}),
  ];

  it('lists at least one dependency', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)('pins %s to an exact version', (_name, spec) => {
    expect(isExactVersionSpec(spec)).toBe(true);
  });
});
