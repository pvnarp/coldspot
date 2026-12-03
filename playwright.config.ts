import { defineConfig, devices } from '@playwright/test';
import { APP_PORT } from './e2e/server';

// Browser tests run in the dev container as the non-root node user. Chromium runs with
// Playwright's default --no-sandbox because the sandbox fails to start there (design Decision 13).
// Tests load only local pages.
//
// The web server builds the production bundle first, then serves dist/ with its own _headers file
// through e2e/server.ts, which also serves the harness page and a second local origin that stands in
// for an external site. It never uses `vite preview`.
//
// One worker, files in turn: the external origin keeps one shared hit log that tests clear with
// `/__reset` and then read, and the dense-sheet test has a time limit. Parallel files cleared or
// added hits in each other's window and pushed the dense load past its limit (five failures in
// 135 runs of `--repeat-each=5` on 2026-11-26).
export default defineConfig({
  testDir: 'e2e',
  // The demo path is outside the gate until all its steps pass (see its header); run it with
  // `npm run test:demo`. Remove this line when it joins `npm run test:e2e`.
  testIgnore: '**/demo-path.spec.ts',
  workers: 1,
  fullyParallel: false,
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${APP_PORT}` } }],
  webServer: {
    command: 'npm run build && node e2e/server.ts',
    url: `http://127.0.0.1:${APP_PORT}/`,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
