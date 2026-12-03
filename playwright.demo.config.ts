import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Runs only the demo-path test (e2e/demo-path.spec.ts) with the main config's project and web server.
// `npm run test:demo`. The file is outside the gated suite until every step passes (see its header).
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: 'demo-path.spec.ts',
});
