import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Browser tests of the guided screens (spec 3, task group 24) live in e2e-guided/, outside the gate's
// `testDir: 'e2e'`. This config keeps everything of spec 1's config (Chromium only, the production
// build, the test server, one worker) and overrides only the test folder, as playwright.rules.config.ts
// does for e2e-rules/. Run it with `npm run test:e2e-guided`. The gate does not, and the gate reads and
// reports no result of it (Requirement 20, criterion 3).
export default defineConfig({ ...base, testDir: 'e2e-guided' });
