// Class coverage (guided-check-ui task 27, IAC-735). Every class name that a non-test .tsx file
// under src/app puts on an element must appear in a selector of src/app/styles/*.css. On main
// c0d3bf8 about 110 of 181 classes had no rule, so the guided screens rendered unstyled and no test
// noticed.
//
// How it reads the source: for each `className=` it takes a string, or the text of a `{...}`
// expression, or, when the expression is a bare name, the `const` of that name. From that text it
// takes the words of every string and template literal. A word with a `${...}` in it is a template
// prefix (`tint-`, `tile-`, `verdict-`, `overview-rule-`, `drop-zone-`); the prefix is expanded
// with the values of the union type that feeds it, read from the source files named in
// PREFIX_SOURCES. A prefix with no entry there fails the test, so a new template cannot slip past.
//
// Limits: a text scan, not a TypeScript or CSS parser. A class counts as covered when it appears in
// any selector, including as an ancestor part. It shows that a rule exists, not what it paints.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const STYLES = fileURLToPath(new URL('./', import.meta.url));
const APP = fileURLToPath(new URL('../', import.meta.url));
const SRC = fileURLToPath(new URL('../../', import.meta.url));

interface PrefixSource {
  readonly file: string; // relative to src/
  readonly marker: string; // text that starts the union declaration
}

// Where the values behind each `${...}` prefix come from.
const PREFIX_SOURCES: Readonly<Record<string, PrefixSource>> = {
  'tint-': { file: 'app/parts/TintedCard.tsx', marker: 'export type Tint =' },
  'tile-': { file: 'rules/view/mapTiles.ts', marker: 'export type TileClass =' },
  'verdict-': { file: 'app/guided/screenTypes.ts', marker: 'export type Verdict =' },
  'overview-rule-': { file: 'app/guided/screenTypes.ts', marker: 'export type Verdict =' },
  'drop-zone-': { file: 'app/DropZone.tsx', marker: "variant?:" },
};

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...sourceFiles(path));
    else if (name.endsWith('.tsx') && !/\.test\.tsx$/.test(name)) found.push(path);
  }
  return found;
}

function unionValues(source: string, marker: string): string[] {
  const at = source.indexOf(marker);
  if (at < 0) throw new Error(`No "${marker}" in the source.`);
  const end = source.indexOf(';', at);
  return [...source.slice(at + marker.length, end).matchAll(/['"]([\w-]+)['"]/g)].map((m) => m[1] ?? '');
}

// The text from an opening brace to its match (the brace at `open` included), skipping strings.
function balanced(text: string, open: number): string {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (quote !== '') {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}

// The texts that carry class names: the value after each `className=`, and the right side of a
// `const` when the value is a bare name.
function classTexts(source: string): string[] {
  const texts: string[] = [];
  for (const m of source.matchAll(/className=/g)) {
    const at = (m.index ?? 0) + m[0].length;
    const ch = source[at];
    if (ch === '"') {
      texts.push(source.slice(at, source.indexOf('"', at + 1) + 1));
    } else if (ch === '{') {
      const expr = balanced(source, at);
      texts.push(expr);
      const name = /^\{\s*([A-Za-z_]\w*)\s*\}$/.exec(expr)?.[1];
      if (name !== undefined) {
        const decl = new RegExp(`(?:const|let)\\s+${name}\\s*=\\s*`).exec(source);
        if (decl !== null) {
          const from = decl.index + decl[0].length;
          texts.push(source.slice(from, source.indexOf(';\n', from)));
        }
      }
    }
  }
  return texts;
}

const WORD = /^[a-z][a-z0-9-]*$/;

interface Found {
  readonly literals: Set<string>;
  readonly prefixes: Map<string, boolean>; // prefix -> the values have '_' turned into '-'
}

// Words of every string and template literal in the text. A template word with `${...}` gives a prefix.
function collect(text: string, into: Found): void {
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, i + 1);
      for (const word of text.slice(i + 1, end).split(/\s+/)) if (WORD.test(word)) into.literals.add(word);
      i = end;
    } else if (ch === '`') {
      let literal = '';
      let j = i + 1;
      let dashed = false;
      while (j < text.length && text[j] !== '`') {
        if (text[j] === '$' && text[j + 1] === '{') {
          const expr = balanced(text, j + 1);
          if (expr.includes('replace(')) dashed = true;
          literal += '\uE000';
          collect(expr.slice(1, -1), into);
          j += 1 + expr.length;
        } else {
          literal += text[j];
          j += 1;
        }
      }
      for (const word of literal.split(/\s+/)) {
        const cut = word.indexOf('\uE000');
        if (cut < 0) {
          if (WORD.test(word)) into.literals.add(word);
        } else if (cut > 0 && WORD.test(word.slice(0, cut)) && /^\uE000+$/.test(word.slice(cut))) {
          // `step-item${cond ? ' on' : ''}`: a word with no trailing hyphen is a whole class, and the
          // expression adds separate words (collected above). `tile-${x}` is a prefix.
          const head = word.slice(0, cut);
          if (head.endsWith('-')) into.prefixes.set(head, dashed);
          else into.literals.add(head);
        } else if (cut > 0) {
          throw new Error(`A class with a template part that is not a prefix: ${word}`);
        }
      }
      i = j;
    }
  }
}

export interface ClassUse {
  readonly name: string;
  readonly files: string[];
}

// Every concrete class that the given sources use, with the files that use it.
export function usedClasses(files: ReadonlyMap<string, string>, read: (relative: string) => string): ClassUse[] {
  const uses = new Map<string, Set<string>>();
  const add = (name: string, file: string): void => {
    uses.set(name, (uses.get(name) ?? new Set<string>()).add(file));
  };
  for (const [file, source] of files) {
    const found: Found = { literals: new Set(), prefixes: new Map() };
    for (const text of classTexts(source)) collect(text, found);
    for (const name of found.literals) add(name, file);
    for (const [prefix, dashed] of found.prefixes) {
      const from = PREFIX_SOURCES[prefix];
      if (from === undefined) throw new Error(`No value list for the class prefix "${prefix}" (${file}).`);
      for (const value of unionValues(read(from.file), from.marker)) {
        add(`${prefix}${dashed ? value.replace(/_/g, '-') : value}`, file);
      }
    }
  }
  return [...uses].map(([name, set]) => ({ name, files: [...set].sort() })).sort((a, b) => a.name.localeCompare(b.name));
}

// Class names that appear in a selector (the text before a `{`), comments removed.
export function styledClasses(css: string): Set<string> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = new Set<string>();
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{') {
      const prelude = text.slice(start, i);
      if (!prelude.trim().startsWith('@')) {
        for (const c of prelude.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) found.add(c[1] ?? '');
      }
      start = i + 1;
    } else if (ch === '}' || ch === ';') {
      start = i + 1;
    }
  }
  return found;
}

