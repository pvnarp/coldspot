import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Browser tests of the rules check live in e2e-rules/, outside the gate's `testDir: 'e2e'`. This
// config keeps everything of spec 1's config (the production build, the test server, one worker)
// and overrides only the test folder. Run it with `npm run test:e2e-rules`. The gate does not.
export default defineConfig({ ...base, testDir: 'e2e-rules' });
