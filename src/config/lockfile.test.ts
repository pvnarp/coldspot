import { describe, expect, it } from 'vitest';
import packageJson from '../../package.json';
import packageLock from '../../package-lock.json';
import { isExactVersionSpec } from './exactVersion';

// Requirement 15.2 and design Decision 11: SheetJS comes from the SheetJS CDN
// tarball, and package-lock.json pins it with an integrity hash that npm
// verifies on every install. These checks read the committed files. Each one
// is also run on fixtures that must fail, so a check that always passes is
// caught.

const MINIMUM_VERSION = '0.20.2';
const CDN_ORIGIN = 'https://cdn.sheetjs.com';

const manifest: { dependencies?: Readonly<Record<string, string>> } = packageJson;
const lock: { packages?: Readonly<Record<string, object>> } = packageLock;

// Reads "major.minor.patch" as three numbers. Anything else (a prerelease, a
// range, a missing part) gives undefined, so it can never pass as "at least".
function parseVersion(value: unknown): readonly [number, number, number] | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

// Compares numerically, so 0.20.10 is above 0.20.2 and 0.9.0 is below 0.20.2.
function isAtLeast(version: unknown, minimum: string): boolean {
  const actual = parseVersion(version);
  const floor = parseVersion(minimum);
  if (actual === undefined || floor === undefined) return false;
  for (let i = 0; i < 3; i += 1) {
    const a = actual[i] ?? 0;
    const f = floor[i] ?? 0;
    if (a !== f) return a > f;
  }
  return true;
}

// True only for an https URL whose origin (scheme, host and port) is exactly
// the SheetJS CDN. A look-alike host, user information or another port fails.
function isOnSheetJsCdn(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value).origin === CDN_ORIGIN;
  } catch {
    return false;
  }
}

function hasSha512Integrity(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith('sha512-') && value.length > 'sha512-'.length;
}

// True for an https tarball URL that carries an exact version. A plain version
// string, a range, a registry alias or a git source is not a tarball URL.
function isTarballUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !isExactVersionSpec(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /\.(?:tgz|tar\.gz)$/.test(url.pathname);
  } catch {
    return false;
  }
}

// Returns every reason a lockfile packages map fails the check for xlsx.
function lockProblems(packages: Readonly<Record<string, unknown>> | undefined): readonly string[] {
  const entry = packages?.['node_modules/xlsx'];
  if (typeof entry !== 'object' || entry === null) {
    return ['package-lock.json has no node_modules/xlsx entry'];
  }
  const fields: Readonly<Record<string, unknown>> = entry as Readonly<Record<string, unknown>>;
  const problems: string[] = [];
  if (!isAtLeast(fields['version'], MINIMUM_VERSION)) {
    problems.push(`xlsx version is not at least ${MINIMUM_VERSION}`);
  }
  if (!isOnSheetJsCdn(fields['resolved'])) {
    problems.push(`xlsx resolved URL is not on ${CDN_ORIGIN}/`);
  }
  if (!hasSha512Integrity(fields['integrity'])) {
    problems.push('xlsx integrity does not start with sha512-');
  }
  return problems;
}

function manifestProblems(dependencies: Readonly<Record<string, string>> | undefined): readonly string[] {
  return isTarballUrl(dependencies?.['xlsx']) ? [] : ['package.json does not list xlsx by tarball URL'];
}

const GOOD_ENTRY = {
  version: '0.20.3',
  resolved: 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
  integrity: 'sha512-abc123',
};

function packagesWith(overrides: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return { 'node_modules/xlsx': { ...GOOD_ENTRY, ...overrides } };
}

describe('isAtLeast', () => {
  it.each([
    ['0.20.2', true],
    ['0.20.3', true],
    ['0.20.10', true],
    ['0.21.0', true],
    ['1.0.0', true],
    ['0.20.1', false],
    ['0.20.0', false],
    ['0.9.0', false],
    ['0.19.99', false],
    ['0.20.2-rc.1', false],
    ['^0.20.3', false],
    ['0.20', false],
    ['', false],
  ])('compares %s with 0.20.2 as %s', (version, expected) => {
    expect(isAtLeast(version, MINIMUM_VERSION)).toBe(expected);
  });

  it('rejects a value that is not a string', () => {
    expect(isAtLeast(undefined, MINIMUM_VERSION)).toBe(false);
    expect(isAtLeast(20, MINIMUM_VERSION)).toBe(false);
  });
});

