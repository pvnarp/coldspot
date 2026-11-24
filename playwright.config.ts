import { defineConfig, devices } from '@playwright/test';

// Browser tests run in the dev container as the non-root node user. Chromium runs with
// Playwright's default --no-sandbox because the sandbox fails to start there (design Decision 13).
// Tests load only local pages.
export default defineConfig({
  testDir: 'e2e',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
