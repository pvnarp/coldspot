import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { ColdspotHarness, ShippedWorkerUrls } from './harness';
import { APP_ORIGIN } from './fixtures';
import type { RequestRecorder } from './fixtures';
import { HARNESS_PREFIX, shippedWorkers } from './server';

// Checks that a browser test runs the worker scripts shipped in `dist/` and not the copies the
// harness build makes under `/__e2e/assets/` (PR #61 review round 1, blocking 1).

/** The worker URLs the harness page uses. */
export async function harnessWorkers(page: Page): Promise<ShippedWorkerUrls> {
  return page.evaluate(() => (window.coldspotHarness as ColdspotHarness).shippedWorkers);
}

/** The harness's worker URLs are the paths that the built app entry in `dist/` names. */
export function expectShipped(urls: ShippedWorkerUrls): void {
  const fromDist = shippedWorkers();
  expect(urls).toEqual({ engine: `${APP_ORIGIN}${fromDist.engine}`, import: `${APP_ORIGIN}${fromDist.import}` });
  for (const url of [urls.engine, urls.import]) {
    expect(new URL(url).pathname.startsWith('/assets/')).toBe(true);
    expect(url).not.toContain(HARNESS_PREFIX);
  }
}

/** No worker script was asked for from the harness's own build. Call `settle` first. */
export function expectNoHarnessWorkerCopy(recorder: RequestRecorder): void {
  const copies = recorder
    .all()
    .map((entry) => entry.url)
    .filter((url) => url.includes(HARNESS_PREFIX) && /\.worker-[^/]+\.js/.test(url));
  expect(copies).toEqual([]);
}
