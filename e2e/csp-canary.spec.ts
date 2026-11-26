import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import type { ColdspotHarness } from './harness';
import { APP_ORIGIN, EXTERNAL_ORIGIN } from './fixtures';
import { HARNESS_PAGE_PATH, PROBE_WORKER_PATH } from './server';

// CSP canary (task 25.2, requirements 16.9 and 16.10). The production build is served with its own
// built _headers file. The page and the probe worker each try to fetch an external URL that carries
// a marker. Both must be blocked and raise a securitypolicyviolation, and the external origin must
// record nothing. A second canary serves the probe worker without the header and expects its fetch
// to succeed, which shows this test can tell a governed worker from an ungoverned one.
//
// If the worker canary below is not blocked, the header route does not govern the worker, and the
// design's inline blob: worker fallback is needed. Chromium only. The server applies one /* rule,
// so this does not reproduce Netlify's own rule matching.

const MARKER = 'csp-canary-marker-7f3a';

function externalUrl(tag: string): string {
  return `${EXTERNAL_ORIGIN}/${MARKER}-${tag}`;
}

async function openHarness(page: Page): Promise<void> {
  await page.goto(HARNESS_PAGE_PATH);
  await page.waitForSelector('html[data-harness="ready"]');
}

// The page's own fetch of the URL through the harness, then a wait for the page's violation event
// that names the URL, bounded by `waitMs`. PR #61 review round 1, should fix 3: the harness reads
// its list after one zero-delay timer, so the test reads the harness's full violation list itself
// once the event has arrived, instead of the list pageFetch returned.
async function pageFetchAndWait(page: Page, url: string): Promise<{ ok: boolean; violations: { violatedDirective: string; blockedURI: string }[] }> {
  return page.evaluate(
    async ({ target, waitMs }) => {
      const harness = window.coldspotHarness as ColdspotHarness;
      const before = harness.violations.length;
      const result = await harness.pageFetch(target);
      const seen = (): boolean => harness.violations.slice(before).some((entry) => entry.blockedURI === target);
      if (!seen()) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(done, waitMs);
          function done(): void {
            clearTimeout(timer);
            document.removeEventListener('securitypolicyviolation', onViolation);
            resolve();
          }
          // The harness's own listener was added first, so its list already holds this event here.
          function onViolation(): void {
            if (seen()) done();
          }
          document.addEventListener('securitypolicyviolation', onViolation);
        });
      }
      return { ok: result.ok, violations: harness.violations.slice(before) };
    },
    { target: url, waitMs: 5000 },
  );
}

async function externalHits(request: APIRequestContext): Promise<{ url: string }[]> {
  return (await (await request.get(`${EXTERNAL_ORIGIN}/__hits`)).json()) as { url: string }[];
}

test.describe('CSP canary', () => {
  test.beforeEach(async ({ request }) => {
    await request.get(`${EXTERNAL_ORIGIN}/__reset`);
  });

  test('the page cannot fetch an external URL, and the policy reports it', async ({ page, request }) => {
    await openHarness(page);
    const result = await pageFetchAndWait(page, externalUrl('page'));
    expect(result.ok).toBe(false);
    expect(result.violations.length).toBeGreaterThan(0);
    expect(result.violations.some((entry) => entry.violatedDirective.startsWith('connect-src'))).toBe(true);
    expect(result.violations.some((entry) => entry.blockedURI.includes(MARKER))).toBe(true);
    expect(await externalHits(request)).toEqual([]);
  });

  test('the probe worker served with the header cannot fetch an external URL, and the policy reports it', async ({ page, request }) => {
    await openHarness(page);
    const answer = await page.evaluate(
      ({ worker, target }) => (window.coldspotHarness as ColdspotHarness).probeFetch(worker, target),
      { worker: PROBE_WORKER_PATH, target: externalUrl('worker') },
    );
    // A fetch that succeeds here means the header route does not govern the worker script, and the
    // design's inline blob: worker fallback is needed.
    expect(answer.ok, 'worker fetch was not blocked: the header does not govern the worker, so the blob: worker fallback is needed').toBe(false);
    expect(answer.violations?.length ?? 0).toBeGreaterThan(0);
    expect(answer.violations?.some((entry) => entry.violatedDirective.startsWith('connect-src'))).toBe(true);
    expect(answer.violations?.some((entry) => entry.blockedURI.includes(MARKER))).toBe(true);
    expect(await externalHits(request)).toEqual([]);
  });

  test('the same probe worker served without the header can fetch the external URL', async ({ page, request }) => {
    await openHarness(page);
    const answer = await page.evaluate(
      ({ worker, target }) => (window.coldspotHarness as ColdspotHarness).probeFetch(worker, target),
      { worker: `${PROBE_WORKER_PATH}?nocsp=1`, target: externalUrl('bare') },
    );
    expect(answer.ok).toBe(true);
    expect(answer.status).toBe(200);
    expect(answer.violations).toEqual([]);
    const hits = await externalHits(request);
    expect(hits.map((hit) => hit.url)).toEqual([`/${MARKER}-bare`]);
  });

  test('the served pages carry the policy and the canary origins differ', async ({ request }) => {
    const page = await request.get(`${APP_ORIGIN}${HARNESS_PAGE_PATH}`);
    expect(page.headers()['content-security-policy']).toContain("connect-src 'self'");
    expect(EXTERNAL_ORIGIN).not.toBe(APP_ORIGIN);
  });
});
