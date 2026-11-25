import { defineConfig } from 'vitest/config';

// Node environment by default. A test file that needs the DOM opts in with
// a `// @vitest-environment jsdom` comment on its first line.
export default defineConfig({
  test: {
    environment: 'node',
    // Property tests take 4 to 11 seconds each when the whole suite runs in parallel, and the
    // gate runs it beside other work. The gate failed once on 9319c34 with one unnamed test, and
    // 22 reruns did not repeat it; the 5 second default is the suspected cause, because Property
    // 15 took 5.1 seconds under full load (PR #30). Not confirmed. A test that needs more still
    // sets its own timeout.
    testTimeout: 60_000,
    // Sets the fast-check seed from FC_SEED when it is an integer (task 18.3).
    setupFiles: ['src/testing/fastCheckSeed.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