describe('isOnSheetJsCdn', () => {
  it('accepts a URL on the SheetJS CDN', () => {
    expect(isOnSheetJsCdn(GOOD_ENTRY.resolved)).toBe(true);
  });

  it.each([
    'https://registry.npmjs.org/xlsx/-/xlsx-0.20.3.tgz',
    'https://cdn.sheetjs.com.example.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'https://cdn.sheetjs.com@example.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'https://example.com/https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'http://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'https://cdn.sheetjs.com:8443/xlsx-0.20.3/xlsx-0.20.3.tgz',
    'cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    '',
  ])('rejects %s', (url) => {
    expect(isOnSheetJsCdn(url)).toBe(false);
  });

  it('rejects a value that is not a string', () => {
    expect(isOnSheetJsCdn(undefined)).toBe(false);
  });
});

describe('hasSha512Integrity', () => {
  it('accepts a sha512 value', () => {
    expect(hasSha512Integrity('sha512-abc123')).toBe(true);
  });

  it.each(['sha1-abc123', 'sha256-abc123', 'sha512-', 'SHA512-abc', 'abc123', ''])('rejects "%s"', (value) => {
    expect(hasSha512Integrity(value)).toBe(false);
  });

  it('rejects a value that is not a string', () => {
    expect(hasSha512Integrity(undefined)).toBe(false);
  });
});

describe('isTarballUrl', () => {
  it('accepts the SheetJS tarball URL', () => {
    expect(isTarballUrl(GOOD_ENTRY.resolved)).toBe(true);
  });

  it.each([
    '0.20.3',
    '^0.20.3',
    'latest',
    'npm:xlsx@0.20.3',
    'https://cdn.sheetjs.com/xlsx-latest/xlsx-latest.tgz',
    'https://cdn.sheetjs.com/xlsx-0.20.3/',
    'http://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
    '',
  ])('rejects %s', (value) => {
    expect(isTarballUrl(value)).toBe(false);
  });

  it('rejects a value that is not a string', () => {
    expect(isTarballUrl(undefined)).toBe(false);
  });
});

describe('lockProblems', () => {
  it('accepts a good entry', () => {
    expect(lockProblems(packagesWith({}))).toEqual([]);
  });

  it('fails when the version is 0.20.1', () => {
    expect(lockProblems(packagesWith({ version: '0.20.1' }))).toEqual([
      `xlsx version is not at least ${MINIMUM_VERSION}`,
    ]);
  });

  it('fails when the version is missing', () => {
    expect(lockProblems(packagesWith({ version: undefined }))).toHaveLength(1);
  });

  it('fails when resolved is a registry.npmjs.org URL', () => {
    const problems = lockProblems(packagesWith({ resolved: 'https://registry.npmjs.org/xlsx/-/xlsx-0.20.3.tgz' }));
    expect(problems).toEqual([`xlsx resolved URL is not on ${CDN_ORIGIN}/`]);
  });

  it('fails when resolved is on a look-alike host', () => {
    const resolved = 'https://cdn.sheetjs.com.example.com/xlsx-0.20.3/xlsx-0.20.3.tgz';
    expect(lockProblems(packagesWith({ resolved }))).toHaveLength(1);
  });

  it('fails when integrity is sha1', () => {
    expect(lockProblems(packagesWith({ integrity: 'sha1-abc123' }))).toEqual([
      'xlsx integrity does not start with sha512-',
    ]);
  });

  it('fails when integrity is missing', () => {
    expect(lockProblems(packagesWith({ integrity: undefined }))).toHaveLength(1);
  });

  it('fails when the xlsx entry is missing', () => {
    expect(lockProblems({})).toEqual(['package-lock.json has no node_modules/xlsx entry']);
    expect(lockProblems(undefined)).toHaveLength(1);
    expect(lockProblems({ 'node_modules/other': GOOD_ENTRY })).toHaveLength(1);
  });

  it('reports every failing field', () => {
    const problems = lockProblems(packagesWith({ version: '0.20.1', resolved: 'https://registry.npmjs.org/x.tgz', integrity: 'sha1-a' }));
    expect(problems).toHaveLength(3);
  });
});

describe('manifestProblems', () => {
  it('accepts the tarball URL', () => {
    expect(manifestProblems({ xlsx: GOOD_ENTRY.resolved })).toEqual([]);
  });

  it('fails when xlsx is a plain version string', () => {
    expect(manifestProblems({ xlsx: '0.20.3' })).toEqual(['package.json does not list xlsx by tarball URL']);
  });

  it('fails when xlsx is missing', () => {
    expect(manifestProblems({})).toHaveLength(1);
    expect(manifestProblems(undefined)).toHaveLength(1);
  });
});

describe('xlsx in the repo', () => {
  it('has a pinned CDN entry in package-lock.json', () => {
    expect(lockProblems(lock.packages)).toEqual([]);
  });

  it('is listed by tarball URL in package.json', () => {
    expect(manifestProblems(manifest.dependencies)).toEqual([]);
  });
});
