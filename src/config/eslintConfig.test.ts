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
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((message) => message.ruleId ?? 'parse-error');
}

describe('dynamic imports of the restricted packages', () => {
  it.each([
    "void import('hyperformula');",
    "void import('hyperformula/es/index.js');",
    "void import('xlsx');",
    "void import('xlsx/xlsx.mjs');",
  ])('are blocked outside the adapters: %s', async (code) => {
    expect(await rulesFor(code, OTHER)).toContain('no-restricted-syntax');
  });

  it('are blocked in the other package adapter', async () => {
    expect(await rulesFor("void import('xlsx');", HYPERFORMULA_ADAPTER)).toContain('no-restricted-syntax');
    expect(await rulesFor("void import('hyperformula');", SHEETJS_ADAPTER)).toContain('no-restricted-syntax');
  });

  it('are allowed in the package own adapter, subpaths included', async () => {
    expect(await rulesFor("void import('hyperformula/es/index.js');", HYPERFORMULA_ADAPTER)).not.toContain(
      'no-restricted-syntax',
    );
    expect(await rulesFor("void import('xlsx/xlsx.mjs');", SHEETJS_ADAPTER)).not.toContain('no-restricted-syntax');
  });

  it('leave other dynamic imports alone', async () => {
    expect(await rulesFor("void import('./other');", OTHER)).not.toContain('no-restricted-syntax');
    expect(await rulesFor("void import('xlsx-extra');", OTHER)).not.toContain('no-restricted-syntax');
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

describe('network APIs reached through a global object', () => {
  it.each([
    'window.WebSocket;',
    'globalThis.XMLHttpRequest;',
    'self.EventSource;',
    'self.importScripts;',
    'globalThis.fetch;',
    'self.fetch;',
    'navigator.sendBeacon;',
  ])('are blocked outside the allowed files: %s', async (code) => {
    expect(await rulesFor(code, OTHER)).toContain('no-restricted-properties');
  });

  it('allow fetch, but nothing else, in fetchSample.ts', async () => {
    expect(await rulesFor('globalThis.fetch;', FETCH_SAMPLE)).not.toContain('no-restricted-properties');
    expect(await rulesFor('window.WebSocket;', FETCH_SAMPLE)).toContain('no-restricted-properties');
    expect(await rulesFor('navigator.sendBeacon;', FETCH_SAMPLE)).toContain('no-restricted-properties');
  });
});
