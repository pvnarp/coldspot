import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { APP_ORIGIN, recordRequests } from '../e2e/fixtures';
import type { RecordedRequest } from '../e2e/fixtures';
import { roundDecimalString } from '../src/rules/number/plain';

// The hero beat of IAC-539: the bundled refund and rebooking rule on the AI-built commission sheet,
// in the real app, with the network cut off before the Check (Requirement 18, criteria 7, 19 and 20).
//
// Requests are recorded from before the first navigation (PR #70 review round 1, blocking 1). The
// test opens the production page `/`, presses the AI-built sample's button and waits for the sample
// to load, with the rule not yet checked. It then takes the browser context offline, presses "Check
// rules" and waits for the rule to turn Broken. It asserts:
// - every request of the whole session, page and workers, is a same-origin GET with no body for a
//   file in the build output `dist/`, and the sample came from `dist/samples/`; so the rule is not
//   fetched from anywhere, a model service included, while the page or the sample loads;
// - no request was observed from the moment the context went offline to the end of the Check, and
//   the Check still finished offline;
// - the rule is Broken on the pay cell Tracker!M21, with exactly three shown Breaking_Input lines
//   in month order: month 1 (Tracker!B19, the Base_Cell) at 10,000,000, month 2 (Tracker!B20, the
//   Refund_Cell) at -5,000,000 and month 3 (Tracker!B21, the Rebooking_Cell) at 5,000,000;
// - the expected value is 6,701.93 and the actual value 10,052.89, each to the cent as criterion 19
//   reads them. The panel shows the values to six decimal places (6,701.925706 and 10,052.888559
//   today), so the test rounds the shown text to the cent, half away from zero, on the text.
//
// The correct commission sheet's Holds result is covered by `rules-click-through.spec.ts`.
//
// Limits: Chromium only, one run. "No request" means none that the page or the context reported:
// a worker that calls fetch and catches the lockdown error makes no browser request to observe.
// A cross-origin fetch is refused by the page's Content-Security-Policy (`connect-src 'self'`)
// before Chromium makes a request, so it is not observed here: a plant of one passed this test,
// and the CSP is what stops it. Offline is Playwright's `setOffline`, which fails requests rather
// than hiding them. The expected
// value is the sheet's own pay with no refund (criterion 7), not the plan's 6,701.90: the app has
// no copy of the plan. The samples are invented test material.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, '..', 'dist');
const PAY_CELL = 'Tracker!M21';
const SAMPLE_PATH = '/samples/commission-ai-built.xlsx';

// A same-origin GET with no body for a file the build wrote. `/` is the page itself.
function isBuiltFile(entry: RecordedRequest): boolean {
  const url = new URL(entry.url);
  if (url.origin !== APP_ORIGIN || entry.method !== 'GET' || entry.postData !== null) return false;
  const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  if (path.includes('..')) return false;
  const file = join(DIST, path);
  return existsSync(file) && statSync(file).isFile();
}

// The shown number rounded to the cent, half away from zero, on the decimal text (round 1,
// should fix 3), from text such as "10,052.888559" or "-1.005".
function toCent(text: string): number {
  const plain = text.trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(plain)) throw new Error(`not a plain number: ${text}`);
  const negative = plain.startsWith('-');
  const rounded = Number(roundDecimalString(negative ? plain.slice(1) : plain, 2));
  return negative ? -rounded : rounded;
}

test('the cent rounding is half away from zero on the text', () => {
  expect(toCent('10,052.888559')).toBe(10052.89);
  expect(toCent('6,701.925706')).toBe(6701.93);
  expect(toCent('-1.005')).toBe(-1.01);
  expect(toCent('1.005')).toBe(1.01);
  expect(toCent('-12')).toBe(-12);
});

test('the refund and rebooking rule breaks the AI-built sheet offline, with the hero figures', async ({ page }) => {
  test.setTimeout(300_000);
  const recorder = recordRequests(page);
  await page.goto('/');
  const sampleButton = page.getByRole('button', { name: 'AI-built commission sheet', exact: true });
  await expect(sampleButton).toBeEnabled();
  await sampleButton.click();
  const checkButton = page.getByRole('button', { name: 'Check rules' });
  await expect(checkButton).toBeVisible({ timeout: 60_000 });
  const result = page.locator('.rule-result');
  await expect(result).toHaveCount(1);
  // The rule is not yet checked, so a result shown later comes from this Check (should fix 1).
  await expect(result).toHaveAttribute('data-status', 'none');

  await recorder.settle();
  const beforeOffline = recorder.all().length;
  await page.context().setOffline(true);
  await checkButton.click();
  await expect(result).toHaveAttribute('data-status', 'broken', { timeout: 240_000 });
  await expect(checkButton).toBeVisible({ timeout: 240_000 });

  const label = result.locator('.rule-status');
  await expect(label).toHaveText('Broken');
  const broken = result.locator('.rule-broken');
  const cell = broken.locator('.rule-broken-cell');
  await expect(cell).toHaveText(PAY_CELL);
  const inputs = broken.locator('.rule-breaking-input li');
  await expect(inputs).toHaveCount(3);
  await expect(inputs.nth(0)).toHaveText(/^Tracker!B19 set to 10,?000,?000(\.0+)?$/);
  await expect(inputs.nth(1)).toHaveText(/^Tracker!B20 set to -5,?000,?000(\.0+)?$/);
  await expect(inputs.nth(2)).toHaveText(/^Tracker!B21 set to 5,?000,?000(\.0+)?$/);
  const expected = broken.locator('.rule-expected');
  const actual = broken.locator('.rule-actual');
  expect(toCent(await expected.innerText()), 'expected value to the cent').toBe(6701.93);
  expect(toCent(await actual.innerText()), 'actual value to the cent').toBe(10052.89);
  for (const detail of [label, broken, cell, inputs.nth(0), inputs.nth(1), inputs.nth(2), expected, actual]) {
    await expect(detail).toBeVisible();
  }

  // The requests are read after the result is shown (should fix 1).
  await recorder.settle();
  const all = recorder.all();
  const shown = (entries: readonly RecordedRequest[]): string[] => entries.map((entry) => `${entry.method} ${entry.url}`);
  expect(shown(all.slice(beforeOffline)), 'requests observed after going offline').toEqual([]);
  expect(shown(all.filter((entry) => !isBuiltFile(entry))), 'requests not for a built file').toEqual([]);
  expect(shown(all.filter((entry) => new URL(entry.url).pathname === SAMPLE_PATH)), 'the sample fetch').toEqual([
    `GET ${APP_ORIGIN}${SAMPLE_PATH}`,
  ]);
  test.info().annotations.push({
    type: 'shown',
    description: `expected ${await expected.innerText()}, actual ${await actual.innerText()}, ${String(all.length)} requests before going offline`,
  });
});
