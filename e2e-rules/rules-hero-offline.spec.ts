import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { APP_ORIGIN, recordRequests } from '../e2e/fixtures';
import type { RecordedRequest } from '../e2e/fixtures';
import { shippedWorkers } from '../e2e/server';
import { roundDecimalString } from '../src/rules/number/plain';

// The hero beat of IAC-539: the bundled refund and rebooking rule on the AI-built commission sheet,
// in the real app, with the network cut off before the Check (Requirement 18, criteria 7, 19 and 20).
//
// Requests are recorded from before the first navigation (PR #70 review round 1, blocking 1). The
// test opens the production page `/`, presses the AI-built sample's button and waits for the sample
// to load, with the rule not yet checked. It then takes the browser context offline, presses "Check
// rules" and waits for the rule to turn Broken. It asserts:
// - the requests are exactly what the build names, compared by full URL (round 2, blocking 1):
//   before the sample button is pressed, only the page `/` and the scripts and stylesheets that
//   `dist/index.html` names, with their static imports; from the press on, exactly one GET each of
//   the selected sample and the two worker scripts the app entry names, all same-origin with no
//   body. So the rule is not fetched from anywhere, a model service included, while the page or
//   the sample loads;
// - no request was observed from the moment the context went offline to the end of the Check, and
//   the Check still finished offline;
// - the rule is Broken on the pay cell Tracker!M21, with exactly three shown Breaking_Input lines
//   in month order: month 1 (Tracker!B19, the Base_Cell) at $10,000,000.00, month 2 (Tracker!B20,
//   the Refund_Cell) at -$5,000,000.00 and month 3 (Tracker!B21, the Rebooking_Cell) at
//   $5,000,000.00 (the rule carries the money flag, so the page writes Money_Numbers, with the
//   minus sign before the dollar sign: guided-check-ui Requirement 11, criterion 5);
// - the expected value is $6,701.93 and the actual value $10,052.89, each to the cent as criterion
//   19 reads them. Before the money flag the panel showed six decimal places (6,701.925706 and
//   10,052.888559) and this test rounded the shown text to the cent, half away from zero, on the
//   text. The page now rounds the same way itself, so the test reads the shown cents. The
//   `toCent` helper and its own test stay as they were;
//
// The correct commission sheet's Holds result is covered by `rules-click-through.spec.ts`.
//
// Limits: Chromium only, one run. "No request" means none that the page or the context reported:
// a worker that calls fetch and catches the lockdown error makes no browser request to observe.
// The page's Content-Security-Policy (`connect-src 'self'`) blocks a cross-origin fetch, and in
// the reported plant run this test recorded no request for one (round 2, should fix 1); the CSP is
// what stops it, and `e2e/csp-canary.spec.ts` covers the CSP. Offline is Playwright's `setOffline`, which fails requests rather
// than hiding them. The expected
// value is the sheet's own pay with no refund (criterion 7), not the plan's 6,701.90: the app has
// no copy of the plan. The samples are invented test material.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST = join(HERE, '..', 'dist');
const PAY_CELL = 'Tracker!M21';
const SAMPLE_PATH = '/samples/commission-ai-built.xlsx';

// The page and what it loads before any sample is opened: each module script and stylesheet that
// `dist/index.html` names, and their static imports, followed transitively, as full URLs. Worker
// scripts are not in this set: they load when a sample opens.
function startupUrls(): string[] {
  const html = readFileSync(join(DIST, 'index.html'), 'utf8');
  const queue = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((match) => match[1] ?? '');
  const found = new Set<string>(['/']);
  while (queue.length > 0) {
    const path = queue.shift() ?? '';
    if (!path.startsWith('/assets/')) throw new Error(`dist/index.html loads ${path}, outside /assets/.`);
    if (found.has(path)) continue;
    found.add(path);
    if (!path.endsWith('.js')) continue;
    const code = readFileSync(join(DIST, path), 'utf8');
    for (const match of code.matchAll(/\b(?:import|from)\s*["'](\.{1,2}\/[^"']+\.js)["']/g)) {
      queue.push(new URL(match[1] ?? '', `http://h.invalid${path}`).pathname);
    }
  }
  return [...found].map((path) => `${APP_ORIGIN}${path}`).sort();
}

// "GET <url>" for a same-origin GET with no body, else a line that names what is wrong.
function requestLine(entry: RecordedRequest): string {
  const plainGet = new URL(entry.url).origin === APP_ORIGIN && entry.method === 'GET' && entry.postData === null;
  return plainGet ? `GET ${entry.url}` : `NOT A PLAIN GET: ${entry.method} ${entry.url}`;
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
  const workers = shippedWorkers(DIST);
  const recorder = recordRequests(page);
  await page.goto('/');
  const sampleButton = page.getByRole('button', { name: 'AI-built commission sheet', exact: true });
  await expect(sampleButton).toBeEnabled();
  await recorder.settle();
  const startup = recorder.all();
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
  await expect(inputs.nth(0)).toHaveText('Tracker!B19 set to $10,000,000.00');
  await expect(inputs.nth(1)).toHaveText('Tracker!B20 set to -$5,000,000.00');
  await expect(inputs.nth(2)).toHaveText('Tracker!B21 set to $5,000,000.00');
  const expected = broken.locator('.rule-expected');
  const actual = broken.locator('.rule-actual');
  await expect(expected).toHaveText('$6,701.93');
  await expect(actual).toHaveText('$10,052.89');
  for (const detail of [label, broken, cell, inputs.nth(0), inputs.nth(1), inputs.nth(2), expected, actual]) {
    await expect(detail).toBeVisible();
  }

  // The requests are read after the result is shown (round 1, should fix 1).
  await recorder.settle();
  const all = recorder.all();
  expect(all.slice(0, startup.length).map(requestLine).sort(), 'requests before the sample button').toEqual(
    startupUrls().map((url) => `GET ${url}`),
  );
  expect(all.slice(startup.length, beforeOffline).map(requestLine).sort(), 'requests while the sample opens').toEqual(
    [`${APP_ORIGIN}${SAMPLE_PATH}`, `${APP_ORIGIN}${workers.engine}`, `${APP_ORIGIN}${workers.import}`].map((url) => `GET ${url}`).sort(),
  );
  expect(all.slice(beforeOffline).map(requestLine), 'requests observed after going offline').toEqual([]);
  test.info().annotations.push({
    type: 'shown',
    description: `expected ${await expected.innerText()}, actual ${await actual.innerText()}, ${String(all.length)} requests before going offline`,
  });
});
