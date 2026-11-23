import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const restrictedGlobals = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
].map((name) => ({
  name,
  message: `${name} is disabled. Only the allowed modules may use it.`,
}));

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
      'no-restricted-globals': ['error', ...restrictedGlobals],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'hyperformula',
              message: 'Import hyperformula only from its adapter file.',
            },
            {
              name: 'xlsx',
              message: 'Import xlsx only from its adapter file.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['eslint.config.js', 'vite.config.ts', 'vitest.config.ts', 'scripts/**'],
    languageOptions: { globals: { ...globals.node } },
  },
  // Exceptions: the only places allowed to touch the restricted APIs.
  {
    files: [
      'src/net/fetchSample.ts',
      'src/log/safeLog.ts',
      'src/worker/lockdown.ts',
      '**/*.test.{ts,tsx}',
      'scripts/**',
    ],
    rules: {
      'no-console': 'off',
      'no-restricted-globals': 'off',
    },
  },
);
