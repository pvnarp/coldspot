import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// Rules click-through test (task 28.4, requirements 18.4, 18.5, 18.9, 18.11, 18.13 and 20.4).
//
// For each of the four bundled rules-check samples, the test opens the production page `/`, presses
// the sample's button (the app fetches the shipped file from the production server, then the real
// Import_Worker and Engine_Worker load it), presses "Check rules", waits for the Check to finish,
// and reads the statuses shown in the Rules_Panel: the data-status of each .rule-result block and
// its visible status label (PR #68 review round 1, blocking 4, and should fix 4).
//
//   AI-built commission sheet (mistaken): its one rule is Broken (criterion 5, and 7 for the status).
//   Correct commission sheet (clean): its one rule Holds, and no result is Broken, Can't test or
//     Not run, and no result carries a Lookup_Warning note (criteria 4 and 9).
//   Planted mistake sheet (mistaken): its one rule is Broken (criteria 5 and 11), and the panel
//     shows the cell Statement!C8, the one Breaking_Input line "Deals!B13 raised to 100,001 (from
//     100,000)", the expected value "not below 9,000" and the actual value 0.12, with any number
//     format the panel applies (criterion 11).
//   Planted clean copy (clean): its one rule Holds, with the same checks as the correct sheet
//     (criteria 4 and 13).
//
// Limits: Chromium only. The test reads statuses, status labels, notes and, for the planted sheet,
// the broken block as the panel shows them. Number text is matched with or without thousands
// separators and trailing zeros, because criterion 19 fixes values, not the text shown. "Shown" is
// Playwright's visibility (a non-empty box and no visibility: hidden): text that is transparent,
// off screen or covered by another element still counts as shown. It does not
// check the AI-built sheet's Breaking_Input figures (criterion 7, outside this task), the sample
// descriptions, or the Expected_Status of each rule beyond these statuses. "No flag" is read as no
// note beside the status and no status other than Holds; the Findings panel is not read. One run on
// one machine. The samples are invented test material.

interface SampleCase {
  readonly button: string;
  readonly expected: 'broken' | 'holds';
  readonly label: 'Broken' | 'Holds';
  readonly criteria: string;
}

const CASES: readonly SampleCase[] = [
  { button: 'AI-built commission sheet', expected: 'broken', label: 'Broken', criteria: '18.5' },
  { button: 'Correct commission sheet', expected: 'holds', label: 'Holds', criteria: '18.4 and 18.9' },
  { button: 'Planted mistake: more sales, less pay', expected: 'broken', label: 'Broken', criteria: '18.5 and 18.11' },
  { button: 'Planted pair: clean copy', expected: 'holds', label: 'Holds', criteria: '18.4 and 18.13' },
];

const PLANTED_BUTTON = 'Planted mistake: more sales, less pay';

// The production page and the shipped sample files, with no route in between, so a sample missing
// from the build or fetched from a wrong path fails the test (PR #68 review round 1, should fix 4).
async function openSampleAndCheck(page: Page, button: string): Promise<void> {
  await page.goto('/');
  const sampleButton = page.getByRole('button', { name: button, exact: true });
  await expect(sampleButton).toBeEnabled();
  await sampleButton.click();
  const checkButton = page.getByRole('button', { name: 'Check rules' });
  await expect(checkButton).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.rule-result')).toHaveCount(1);
  await checkButton.click();
  // Wait for the Check to finish: the button is back and the rule has a result.
  await expect(page.locator('.rule-result[data-status="none"]')).toHaveCount(0, { timeout: 240_000 });
  await expect(checkButton).toBeVisible({ timeout: 240_000 });
}

test.describe('rules check click-through on the bundled samples', () => {
  for (const sample of CASES) {
    test(`${sample.button}: ${sample.expected} (criteria ${sample.criteria})`, async ({ page }) => {
      test.setTimeout(300_000);
      await openSampleAndCheck(page, sample.button);

      const results = page.locator('.rule-result');
      await expect(results).toHaveCount(1);
      await expect(results.first()).toHaveAttribute('data-status', sample.expected);
      // The visible label agrees with the status (PR #68 review round 1, blocking 4).
      const label = results.first().locator('.rule-status');
      await expect(label).toHaveText(sample.label);
      // The label is shown, not only present, and the status line as rendered (innerText leaves
      // out hidden text) starts with it, so a hidden right label beside a shown wrong one fails
      // (PR #68 review round 2, blocking 2).
      await expect(label).toBeVisible();
      const shownLine = await results.first().locator('.rule-status-line').innerText();
      expect(shownLine.trim().split(/\s+/)[0], 'the status the user sees').toBe(sample.label);

      const statuses = await page.locator('.rule-result').evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-status') ?? 'none'),
      );
      test.info().annotations.push({ type: 'statuses', description: statuses.join(', ') });

      if (sample.expected === 'holds') {
        expect(statuses.filter((status) => status !== 'holds')).toEqual([]);
        await expect(page.locator('.rule-note')).toHaveCount(0);
        await expect(page.locator('.rule-broken, .rule-cant-test, .rule-not-run')).toHaveCount(0);
      } else {
        await expect(page.locator('.rule-result[data-status="broken"] .rule-broken')).toHaveCount(1);
      }

      if (sample.button === PLANTED_BUTTON) {
        // Criterion 11, as the panel writes it (PR #68 review round 1, blocking 4).
        const broken = results.first().locator('.rule-broken');
        const cell = broken.locator('.rule-broken-cell');
        await expect(cell).toHaveText('Statement!C8');
        const inputs = broken.locator('.rule-breaking-input li');
        await expect(inputs).toHaveCount(1);
        await expect(inputs.first()).toHaveText(/^Deals!B13 raised to 100,?001(\.0+)? \(from 100,?000(\.0+)?\)$/);
        const expected = broken.locator('.rule-expected');
        await expect(expected).toHaveText(/^not below 9,?000(\.0+)?$/);
        const actual = broken.locator('.rule-actual');
        await expect(actual).toHaveText(/^0\.120*$/);
        // Each criterion 11 detail is shown, not only present (PR #68 review round 2, blocking 2).
        for (const detail of [broken, cell, inputs.first(), expected, actual]) {
          await expect(detail).toBeVisible();
        }
      }
    });
  }
});
