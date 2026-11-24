import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const networkGlobals = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts'];

// The bare console global is restricted too, so destructuring and aliasing such
// as const { error } = console or const c = console fail lint. no-console sees
// only member access. Only src/log/safeLog.ts may use the bare console.
const restrictGlobals = (allowed = [], { console: blockConsole = true } = {}) => [
  ...networkGlobals
    .filter((name) => !allowed.includes(name))
    .map((name) => ({
      name,
      message: `${name} is disabled. Only the allowed modules may use it.`,
    })),
  ...(blockConsole ? [{ name: 'console', message: 'Write to the console only from src/log/safeLog.ts.' }] : []),
];

// Console access through a global object, such as window.console.error(e).
const restrictConsoleProperties = () =>
  ['globalThis', 'self', 'window'].map((object) => ({
    object,
    property: 'console',
    message: 'Write to the console only from src/log/safeLog.ts.',
  }));

// Property access that would reach the same APIs through a global object,
// such as window.WebSocket or globalThis.fetch.
// Console calls through a global object, such as window.console.error(e), are
// blocked too, because no-console sees only the bare console variable. Only
// src/log/safeLog.ts may write to the console.
const restrictProperties = (allowed = [], { console: blockConsole = true } = {}) => [
  ...['globalThis', 'self', 'window'].flatMap((object) => [
    ...networkGlobals
      .filter((property) => !allowed.includes(property))
      .map((property) => ({
        object,
        property,
        message: `${property} is disabled. Only the allowed modules may use it.`,
      })),
    ...(blockConsole
      ? [{ object, property: 'console', message: 'Write to the console only from src/log/safeLog.ts.' }]
      : []),
  ]),
  // Any x.sendBeacon, so navigator, window.navigator, globalThis.navigator and
  // self.navigator are all caught.
  {
    property: 'sendBeacon',
    message: 'sendBeacon is disabled.',
  },
];

// Dynamic import('hyperformula') and import('xlsx'), subpaths included, which
// no-restricted-imports does not see. Both the string form and a template
// literal with no expressions, import(`xlsx`), are matched, also when the
// specifier is wrapped in `as`, `satisfies` or a non-null `!`, up to three
// levels deep, such as import('xlsx' as const). In the AST the wrapped
// specifier sits under source.expression. The regex uses \x2f for the slash
// because an esquery regex cannot contain a literal slash.
const WRAPPER_DEPTHS = [0, 1, 2, 3];

const restrictDynamicImports = (allowed = []) =>
  ['hyperformula', 'xlsx']
    .filter((name) => !allowed.includes(name))
    .flatMap((name) =>
      WRAPPER_DEPTHS.flatMap((depth) => {
        const specifier = ['source', ...Array(depth).fill('expression')].join('.');
        const pattern = `/^${name}(\\x2f.*)?$/`;
        return [
          // Type-only form: export type E = import('hyperformula').HyperFormula.
          // Only the unwrapped string literal exists in a type position.
          ...(depth === 0
            ? [
                {
                  selector: `TSImportType[source.value=${pattern}]`,
                  message: `Import ${name} only from its adapter file.`,
                },
              ]
            : []),
          {
            selector: `ImportExpression[${specifier}.value=${pattern}]`,
            message: `Import ${name} only from its adapter file.`,
          },
          {
            selector: `ImportExpression[${specifier}.type="TemplateLiteral"][${specifier}.expressions.length=0][${specifier}.quasis.0.value.cooked=${pattern}]`,
            message: `Import ${name} only from its adapter file.`,
          },
        ];
      }),
    );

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
    files: ['**/*.{ts,tsx,mts,cts}', 'src/**/*.{js,jsx,mjs,cjs}'],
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
    rules: {
      'no-console': 'off',
      'no-restricted-globals': ['error', ...restrictGlobals([], { console: false })],
      'no-restricted-properties': ['error', ...restrictProperties([], { console: false })],
    },
  },
  {
    files: ['src/net/fetchSample.ts'],
    rules: {
      'no-restricted-globals': ['error', ...restrictGlobals(['fetch'])],
      'no-restricted-properties': ['error', ...restrictProperties(['fetch'])],
    },
  },
  // lockdown.ts replaces the network APIs, so it may touch them. It may not
  // write to the console, directly or through a global object.
  {
    files: ['src/worker/lockdown.ts'],
    rules: {
      'no-restricted-globals': ['error', ...restrictGlobals(networkGlobals)],
      'no-restricted-properties': ['error', ...restrictConsoleProperties()],
    },
  },
  {
    files: ['**/*.test.{ts,tsx}', 'scripts/**'],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },
);
