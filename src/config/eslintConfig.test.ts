import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// Task 1.1: the restricted imports and network globals are enforced by the
// repo's real eslint.config.js. Each case lints a snippet under a file path
// and checks which rules fire. Loading the config takes a moment.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

const SHEETJS_ADAPTER = 'src/import/sheetjsAdapter.ts';
const HYPERFORMULA_ADAPTER = 'src/engine/hyperformulaAdapter.ts';
const FETCH_SAMPLE = 'src/net/fetchSample.ts';
const OTHER = 'src/other/example.ts';

let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint();
});

async function rulesFor(code: string, filePath: string): Promise<readonly string[]> {
  if (await eslint.isPathIgnored(filePath)) {
    throw new Error(`rulesFor: ${filePath} is ignored by the ESLint config, so the result would prove nothing`);
  }
  const [result] = await eslint.lintText(code, { filePath });
  if (result === undefined) {
    throw new Error(`rulesFor: ESLint returned no result for ${filePath}`);
  }
  const fatal = result.messages.find((message) => message.fatal === true);
  if (fatal !== undefined) {
    throw new Error(`rulesFor: fatal ESLint message for ${filePath}: ${fatal.message}`);
  }
  return result.messages.map((message) => message.ruleId ?? 'no-rule-id');
}

describe('dynamic imports of the restricted packages', () => {
  it.each([
    "void import('hyperformula');",
    "void import('hyperformula/es/index.js');",
    "void import('xlsx');",
    "void import('xlsx/xlsx.mjs');",
    'void import(`hyperformula`);',
    'void import(`hyperformula/es/index.js`);',
    'void import(`xlsx`);',
    'void import(`xlsx/xlsx.mjs`);',
  ])('are blocked outside the adapters: %s', async (code) => {
    expect(await rulesFor(code, OTHER)).toContain('no-restricted-syntax');
  });

  it('are blocked in the other package adapter', async () => {
    expect(await rulesFor("void import('xlsx');", HYPERFORMULA_ADAPTER)).toContain('no-restricted-syntax');
    expect(await rulesFor("void import('hyperformula');", SHEETJS_ADAPTER)).toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`xlsx`);', HYPERFORMULA_ADAPTER)).toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`xlsx/xlsx.mjs`);', HYPERFORMULA_ADAPTER)).toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`hyperformula`);', SHEETJS_ADAPTER)).toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`hyperformula/es/index.js`);', SHEETJS_ADAPTER)).toContain(
      'no-restricted-syntax',
    );
  });

  it('are allowed in the package own adapter, subpaths included', async () => {
    expect(await rulesFor("void import('hyperformula/es/index.js');", HYPERFORMULA_ADAPTER)).not.toContain(
      'no-restricted-syntax',
    );
    expect(await rulesFor("void import('xlsx/xlsx.mjs');", SHEETJS_ADAPTER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`hyperformula`);', HYPERFORMULA_ADAPTER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`hyperformula/es/index.js`);', HYPERFORMULA_ADAPTER)).not.toContain(
      'no-restricted-syntax',
    );
    expect(await rulesFor('void import(`xlsx`);', SHEETJS_ADAPTER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`xlsx/xlsx.mjs`);', SHEETJS_ADAPTER)).not.toContain('no-restricted-syntax');
  });

  it('leave other dynamic imports alone', async () => {
    expect(await rulesFor("void import('./other');", OTHER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor("void import('xlsx-extra');", OTHER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`xlsx-extra`);', OTHER)).not.toContain('no-restricted-syntax');
  });
});

