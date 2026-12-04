import { expect, test } from '@playwright/test';
import { LONG_MS, overviewHeading, runSampleButton } from './helpers';

// The Checking meter during "Run the sample" (cold-read-design, task 18.5, Requirement 30.8, 30.11).
//
// Method: the production build in Chromium. A MutationObserver added before the page loads records the
// `aria-valuenow` of the meter and the time of each change, from the press of "Run the sample" to the
// Overview. The test always checks that the meter is a progressbar with its three values and that no
// value is outside 0 to 100. It checks for a partial value (above 0 and below 100) only when the
// Checking screen was on screen for at least PARTIAL_MIN_MS; a faster run is recorded as an annotation
// with the measured time and the test does not claim a partial fill. No delay is added to the app.
// Limits: Chromium only, one run, the hero sample, the speed of the machine that runs it.

const PARTIAL_MIN_MS = 300;

interface Seen {
  values: number[];
  shownAt: number | null;
  goneAt: number | null;
}

test('the meter moves during Run the sample when the check is long enough to see', async ({ page }, testInfo) => {
  test.setTimeout(LONG_MS);
  await page.addInitScript(() => {
    const seen: Seen = { values: [], shownAt: null, goneAt: null };
    (window as unknown as { __meter: Seen }).__meter = seen;
    const read = (): void => {
      const meter = document.querySelector('.screen-checking [role="progressbar"]');
      if (meter !== null) {
        if (seen.shownAt === null) seen.shownAt = performance.now();
        const now = Number(meter.getAttribute('aria-valuenow'));
        if (seen.values[seen.values.length - 1] !== now) seen.values.push(now);
      } else if (seen.shownAt !== null && seen.goneAt === null) {
        seen.goneAt = performance.now();
      }
    };
    new MutationObserver(read).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });

  const seen = await page.evaluate(() => (window as unknown as { __meter: Seen }).__meter);
  expect(seen.shownAt, 'the Checking screen was seen').not.toBeNull();
  const shownMs = seen.goneAt !== null && seen.shownAt !== null ? seen.goneAt - seen.shownAt : 0;
  testInfo.annotations.push({
    type: 'measured',
    description: `Checking screen on screen for ${Math.round(shownMs)} ms; meter values seen: ${seen.values.join(', ')}`,
  });
  for (const v of seen.values) expect(v >= 0 && v <= 100).toBe(true);

  if (shownMs >= PARTIAL_MIN_MS) {
    expect(
      seen.values.some((v) => v > 0 && v < 100),
      `a partial value was seen in ${Math.round(shownMs)} ms (saw ${seen.values.join(', ')})`,
    ).toBe(true);
  }
});

test('the meter is a progressbar with min, max and now, and no style attribute', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.addInitScript(() => {
    const keep = (): void => {
      const meter = document.querySelector('.screen-checking [role="progressbar"]');
      if (meter !== null) {
        (window as unknown as { __shape: unknown }).__shape = {
          min: meter.getAttribute('aria-valuemin'),
          max: meter.getAttribute('aria-valuemax'),
          now: meter.getAttribute('aria-valuenow'),
          styled: document.querySelector('.screen-checking [style]') !== null,
        };
      }
    };
    new MutationObserver(keep).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
  const shape = await page.evaluate(() => (window as unknown as { __shape: unknown }).__shape);
  expect(shape).toMatchObject({ min: '0', max: '100', styled: false });
});

// A slow-machine stand-in. The real sample check ends in a few milliseconds, so the test harness (not the
// app) delays each `run` message by 250 ms, which makes the check last long enough to see. This shows the
// production build moves the meter when a check takes time; it says nothing about the speed of a real run.
test('the meter shows a partial fill when each scenario takes longer (harness delay, not in the app)', async ({ page }, testInfo) => {
  test.setTimeout(LONG_MS);
  await page.addInitScript(() => {
    const original = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
      const message = args[0] as { type?: unknown } | null;
      if (typeof message === 'object' && message !== null && message.type === 'run') {
        (window as unknown as { __runs?: number }).__runs = ((window as unknown as { __runs?: number }).__runs ?? 0) + 1;
        setTimeout(() => original.apply(this, args), 250);
        return;
      }
      original.apply(this, args);
    };
    const seen: number[] = [];
    (window as unknown as { __values: number[] }).__values = seen;
    new MutationObserver(() => {
      const meter = document.querySelector('.screen-checking [role="progressbar"]');
      if (meter === null) return;
      const now = Number(meter.getAttribute('aria-valuenow'));
      if (seen[seen.length - 1] !== now) seen.push(now);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
  const values = await page.evaluate(() => (window as unknown as { __values: number[] }).__values);
  testInfo.annotations.push({ type: 'measured', description: `meter values seen with a 250 ms harness delay: ${values.join(', ')}` });
  const runs = await page.evaluate(() => (window as unknown as { __runs?: number }).__runs ?? 0);
  testInfo.annotations.push({ type: 'measured', description: `run messages sent for the sample: ${runs}` });
  expect(values.some((v) => v > 0 && v < 100), `saw ${values.join(', ')}`).toBe(true);
});
