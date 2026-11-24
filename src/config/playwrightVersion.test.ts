import { describe, expect, it } from 'vitest';
import composeText from '../../compose.yaml?raw';
import packageJson from '../../package.json';
import { isExactSemver } from './exactVersion';

// Requirement 15.2 and design Decision 13: the Playwright version baked into
// the dev image (the PLAYWRIGHT_VERSION build argument in compose.yaml) must
// equal the @playwright/test version in package.json, and both must be exact.
// A mismatch makes the library and the installed Chromium disagree.
//
// compose.yaml is read as text with Vite's ?raw import, so no YAML library and
// no Node type package is needed. The build argument is a single
// `PLAYWRIGHT_VERSION: <value>` line under services.dev.build.args.

const manifest: { devDependencies?: Readonly<Record<string, string>> } = packageJson;

// Returns the value of the PLAYWRIGHT_VERSION build argument, without quotes or
// a trailing comment, or undefined when there is no such line.
function readBuildArgument(compose: string): string | undefined {
  const match = /^[ \t]+PLAYWRIGHT_VERSION:[ \t]*(?:"([^"]*)"|'([^']*)'|([^\s#]+))/m.exec(compose);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

// Returns every reason the two versions fail the check. An empty list means
// they match and both are exact.
function versionProblems(packageVersion: string | undefined, imageVersion: string | undefined): readonly string[] {
  const problems: string[] = [];
  if (packageVersion === undefined) {
    problems.push('@playwright/test is missing from devDependencies in package.json');
  } else if (!isExactSemver(packageVersion)) {
    problems.push(`@playwright/test version "${packageVersion}" in package.json is not an exact version`);
  }
  if (imageVersion === undefined) {
    problems.push('the PLAYWRIGHT_VERSION build argument is missing from compose.yaml');
  } else if (!isExactSemver(imageVersion)) {
    problems.push(`PLAYWRIGHT_VERSION "${imageVersion}" in compose.yaml is not an exact version`);
  }
  if (packageVersion !== undefined && imageVersion !== undefined && packageVersion !== imageVersion) {
    problems.push(`package.json has ${packageVersion} but compose.yaml has ${imageVersion}`);
  }
  return problems;
}

describe('readBuildArgument', () => {
  it.each([
    ['double quoted', '    args:\n      PLAYWRIGHT_VERSION: "1.64.1"\n', '1.64.1'],
    ['single quoted', "    args:\n      PLAYWRIGHT_VERSION: '1.64.1'\n", '1.64.1'],
    ['unquoted', '    args:\n      PLAYWRIGHT_VERSION: 1.64.1\n', '1.64.1'],
    ['with a trailing comment', '      PLAYWRIGHT_VERSION: 1.64.1 # pinned\n', '1.64.1'],
    ['a range', '      PLAYWRIGHT_VERSION: "^1.64.1"\n', '^1.64.1'],
  ])('reads the argument when it is %s', (_label, text, expected) => {
    expect(readBuildArgument(text)).toBe(expected);
  });

  it('ignores the ARG line and the shell use in the Dockerfile text', () => {
    const text = 'ARG PLAYWRIGHT_VERSION\nRUN npx -y playwright@$${PLAYWRIGHT_VERSION} install\n';
    expect(readBuildArgument(text)).toBeUndefined();
  });
});

describe('versionProblems', () => {
  it('accepts equal exact versions', () => {
    expect(versionProblems('1.64.1', '1.64.1')).toEqual([]);
  });

  it.each([
    ['1.64.1', '1.64.2'],
    ['1.64.2', '1.64.1'],
    ['1.64.1', '1.65.1'],
    ['1.64.1', '2.64.1'],
    ['1.64.1', '1.64.1-rc.1'],
  ])('fails when package.json has %s and compose.yaml has %s', (packageVersion, imageVersion) => {
    const problems = versionProblems(packageVersion, imageVersion);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('package.json has');
  });

  it.each(['^1.64.1', '~1.64.1', '>=1.64.1', '1.64.x', '1.64', '1', '*', 'latest', ''])(
    'fails when package.json holds the range or tag "%s"',
    (range) => {
      const problems = versionProblems(range, '1.64.1');
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.some((problem) => problem.includes('package.json is not an exact version'))).toBe(true);
    },
  );

  it.each(['^1.64.1', '~1.64.1', '>=1.64.1', '1.64.x', '1.64', '1', '*', 'latest', ''])(
    'fails when compose.yaml holds the range or tag "%s"',
    (range) => {
      const problems = versionProblems('1.64.1', range);
      expect(problems.length).toBeGreaterThan(0);
      expect(problems.some((problem) => problem.includes('compose.yaml is not an exact version'))).toBe(true);
    },
  );

  it('fails when both are the same range', () => {
    expect(versionProblems('^1.64.1', '^1.64.1')).toHaveLength(2);
  });

  it('fails when either value is missing', () => {
    expect(versionProblems(undefined, '1.64.1')).toHaveLength(1);
    expect(versionProblems('1.64.1', undefined)).toHaveLength(1);
  });
});

describe('Playwright version in the repo', () => {
  it('finds the build argument in compose.yaml', () => {
    expect(readBuildArgument(composeText)).toBeDefined();
  });

  it('finds @playwright/test in devDependencies', () => {
    expect(manifest.devDependencies?.['@playwright/test']).toBeDefined();
  });

  it('has one exact version in both package.json and compose.yaml', () => {
    const problems = versionProblems(manifest.devDependencies?.['@playwright/test'], readBuildArgument(composeText));
    expect(problems).toEqual([]);
  });
});
