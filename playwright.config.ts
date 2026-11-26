import { defineConfig, devices } from '@playwright/test';
import { APP_PORT } from './e2e/server';

// Browser tests run in the dev container as the non-root node user. Chromium runs with
// Playwright's default --no-sandbox because the sandbox fails to start there (design Decision 13).
// Tests load only local pages.
//
// The web server builds the production bundle first, then serves dist/ with its own _headers file
// through e2e/server.ts, which also serves the harness page and a second local origin that stands in
// for an external site. It never uses `vite preview`.
export default defineConfig({
  testDir: 'e2e',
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
