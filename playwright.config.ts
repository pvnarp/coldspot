import { defineConfig, devices } from '@playwright/test';

// Browser tests run in the dev container as the non-root node user. Chromium
// uses its default sandbox, so no sandbox flags are set.
export default defineConfig({
  testDir: 'e2e',
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
