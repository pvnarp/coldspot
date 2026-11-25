import { defineConfig } from 'vitest/config';

// Node environment by default. A test file that needs the DOM opts in with
// a `// @vitest-environment jsdom` comment on its first line.
export default defineConfig({
  test: {
    environment: 'node',
    // Property tests take 4 to 11 seconds each when the whole suite runs in parallel, and the
    // gate runs it beside other work. The 5 second default failed the gate once on 9319c34 with
    // one test over it (PR #30). A test that needs more still sets its own timeout.
    testTimeout: 60_000,
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
