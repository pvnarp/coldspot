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
// no Node type package is needed. The build argument is read only from
// services.dev.build.args, by walking the file's indentation (see
// readBuildArgument).

const manifest: { devDependencies?: Readonly<Record<string, string>> } = packageJson;

interface Block {
  readonly key: string;
  readonly rest: string;
  readonly body: readonly Line[];
}

interface Line {
  readonly indent: number;
  readonly text: string;
}

const KEY_LINE = /^("[^"]*"|'[^']*'|[^\s#'"-][^:]*?):(?:[ \t]+(.*))?$/;

// Drops blank and comment-only lines and records each line's indentation.
function toLines(text: string): readonly Line[] {
  const lines: Line[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    lines.push({ indent: raw.length - raw.trimStart().length, text: trimmed });
  }
  return lines;
}

// Splits a run of lines into its direct mapping keys. Each key's body holds the
// lines indented deeper than the key, up to the next line at the key's level.
// A block scalar such as `dockerfile_inline: |` therefore keeps its content in
// its own body, and that content is never seen as a key of the mapping.
function blocksOf(lines: readonly Line[]): readonly Block[] {
  const blocks: Block[] = [];
  if (lines.length === 0) return blocks;
  const level = lines[0]?.indent ?? 0;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line === undefined || line.indent !== level) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < lines.length && (lines[end]?.indent ?? 0) > level) end += 1;
    const match = KEY_LINE.exec(line.text);
    if (match?.[1] !== undefined) {
      const key = match[1].replace(/^["']|["']$/g, '');
      blocks.push({ key, rest: (match[2] ?? '').replace(/^#.*$/, '').trim(), body: lines.slice(i + 1, end) });
    }
    i = end;
  }
  return blocks;
}

// Returns the body of the first direct key with this name, only when the key
// opens a nested mapping (nothing after the colon). Otherwise undefined.
function descend(lines: readonly Line[], key: string): readonly Line[] | undefined {
  const block = blocksOf(lines).find((candidate) => candidate.key === key);
  return block !== undefined && block.rest === '' ? block.body : undefined;
}

// Returns the value of PLAYWRIGHT_VERSION under services.dev.build.args, without
// quotes or a trailing comment. It is undefined when any level (services, dev,
// build, args) or the key itself is missing. A PLAYWRIGHT_VERSION line in
// another service, at another level or inside a block scalar is never read.
function readBuildArgument(compose: string): string | undefined {
  let lines: readonly Line[] | undefined = toLines(compose);
  for (const key of ['services', 'dev', 'build', 'args']) {
    lines = lines === undefined ? undefined : descend(lines, key);
  }
  if (lines === undefined) return undefined;
  const entry = blocksOf(lines).find((candidate) => candidate.key === 'PLAYWRIGHT_VERSION');
  if (entry === undefined) return undefined;
  const match = /^(?:"([^"]*)"|'([^']*)'|([^\s#]+))/.exec(entry.rest);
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

// A compose.yaml fixture whose services.dev.build.args holds the given lines.
function composeWithArgs(...argLines: readonly string[]): string {
  const args = argLines.map((line) => `        ${line}\n`).join('');
  return `services:\n  dev:\n    build:\n      args:\n${args}      dockerfile_inline: |\n        FROM node\n`;
}

describe('readBuildArgument', () => {
  it.each([
    ['double quoted', 'PLAYWRIGHT_VERSION: "1.64.1"', '1.64.1'],
    ['single quoted', "PLAYWRIGHT_VERSION: '1.64.1'", '1.64.1'],
    ['unquoted', 'PLAYWRIGHT_VERSION: 1.64.1', '1.64.1'],
    ['with a trailing comment', 'PLAYWRIGHT_VERSION: 1.64.1 # pinned', '1.64.1'],
    ['a range', 'PLAYWRIGHT_VERSION: "^1.64.1"', '^1.64.1'],
  ])('reads the argument when it is %s', (_label, line, expected) => {
    expect(readBuildArgument(composeWithArgs(line))).toBe(expected);
  });

  it('reads the argument beside other arguments and comments', () => {
    const text = composeWithArgs('# a comment', 'OTHER: 1', 'PLAYWRIGHT_VERSION: "1.64.1"', 'LAST: 2');
    expect(readBuildArgument(text)).toBe('1.64.1');
  });

  it('ignores the ARG line and the shell use in the Dockerfile text', () => {
    const text = 'ARG PLAYWRIGHT_VERSION\nRUN npx -y playwright@$${PLAYWRIGHT_VERSION} install\n';
    expect(readBuildArgument(text)).toBeUndefined();
  });

  it('gives undefined when PLAYWRIGHT_VERSION is missing from services.dev.build.args', () => {
    expect(readBuildArgument(composeWithArgs('OTHER: 1'))).toBeUndefined();
    expect(readBuildArgument('services:\n  dev:\n    build:\n      args:\n')).toBeUndefined();
  });

  it.each([
    ['services', 'other:\n  dev:\n    build:\n      args:\n        PLAYWRIGHT_VERSION: "1.64.1"\n'],
    ['dev', 'services:\n  web:\n    build:\n      args:\n        PLAYWRIGHT_VERSION: "1.64.1"\n'],
    ['build', 'services:\n  dev:\n    image: x\n    args:\n      PLAYWRIGHT_VERSION: "1.64.1"\n'],
    ['args', 'services:\n  dev:\n    build:\n      PLAYWRIGHT_VERSION: "1.64.1"\n'],
  ])('gives undefined when the %s level is missing', (_level, text) => {
    expect(readBuildArgument(text)).toBeUndefined();
  });

  it('does not read a PLAYWRIGHT_VERSION line in another service', () => {
    const text =
      'services:\n  web:\n    build:\n      args:\n        PLAYWRIGHT_VERSION: "9.9.9"\n' +
      '  dev:\n    build:\n      args:\n        OTHER: 1\n';
    expect(readBuildArgument(text)).toBeUndefined();
  });

  it('reads dev, not another service, when both set the argument', () => {
    const text =
      'services:\n  web:\n    build:\n      args:\n        PLAYWRIGHT_VERSION: "9.9.9"\n' +
      '  dev:\n    build:\n      args:\n        PLAYWRIGHT_VERSION: "1.64.1"\n';
    expect(readBuildArgument(text)).toBe('1.64.1');
  });

  it.each([
    ['beside args under build', 'services:\n  dev:\n    build:\n      PLAYWRIGHT_VERSION: "1.64.1"\n      args:\n        OTHER: 1\n'],
    ['under dev, outside build', 'services:\n  dev:\n    PLAYWRIGHT_VERSION: "1.64.1"\n    build:\n      args:\n        OTHER: 1\n'],
    ['at the top level', 'PLAYWRIGHT_VERSION: "1.64.1"\nservices:\n  dev:\n    build:\n      args:\n        OTHER: 1\n'],
    ['one level deeper than args', 'services:\n  dev:\n    build:\n      args:\n        OTHER:\n          PLAYWRIGHT_VERSION: "1.64.1"\n'],
  ])('does not read a PLAYWRIGHT_VERSION line at the wrong level (%s)', (_label, text) => {
    expect(readBuildArgument(text)).toBeUndefined();
  });

  it('does not read a PLAYWRIGHT_VERSION line inside dockerfile_inline', () => {
    const text =
      'services:\n  dev:\n    build:\n      args:\n        OTHER: 1\n' +
      '      dockerfile_inline: |\n        FROM node\n        PLAYWRIGHT_VERSION: "1.64.1"\n';
    expect(readBuildArgument(text)).toBeUndefined();
  });

  it('does not read args written inside a block scalar', () => {
    const text =
      'services:\n  dev:\n    build:\n      dockerfile_inline: |\n        args:\n          PLAYWRIGHT_VERSION: "1.64.1"\n';
    expect(readBuildArgument(text)).toBeUndefined();
  });

  it('does not read args that are a block scalar or a flow value', () => {
    expect(readBuildArgument('services:\n  dev:\n    build:\n      args: |\n        PLAYWRIGHT_VERSION: "1.64.1"\n')).toBeUndefined();
    expect(readBuildArgument('services:\n  dev:\n    build:\n      args: { PLAYWRIGHT_VERSION: "1.64.1" }\n')).toBeUndefined();
  });
});

describe('a version mismatch between package.json and compose.yaml', () => {
  it('fails when the compose argument differs from package.json', () => {
    const imageVersion = readBuildArgument(composeWithArgs('PLAYWRIGHT_VERSION: "1.64.2"'));
    const problems = versionProblems('1.64.1', imageVersion);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('package.json has 1.64.1 but compose.yaml has 1.64.2');
  });

  it('fails as missing when services.dev.build.args has no PLAYWRIGHT_VERSION', () => {
    const imageVersion = readBuildArgument('services:\n  web:\n    build:\n      args:\n        PLAYWRIGHT_VERSION: "1.64.1"\n');
    expect(versionProblems('1.64.1', imageVersion)).toEqual([
      'the PLAYWRIGHT_VERSION build argument is missing from compose.yaml',
    ]);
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
  it('finds an exact build argument in compose.yaml', () => {
    const imageVersion = readBuildArgument(composeText);
    expect(imageVersion).toBeDefined();
    expect(isExactSemver(imageVersion ?? '')).toBe(true);
  });

  it('finds @playwright/test in devDependencies', () => {
    expect(manifest.devDependencies?.['@playwright/test']).toBeDefined();
  });

  it('has one exact version in both package.json and compose.yaml', () => {
    const problems = versionProblems(manifest.devDependencies?.['@playwright/test'], readBuildArgument(composeText));
    expect(problems).toEqual([]);
  });
});
