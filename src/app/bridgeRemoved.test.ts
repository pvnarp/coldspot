// Task 17.1: the temporary bridge of task 6.4 is gone. The scan reads src/, e2e/, e2e-rules/ and
// e2e-guided/ with node:fs (a missing folder is skipped). It fails if the bridge file exists, and on
// any import or from line that names it. The name is written in two parts so this file does not
// match itself. Limit: a text scan of import and from lines, not a module graph.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const NAME = 'Legacy' + 'Body';
const FOLDERS = ['src', 'e2e', 'e2e-rules', 'e2e-guided'];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry)) out.push(path);
  }
  return out;
}

function namesBridge(line: string): boolean {
  return line.includes(NAME) && (/^\s*import\b/.test(line) || /\bfrom\b/.test(line) || /\bimport\s*\(/.test(line));
}

describe('the bridge is removed (task 17.1)', () => {
  it('has no bridge file', () => {
    expect(existsSync(join('src', 'app', `${NAME}.tsx`))).toBe(false);
  });

  it('scans a non-empty set of files', () => {
    expect(FOLDERS.flatMap(filesUnder).length).toBeGreaterThan(100);
  });

  it('has no import or from line that names the bridge', () => {
    const hits: string[] = [];
    for (const file of FOLDERS.flatMap(filesUnder)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (namesBridge(line)) hits.push(`${file}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it('the line check fires on planted imports and ignores a comment', () => {
    expect(namesBridge(`import { ${NAME} } from './${NAME}';`)).toBe(true);
    expect(namesBridge(`} from './${NAME}';`)).toBe(true);
    expect(namesBridge(`const m = await import('./${NAME}');`)).toBe(true);
    expect(namesBridge(`// the ${NAME} bridge is gone`)).toBe(false);
  });
});