export function missingClasses(uses: readonly ClassUse[], css: string): ClassUse[] {
  const styled = styledClasses(css);
  return uses.filter((use) => !styled.has(use.name));
}

const readSrc = (relative: string): string => readFileSync(join(SRC, relative), 'utf8');
const sources = new Map<string, string>(
  sourceFiles(APP).map((path) => [path.slice(SRC.length), readFileSync(path, 'utf8')]),
);
const CSS = readdirSync(STYLES)
  .filter((name) => name.endsWith('.css'))
  .sort()
  .map((name) => readFileSync(join(STYLES, name), 'utf8'))
  .join('\n');

describe('class coverage', () => {
  const uses = usedClasses(sources, readSrc);

  it('reads a large set of classes from the sources', () => {
    expect(uses.length).toBeGreaterThan(150);
    const names = uses.map((u) => u.name);
    for (const expected of [
      'app-page', 'step-track', 'card', 'tint-cant_test', 'tile-cannotTest', 'verdict-needs-fix',
      'overview-rule-cant-test', 'drop-zone-recheck', 'step-current', 'step-unavailable', 'drop-zone-over',
    ]) {
      expect(names, expected).toContain(expected);
    }
  });

  it('has a rule in src/app/styles/*.css for every class under src/app', () => {
    const missing = missingClasses(uses, CSS).map((use) => `${use.name} (${use.files.join(', ')})`);
    expect(missing).toEqual([]);
  });
});

describe('class coverage, self-check', () => {
  const planted = new Map<string, string>([
    ['app/Planted.tsx', 'export const P = () => <div className="planted-unknown-class card">x</div>;'],
  ]);

  it('reports a planted class that has no rule', () => {
    const missing = missingClasses(usedClasses(planted, readSrc), '.card { margin: 0; }');
    expect(missing.map((u) => u.name)).toEqual(['planted-unknown-class']);
  });

  it('expands a template prefix and a const used as the class name', () => {
    const files = new Map<string, string>([
      [
        'app/Planted.tsx',
        'const cls = `row${a ? \' row-on\' : \'\'}`;\nexport const P = () => <i className={cls}><b className={`tint-${t}`} /></i>;',
      ],
    ]);
    const names = usedClasses(files, readSrc).map((u) => u.name);
    expect(names).toEqual(expect.arrayContaining(['row', 'row-on', 'tint-neutral', 'tint-cant_test', 'tint-needs_fix']));
    expect(missingClasses(usedClasses(files, readSrc), '.row, .row-on, .tint-neutral {}').map((u) => u.name)).toEqual([
      'tint-broken', 'tint-cant_test', 'tint-holds', 'tint-needs_fix',
    ]);
  });

  it('refuses a template prefix it has no values for', () => {
    const files = new Map<string, string>([['app/Planted.tsx', 'export const P = () => <i className={`zzz-${v}`} />;']]);
    expect(() => usedClasses(files, readSrc)).toThrow('zzz-');
  });

  it('reads selectors, not declarations, url() or at-rule preludes', () => {
    const css = '.a .b:hover, .c > .d { content: ".e"; background: url(/fonts/x.woff2); }\n@media (max-width: 640px) { .f { margin: 0; } }';
    expect([...styledClasses(css)].sort()).toEqual(['a', 'b', 'c', 'd', 'f']);
  });
});