describe('dynamic imports with a wrapped specifier', () => {
  const wrapped = (name: string): readonly string[] => [
    `void import('${name}' as const);`,
    `void import('${name}' satisfies string);`,
    `void import('${name}'!);`,
    `void import('${name}' as const satisfies string);`,
    `void import(\`${name}\` as const);`,
    `void import(\`${name}\` satisfies string);`,
    `void import(\`${name}/sub/index.js\` as const);`,
  ];

  it.each([...wrapped('hyperformula'), ...wrapped('xlsx')])('are blocked outside the adapters: %s', async (code) => {
    expect(await rulesFor(code, OTHER)).toContain('no-restricted-syntax');
  });

  it('are blocked in the other package adapter', async () => {
    for (const code of wrapped('xlsx')) {
      expect(await rulesFor(code, HYPERFORMULA_ADAPTER)).toContain('no-restricted-syntax');
    }
    for (const code of wrapped('hyperformula')) {
      expect(await rulesFor(code, SHEETJS_ADAPTER)).toContain('no-restricted-syntax');
    }
  });

  it('are allowed in the package own adapter', async () => {
    for (const code of wrapped('hyperformula')) {
      expect(await rulesFor(code, HYPERFORMULA_ADAPTER)).not.toContain('no-restricted-syntax');
    }
    for (const code of wrapped('xlsx')) {
      expect(await rulesFor(code, SHEETJS_ADAPTER)).not.toContain('no-restricted-syntax');
    }
  });

  it('leave other wrapped dynamic imports alone', async () => {
    expect(await rulesFor("void import('./other' as const);", OTHER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor("void import('xlsx-extra' as const);", OTHER)).not.toContain('no-restricted-syntax');
  });
});

describe('other module file extensions', () => {
  const MTS = 'src/other/example.mts';
  const CTS = 'src/other/example.cts';
  const JS = 'src/other/example.js';
  const MJS = 'src/other/example.mjs';
  const CJS = 'src/other/example.cjs';
  const JSX = 'src/other/example.jsx';

  it.each([MTS, CTS])('block static imports in %s', async (filePath) => {
    expect(await rulesFor("import 'hyperformula';", filePath)).toContain('no-restricted-imports');
    expect(await rulesFor("import 'xlsx/xlsx.mjs';", filePath)).toContain('no-restricted-imports');
  });

  it.each([MTS, CTS])('block dynamic imports, wrapped ones included, in %s', async (filePath) => {
    expect(await rulesFor("void import('hyperformula');", filePath)).toContain('no-restricted-syntax');
    expect(await rulesFor("void import('xlsx' as const);", filePath)).toContain('no-restricted-syntax');
    expect(await rulesFor('void import(`xlsx` satisfies string);', filePath)).toContain('no-restricted-syntax');
  });

  it.each([MTS, CTS])('block network globals and properties in %s', async (filePath) => {
    expect(await rulesFor('fetch;', filePath)).toContain('no-restricted-globals');
    expect(await rulesFor('window.WebSocket;', filePath)).toContain('no-restricted-properties');
    expect(await rulesFor('navigator.sendBeacon;', filePath)).toContain('no-restricted-properties');
  });

  it.each([JS, MJS, CJS, JSX])('block imports and network APIs in %s', async (filePath) => {
    expect(await rulesFor("import 'hyperformula';", filePath)).toContain('no-restricted-imports');
    expect(await rulesFor("void import('xlsx');", filePath)).toContain('no-restricted-syntax');
    expect(await rulesFor('fetch;', filePath)).toContain('no-restricted-globals');
    expect(await rulesFor('self.fetch;', filePath)).toContain('no-restricted-properties');
  });
});

describe('static imports of the restricted packages', () => {
  it('are blocked outside the adapters, subpaths included', async () => {
    expect(await rulesFor("import 'hyperformula';", OTHER)).toContain('no-restricted-imports');
    expect(await rulesFor("import 'xlsx/xlsx.mjs';", OTHER)).toContain('no-restricted-imports');
    expect(await rulesFor("import 'xlsx';", HYPERFORMULA_ADAPTER)).toContain('no-restricted-imports');
  });

  it('are allowed in the package own adapter', async () => {
    expect(await rulesFor("import 'xlsx';", SHEETJS_ADAPTER)).not.toContain('no-restricted-imports');
    expect(await rulesFor("import 'hyperformula';", HYPERFORMULA_ADAPTER)).not.toContain('no-restricted-imports');
  });
});

describe('type-only imports of the restricted packages', () => {
  it.each([
    "export type Engine = import('hyperformula').HyperFormula;",
    "export type Engine = import('hyperformula/es/index.js').HyperFormula;",
    "export type Book = import('xlsx').WorkBook;",
    "export type Book = import('xlsx/xlsx.mjs').WorkBook;",
    "import type { HyperFormula } from 'hyperformula';\nexport type E = HyperFormula;",
    "import type { WorkBook } from 'xlsx';\nexport type B = WorkBook;",
    "import type { WorkBook } from 'xlsx/xlsx.mjs';\nexport type B = WorkBook;",
  ])('are blocked outside the adapters: %s', async (code) => {
    const rules = await rulesFor(code, OTHER);
    expect(rules.some((rule) => rule === 'no-restricted-syntax' || rule === 'no-restricted-imports')).toBe(true);
  });

  it('are blocked in the other package adapter', async () => {
    expect(await rulesFor("export type B = import('xlsx').WorkBook;", HYPERFORMULA_ADAPTER)).toContain(
      'no-restricted-syntax',
    );
    expect(await rulesFor("export type E = import('hyperformula').HyperFormula;", SHEETJS_ADAPTER)).toContain(
      'no-restricted-syntax',
    );
    expect(await rulesFor("import type { WorkBook } from 'xlsx';\nexport type B = WorkBook;", HYPERFORMULA_ADAPTER)).toContain(
      'no-restricted-imports',
    );
    expect(
      await rulesFor("import type { HyperFormula } from 'hyperformula';\nexport type E = HyperFormula;", SHEETJS_ADAPTER),
    ).toContain('no-restricted-imports');
  });

  it('are allowed in the package own adapter', async () => {
    const hf = await rulesFor("export type E = import('hyperformula').HyperFormula;", HYPERFORMULA_ADAPTER);
    expect(hf).not.toContain('no-restricted-syntax');
    const xl = await rulesFor("export type B = import('xlsx/xlsx.mjs').WorkBook;", SHEETJS_ADAPTER);
    expect(xl).not.toContain('no-restricted-syntax');
    expect(
      await rulesFor("import type { HyperFormula } from 'hyperformula';\nexport type E = HyperFormula;", HYPERFORMULA_ADAPTER),
    ).not.toContain('no-restricted-imports');
    expect(await rulesFor("import type { WorkBook } from 'xlsx';\nexport type B = WorkBook;", SHEETJS_ADAPTER)).not.toContain(
      'no-restricted-imports',
    );
  });

  it('leave other type imports alone', async () => {
    expect(await rulesFor("export type T = import('./other').T;", OTHER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor("export type T = import('xlsx-extra').T;", OTHER)).not.toContain('no-restricted-syntax');
  });
});

describe('console calls through a global object', () => {
  const SAFE_LOG = 'src/log/safeLog.ts';

  it.each([
    'export function f(e: unknown): void { window.console.error(e); }',
    'export function f(x: unknown): void { globalThis.console.log(x); }',
    'export function f(x: unknown): void { self.console.warn(x); }',
    'export function f(x: unknown): void { console.log(x); }',
  ])('are blocked in an ordinary source file: %s', async (code) => {
    const rules = await rulesFor(code, OTHER);
    expect(rules.some((rule) => rule === 'no-restricted-properties' || rule === 'no-console')).toBe(true);
  });

  it('are allowed in src/log/safeLog.ts', async () => {
    expect(
      await rulesFor('export function f(e: unknown): void { window.console.error(e); }', SAFE_LOG),
    ).toEqual([]);
    expect(
      await rulesFor('export function f(x: unknown): void { globalThis.console.log(x); }', SAFE_LOG),
    ).toEqual([]);
  });

  it('still block network APIs in src/log/safeLog.ts', async () => {
    expect(await rulesFor('window.WebSocket;', SAFE_LOG)).toContain('no-restricted-properties');
  });
});

describe('network APIs reached through a global object', () => {
  it.each([
    'window.WebSocket;',
    'globalThis.XMLHttpRequest;',
    'self.EventSource;',
    'self.importScripts;',
    'globalThis.fetch;',
    'self.fetch;',
    'navigator.sendBeacon;',
    'window.navigator.sendBeacon;',
    'globalThis.navigator.sendBeacon;',
    'self.navigator.sendBeacon;',
  ])('are blocked outside the allowed files: %s', async (code) => {
    expect(await rulesFor(code, OTHER)).toContain('no-restricted-properties');
  });

  it('allow fetch, but nothing else, in fetchSample.ts', async () => {
    expect(await rulesFor('globalThis.fetch;', FETCH_SAMPLE)).not.toContain('no-restricted-properties');
    expect(await rulesFor('window.WebSocket;', FETCH_SAMPLE)).toContain('no-restricted-properties');
    expect(await rulesFor('navigator.sendBeacon;', FETCH_SAMPLE)).toContain('no-restricted-properties');
    expect(await rulesFor('window.navigator.sendBeacon;', FETCH_SAMPLE)).toContain('no-restricted-properties');
  });
});

describe('console access in src/worker/lockdown.ts', () => {
  const LOCKDOWN = 'src/worker/lockdown.ts';

  it.each([
    'export function f(e: unknown): void { self.console.error(e); }',
    'export function f(e: unknown): void { window.console.error(e); }',
    'export function f(e: unknown): void { globalThis.console.error(e); }',
    'export function f(e: unknown): void { const { error } = console; error(e); }',
  ])('is blocked: %s', async (code) => {
    const rules = await rulesFor(code, LOCKDOWN);
    expect(rules.some((rule) => rule === 'no-restricted-properties' || rule === 'no-restricted-globals')).toBe(true);
  });

  it('still allows the network APIs it replaces', async () => {
    for (const code of [
      'fetch;',
      'XMLHttpRequest;',
      'WebSocket;',
      'EventSource;',
      'importScripts;',
      'self.fetch;',
      'globalThis.WebSocket;',
      'self.importScripts;',
    ]) {
      const rules = await rulesFor(code, LOCKDOWN);
      expect(rules).not.toContain('no-restricted-properties');
      expect(rules).not.toContain('no-restricted-globals');
    }
  });
});

describe('the bare console global', () => {
  const SAFE_LOG = 'src/log/safeLog.ts';

  it.each([
    'const { error: reportError } = console;\nexport function f(e: unknown): void { reportError(e); }',
    'const c = console;\nexport function f(e: unknown): void { c.error(e); }',
    'export const c = console;',
  ])('is blocked in an ordinary source file: %s', async (code) => {
    expect(await rulesFor(code, OTHER)).toContain('no-restricted-globals');
  });

  it('is allowed in src/log/safeLog.ts for destructuring and aliasing', async () => {
    expect(
      await rulesFor(
        'const { error: reportError } = console;\nexport function f(e: unknown): void { reportError(e); }',
        SAFE_LOG,
      ),
    ).toEqual([]);
    expect(
      await rulesFor('const c = console;\nexport function f(e: unknown): void { c.error(e); }', SAFE_LOG),
    ).toEqual([]);
  });

  it('is allowed in test files and under scripts/', async () => {
    expect(await rulesFor('const c = console;\nexport const d = c;', 'src/other/example.test.ts')).not.toContain(
      'no-restricted-globals',
    );
    expect(await rulesFor('const c = console;\nexport const d = c;', 'scripts/example.ts')).not.toContain(
      'no-restricted-globals',
    );
  });
});
