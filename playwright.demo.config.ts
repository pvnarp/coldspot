import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Runs only the demo-path test (e2e/demo-path.spec.ts) with the main config's project and web server.
// `npm run test:demo`. The file is also part of the gated suite (`npm run test:e2e`).
export default defineConfig({
  ...base,
  testMatch: 'demo-path.spec.ts',
});
