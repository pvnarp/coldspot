import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addDirectionRule, dropZoneInput, formulaWorkbook, LONG_MS } from './helpers';

// Round 4, the owner's further items (cold-read-design, task group 23, Requirement 35) in the
// browser. K1: the sample cards have one height and the filing details are not on a card.
// K2: no card holds an empty element. K3: a saved rule's Change and Remove share one row.
//
// Method: the production build served by e2e/server.ts, in Chromium, at 390 and 1440px. It
// measures element boxes (getBoundingClientRect) and reads text; it is not a pixel diff.
// Limits: Chromium only, one run per case.

const WIDTHS = [390, 1440] as const;

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    async function openSamples(page: Page): Promise<void> {
      await page.goto('/');
      await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
      await expect(page.locator('.samples .sample').first()).toBeVisible();
    }

    test('K1: every sample card has the same height within 1px and none shows the filing details', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await openSamples(page);
      const cards = page.locator('.samples .sample');
      expect(await cards.count()).toBeGreaterThanOrEqual(2);
      const heights = await cards.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
      const texts = await cards.allInnerTexts();
      for (const text of texts) expect(text).not.toMatch(/Exhibit|accession|EX-10|sec\.gov/i);
      const correct = page.locator('.samples .sample', { hasText: 'Correct commission sheet' });
      await expect(correct.locator('.sd')).toHaveText(/^Invented test material: /);
      expect(((await correct.locator('.sd').textContent()) ?? '').length).toBeLessThanOrEqual(100);
    });

    test('K2: no sample card holds an empty element', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await openSamples(page);
      const empty = await page.locator('.samples .sample').evaluateAll((cards) =>
        cards.flatMap((card) =>
          Array.from(card.querySelectorAll('*'))
            .filter((el) => el.children.length === 0 && (el.textContent ?? '').trim() === '')
            .map((el) => `${el.tagName.toLowerCase()}.${el.className}`),
        ),
      );
      expect(empty).toEqual([]);
      const direct = await page.locator('.samples .sample').evaluateAll((cards) =>
        cards.flatMap((card) =>
          Array.from(card.children).map((el) => ({ tag: el.tagName.toLowerCase(), text: (el.textContent ?? '').trim() })),
        ),
      );
      expect(direct.length).toBeGreaterThanOrEqual(6);
      for (const child of direct) expect(child.text, child.tag).not.toBe('');
      const planted = page.locator('.samples .sample', { hasText: 'Planted mistake: more sales, less pay' });
      await expect(planted).toHaveCount(1);
      await expect(planted.locator('.src')).toHaveText('Invented test material');
    });

    test('K2: every tag has one height of at most 24px and every name keeps its natural line height', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await openSamples(page);
      const tags = await page
        .locator('.samples .sample .src')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
      expect(tags.length).toBeGreaterThanOrEqual(2);
      expect(Math.max(...tags) - Math.min(...tags)).toBeLessThanOrEqual(1);
      expect(Math.max(...tags)).toBeLessThanOrEqual(24);
      const names = await page.locator('.samples .sample .sn').evaluateAll((els) => {
        const first = els[0];
        if (first === undefined) return null;
        // One line of the same style: a probe button in the same card.
        const probe = first.cloneNode(false) as HTMLElement;
        probe.textContent = 'A';
        first.parentElement?.appendChild(probe);
        const line = probe.getBoundingClientRect().height;
        probe.remove();
        return { line, heights: els.map((el) => el.getBoundingClientRect().height) };
      });
      if (names === null) throw new Error('no sample name');
      expect(names.line).toBeGreaterThan(0);
      for (const height of names.heights) {
        const lines = Math.round(height / names.line);
        expect(lines).toBeGreaterThanOrEqual(1);
        expect(lines).toBeLessThanOrEqual(2);
        expect(Math.abs(height - lines * names.line)).toBeLessThanOrEqual(1);
      }
    });

    test('K3: Change and Remove of a saved rule share one top within 2px', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await page.goto('/');
      await dropZoneInput(page).setInputFiles(formulaWorkbook());
      await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
      await addDirectionRule(page, 'B1', 'A1');
      const rule = page.locator('.say-rule').first();
      const change = await rule.getByRole('button', { name: 'Change', exact: true }).boundingBox();
      const remove = await rule.getByRole('button', { name: 'Remove', exact: true }).boundingBox();
      if (change === null || remove === null) throw new Error('a button has no box');
      expect(Math.abs(change.y - remove.y)).toBeLessThanOrEqual(2);
      expect(remove.x).toBeGreaterThan(change.x + change.width - 1);
    });
  });
}
