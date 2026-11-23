import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const networkGlobals = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'];

const restrictGlobals = (allowed = []) =>
  networkGlobals
    .filter((name) => !allowed.includes(name))
    .map((name) => ({
      name,
      message: `${name} is disabled. Only the allowed modules may use it.`,
    }));

// Property access that would reach the same APIs through a global object,
// such as window.WebSocket or globalThis.fetch.
const restrictProperties = (allowed = []) => [
  ...['globalThis', 'self', 'window'].flatMap((object) =>
    networkGlobals
      .filter((property) => !allowed.includes(property))
      .map((property) => ({
        object,
        property,
        message: `${property} is disabled. Only the allowed modules may use it.`,
      })),
  ),
  // Any x.sendBeacon, so navigator, window.navigator, globalThis.navigator and
  // self.navigator are all caught.
  {
    property: 'sendBeacon',
    message: 'sendBeacon is disabled.',
  },
];

// Dynamic import('hyperformula') and import('xlsx'), subpaths included, which
// no-restricted-imports does not see. Both the string form and a template
// literal with no expressions, import(`xlsx`), are matched. The regex uses \x2f
// for the slash because an esquery regex cannot contain a literal slash.
const restrictDynamicImports = (allowed = []) =>
  ['hyperformula', 'xlsx']
    .filter((name) => !allowed.includes(name))
    .flatMap((name) => [
      {
        selector: `ImportExpression[source.value=/^${name}(\\x2f.*)?$/]`,
        message: `Import ${name} only from its adapter file.`,
      },
      {
        selector: `ImportExpression[source.type="TemplateLiteral"][source.expressions.length=0][source.quasis.0.value.cooked=/^${name}(\\x2f.*)?$/]`,
        message: `Import ${name} only from its adapter file.`,
      },
    ]);

// Only the named adapter may import its package. Subpath imports are blocked
// everywhere else too, for both packages.
const restrictImports = (allowed = []) => ({
  paths: ['hyperformula', 'xlsx']
    .filter((name) => !allowed.includes(name))
    .map((name) => ({
      name,
      message: `Import ${name} only from its adapter file.`,
    })),
  patterns: ['hyperformula', 'xlsx']
    .filter((name) => !allowed.includes(name))
    .map((name) => ({
      group: [`${name}/*`],
      message: `Import ${name} only from its adapter file.`,
    })),
});

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'test-results/**', 'playwright-report/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.worker },
    },
    rules: {
      'no-console': 'error',
      'no-restricted-globals': ['error', ...restrictGlobals()],
      'no-restricted-properties': ['error', ...restrictProperties()],
      'no-restricted-syntax': ['error', ...restrictDynamicImports()],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      'no-restricted-imports': ['error', restrictImports()],
    },
  },
  {
    files: ['eslint.config.js', 'vite.config.ts', 'vitest.config.ts', 'scripts/**'],
    languageOptions: { globals: { ...globals.node } },
  },
  // Adapters: each package may be imported only from its own adapter file.
  {
    files: ['src/import/sheetjsAdapter.ts'],
    rules: {
      'no-restricted-imports': ['error', restrictImports(['xlsx'])],
      'no-restricted-syntax': ['error', ...restrictDynamicImports(['xlsx'])],
    },
  },
  {
    files: ['src/engine/hyperformulaAdapter.ts'],
    rules: {
      'no-restricted-imports': ['error', restrictImports(['hyperformula'])],
      'no-restricted-syntax': ['error', ...restrictDynamicImports(['hyperformula'])],
    },
  },
  // Exceptions: the only places allowed to touch the restricted APIs.
  {
    files: ['src/log/safeLog.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['src/net/fetchSample.ts'],
    rules: {
      'no-restricted-globals': ['error', ...restrictGlobals(['fetch'])],
      'no-restricted-properties': ['error', ...restrictProperties(['fetch'])],
    },
  },
  {
    files: ['src/worker/lockdown.ts', '**/*.test.{ts,tsx}', 'scripts/**'],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },
);
