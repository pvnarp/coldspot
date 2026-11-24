import { defineConfig } from 'vitest/config';

// Node environment by default. A test file that needs the DOM opts in with
// a `// @vitest-environment jsdom` comment on its first line.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
