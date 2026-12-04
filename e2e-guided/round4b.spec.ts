import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { LONG_MS, overviewHeading, runSampleButton } from './helpers';

// Round 4, results, detail, checking, all clear and shell (cold-read-design, task group 22,
// Requirement 34) in the browser.
//
// Method: the production build served by e2e/server.ts, in Chromium, at 390 and 1440px, on the hero
// sample. It reads what the page shows (text, classes, boxes and computed styles), not pixels.
// Limits: Chromium only, one run per case; no pixel diff against the mock. The Checking count is
// tested in jsdom (round4b.test.tsx) and in round4.spec.ts, where its timing is measured.

const WIDTHS = [390, 1440] as const;

async function toOverview(page: Page): Promise<void> {
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
}

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('A1 (round 5), A3: the footer has the source link and the start button; the file line has a green dot and a mono name', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await toOverview(page);
      const footer = page.locator('footer.footer-credit');
      await expect(footer.getByRole('link', { name: 'Source on GitHub' })).toHaveAttribute('href', 'https://github.com/pvnarp/coldspot');
      await expect(footer.getByRole('button', { name: 'Start a check' })).toBeVisible();
      await expect(footer.locator('.appfoot-privacy')).toHaveText('Runs in your browser. Your sheet never leaves your device.');
      const name = page.locator('.screen-overview .file-line').first();
      expect(await name.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/IBM Plex Mono/);
      expect(await name.evaluate((el) => getComputedStyle(el, '::before').backgroundColor)).toBe('rgb(15, 138, 96)');
      const change = page.locator('.screen-overview .file-change');
      expect(await change.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('none');
    });

    test('J2, J3: the verdict sentence from the finding, no Rules label, and the Fixed it? row', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await toOverview(page);
      await expect(overviewHeading(page)).toHaveText(
        /^1 of 1 rule broke\. .* in Tracker!M21 goes up by \$3,350\.96 when a \$5,000,000\.00 sale is refunded and then rebooked\.$/,
      );
      await expect(page.locator('.overview-summary')).not.toContainText('Broken: 1');
      await expect(page.locator('.cover-title')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'See why it breaks' })).toHaveCount(0);
      await expect(page.locator('.overview-honesty')).toHaveCount(0);
      const redrop = page.locator('.screen-overview .recheck-row');
      await expect(redrop.locator('strong')).toHaveText('Fixed it?');
      await expect(redrop.locator('.ico')).toBeVisible();
    });

    test('G1 to G9, J4: the Findings screen', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await toOverview(page);
      await page.locator('.view-switch').getByRole('button', { name: 'Findings', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Findings', exact: true })).toBeVisible();
      // G1: the verdict card holds the h1 and the sentence.
      await expect(page.locator('.screen-results .verdict-box .verdict-big')).toContainText('1 of 1 rule broke.');
      // G2: the view switch fills the card at phone width.
      const card = await page.locator('.screen-card-lead').boundingBox();
      const sw = await page.locator('.vswitch').boundingBox();
      if (width < 641 && card !== null && sw !== null) expect(sw.width).toBeGreaterThanOrEqual(card.width - 48);
      // G3: the pills share the row of the first label, at every width.
      const head = await page.locator('.group-head').first().boundingBox();
      const pills = await page.locator('.group-head .count-pills').boundingBox();
      expect(head !== null && pills !== null && Math.abs(pills.y + pills.height / 2 - (head.y + head.height / 2)) <= 30).toBe(true);
      // G4: Expected and Actual side by side at phone width, Off by below.
      const figs = await page.locator('.finding-figures > div').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as { x: number; y: number }));
      expect(figs).toHaveLength(3);
      if (width < 641) {
        expect(figs[1]?.y).toBeCloseTo(figs[0]?.y ?? -1, 0);
        expect(figs[2]?.y ?? 0).toBeGreaterThan(figs[0]?.y ?? 0);
      }
      // G5: ref chips in the sentence; G6: the link in the header row; J4: no repeated line.
      expect(await page.locator('.overview-rule-sentence .ref').count()).toBeGreaterThan(0);
      const link = await page.getByRole('button', { name: 'See the details' }).boundingBox();
      const sentence = await page.locator('.overview-rule-sentence').boundingBox();
      expect(link !== null && sentence !== null && link.y < sentence.y).toBe(true);
      await expect(page.locator('.overview-rule-why')).toHaveCount(0);
      // G7: the foot.
      await expect(page.locator('.screen-results .foot .why')).toHaveText('Want to test something else too?');
      await expect(page.getByRole('button', { name: 'Add a rule' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'See why it breaks' })).toHaveCount(0);
      // G8: the typed value is --ink on the typed tint.
      const typed = page.locator('.sheet-preview td.in').first();
      expect(await typed.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 244, 236)');
      // G9: the quiet button is left aligned under the text at phone width.
      if (width < 641) {
        const text = await page.locator('.recheck-row .recheck-text').boundingBox();
        const button = await page.locator('.recheck-row .drop-zone-button').boundingBox();
        expect(text !== null && button !== null && button.y > text.y && Math.abs(button.x - text.x) <= 2).toBe(true);
      }
    });

    test('H1 to H4, J5: the Finding_Detail', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await toOverview(page);
      await page.locator('.cover li.broken button').click();
      await expect(page.getByRole('button', { name: 'Copy the breaking input', exact: true })).toBeVisible();
      const back = await page.getByRole('button', { name: 'Back to findings' }).boundingBox();
      const h1 = await page.locator('h1.detail-rq').boundingBox();
      const means = await page.locator('.detail-means').boundingBox();
      expect(back !== null && means !== null && h1 !== null && back.y < means.y && means.y < h1.y).toBe(true);
      expect(await page.locator('h1.detail-rq').evaluate((el) => getComputedStyle(el).fontSize)).toBe(`${(13 / 16) * 16}px`);
      // Edited for 24.3 (L8): the headline is the Mock's phone size, 18px.
      expect(await page.locator('.detail-means').evaluate((el) => getComputedStyle(el).fontSize)).toBe(width < 641 ? '18px' : '20px');
      expect(await page.locator('h1.detail-rq .ref').count()).toBeGreaterThan(0);
      expect(await page.locator('.compare-side:last-child .compare-watched dd').evaluate((el) => getComputedStyle(el).fontSize)).toBe('16.8px');
      const roles = await page.locator('.breaking-input-line .role').allInnerTexts();
      expect(roles).toEqual(['Base', 'Refund', 'Rebooking']);
      await expect(page.locator('.detail-actions .why')).toHaveText('Paste it into the sheet to see the break yourself.');
      const copy = await page.getByRole('button', { name: 'Copy the breaking input', exact: true }).boundingBox();
      const foot = await page.locator('.detail-actions .why').boundingBox();
      if (copy !== null && foot !== null) {
        if (width < 641) expect(copy.y).toBeGreaterThan(foot.y);
        else expect(copy.x).toBeGreaterThan(foot.x + foot.width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe('at 390px: the band', () => {
  test.use({ viewport: { width: 390, height: 900 } });

  test('A4, J8: the two band buttons are full width and stacked', async ({ page }) => {
    await page.goto('/');
    const run = await runSampleButton(page).boundingBox();
    const own = await page.getByRole('button', { name: 'Use my own workbook' }).boundingBox();
    expect(run !== null && own !== null).toBe(true);
    if (run !== null && own !== null) {
      expect(own.y).toBeGreaterThan(run.y + run.height - 1);
      expect(Math.abs(run.width - own.width)).toBeLessThanOrEqual(1);
      expect(run.width).toBeGreaterThan(300);
    }
  });
});
