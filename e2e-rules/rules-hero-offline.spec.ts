import { expect, test } from '@playwright/test';
import type { Request } from '@playwright/test';

// The hero beat of IAC-539: the bundled refund and rebooking rule on the AI-built commission sheet,
// in the real app, with the network cut off before the Check (Requirement 18, criteria 7, 19 and 20).
//
// The test opens the production page `/`, presses the AI-built sample's button and waits for the
// sample to load. It then takes the browser context offline, records every request from that point,
// presses "Check rules" and waits for the result. It asserts:
// - no request was made during the Check, and the Check still finished offline, so the rule needs
//   no network and no model call;
// - the rule is Broken on the pay cell Tracker!M21, with exactly three shown Breaking_Input lines:
//   month 1 (Tracker!B19) at 10,000,000, month 2 (Tracker!B20) at -5,000,000 and month 3
//   (Tracker!B21) at 5,000,000;
// - the expected value is 6,701.93 and the actual value 10,052.89, each to the cent as criterion 19
//   reads them. The panel writes the unrounded values (6,701.925706 and 10,052.888559 today), so
//   the test rounds the shown number to the cent.
//
// The correct commission sheet's Holds result is covered by `rules-click-through.spec.ts`.
//
// Limits: Chromium only, one run. Offline is Playwright's `setOffline`, which fails requests
// rather than hiding them; a request the page and the context do not report would be missed.
// The expected value is the sheet's own pay with no refund (criterion 7), not the plan's 6,701.90:
// the app has no copy of the plan. The samples are invented test material.

const PAY_CELL = 'Tracker!M21';

// The shown number rounded to the cent, half away from zero, from text such as "10,052.888559".
function toCent(text: string): number {
  const value = Number(text.trim().replace(/,/g, ''));
  if (!Number.isFinite(value)) throw new Error(`not a number: ${text}`);
  return Math.sign(value) * Math.round(Math.abs(value) * 100) / 100;
}

test('the refund and rebooking rule breaks the AI-built sheet offline, with the hero figures', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/');
  const sampleButton = page.getByRole('button', { name: 'AI-built commission sheet', exact: true });
  await expect(sampleButton).toBeEnabled();
  await sampleButton.click();
  const checkButton = page.getByRole('button', { name: 'Check rules' });
  await expect(checkButton).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.rule-result')).toHaveCount(1);

  // Cut the network, then record everything the page, its workers and the context ask for.
  const context = page.context();
  await context.setOffline(true);
  const requests: string[] = [];
  const record = (request: Request): void => {
    requests.push(`${request.method()} ${request.url()}`);
  };
  context.on('request', record);
  page.on('request', record);

  await checkButton.click();
  await expect(page.locator('.rule-result[data-status="none"]')).toHaveCount(0, { timeout: 240_000 });
  await expect(checkButton).toBeVisible({ timeout: 240_000 });

  expect(requests, 'requests made during the offline Check').toEqual([]);

  const result = page.locator('.rule-result');
  await expect(result).toHaveCount(1);
  await expect(result).toHaveAttribute('data-status', 'broken');
  const label = result.locator('.rule-status');
  await expect(label).toHaveText('Broken');
  await expect(label).toBeVisible();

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

  for (const detail of [broken, cell, inputs.nth(0), inputs.nth(1), inputs.nth(2), expected, actual]) {
    await expect(detail).toBeVisible();
  }
  test.info().annotations.push({
    type: 'shown',
    description: `expected ${await expected.innerText()}, actual ${await actual.innerText()}`,
  });
});
