import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  dropZoneInput,
  holdRuns,
  LONG_MS,
  releaseRuns,
  runSampleButton,
  runTheSample,
  startHolding,
  textFile,
} from './helpers';

// Round 4 after-pass (cold-read-design, task group 24, Requirement 36) in the browser: the high items
// of the round 4 review (kept outside the repo), section L.
//   24.1 (L6)  the Checking label never breaks inside a word.
//   24.2 (L7)  no gap over 48px inside the findings card, at 390 and 1440px.
//   24.3 (L8)  the ghost value of the detail grid is fully visible or the frame scrolls sideways.
//   24.4 (L9)  one line per rule error at 390px: the message and, stacked under it, its hint.
//   24.5 (L10) the problem panel's top is within 260px of the page top at 390px.
//
// Method: the production build served by e2e/server.ts, in Chromium. It measures element boxes and
// text ranges (getBoundingClientRect, getClientRects); it is not a pixel diff. Limits: Chromium only,
// invented sample workbooks, one run per case.

async function openFindings(page: Page): Promise<void> {
  await runTheSample(page);
  await page.locator('.view-switch').getByRole('button', { name: 'Findings', exact: true }).click();
  await expect(page.locator('.screen-results')).toBeVisible();
}

test.describe('at 390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('24.1 (L6): the Checking label "Checking:" stays on one line, in one piece', async ({ page }) => {
    test.setTimeout(LONG_MS);
    await holdRuns(page);
    await page.goto('/');
    await startHolding(page);
    await runSampleButton(page).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Checking your rules', exact: true })).toBeVisible({ timeout: LONG_MS });
    const running = page.locator('.checking-running');
    await expect(running).toBeVisible();
    const pieces = await running.evaluate((el) => {
      const text = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').includes('Checking:'));
      if (text === undefined) return -1;
      const range = document.createRange();
      const at = (text.textContent ?? '').indexOf('Checking:');
      range.setStart(text, at);
      range.setEnd(text, at + 'Checking:'.length);
      return range.getClientRects().length;
    });
    expect(pieces).toBe(1);
    // One spinner and no second dot beside it: the file line has no dot of its own here.
    const dot = await page.locator('.screen-checking > .file-line').evaluate((el) => getComputedStyle(el, '::before').display);
    expect(dot).toBe('none');
    await releaseRuns(page);
  });

  test('24.3 (L8): the ghost value of "Where it breaks" is fully visible or the frame scrolls sideways', async ({ page }) => {
    test.setTimeout(LONG_MS);
    await openFindings(page);
    await page.getByRole('button', { name: 'See why' }).first().click();
    const frame = page.locator('.detail-input-card .sheet-preview-frame');
    await expect(frame).toBeVisible();
    const state = await frame.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const value = el.querySelector('td.ghost .preview-value')?.getBoundingClientRect();
      return {
        scrolls: el.scrollWidth > el.clientWidth,
        overflowX: getComputedStyle(el).overflowX,
        inside: value !== undefined && value.left >= box.left - 1 && value.right <= box.right + 1,
        hasValue: value !== undefined,
      };
    });
    expect(state.hasValue).toBe(true);
    expect(state.inside || (state.scrolls && ['auto', 'scroll'].includes(state.overflowX))).toBe(true);
    // The frame is the one thing that scrolls: the page does not.
    const page_ = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(page_).toBeLessThanOrEqual(0);
    // The headline is at the Mock's phone size (18px) and "Off by" spans the card.
    const means = await page.locator('.detail-means').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(means).toBeLessThanOrEqual(18.5);
    const off = await page.locator('.detail-figure-off').evaluate((el) => {
      const own = el.getBoundingClientRect();
      const parent = (el.parentElement as HTMLElement).getBoundingClientRect();
      return own.width / parent.width;
    });
    expect(off).toBeGreaterThan(0.95);
  });

  test('24.4 (L9): each rule error is one line, the message and its hint stacked at full width', async ({ page }) => {
    test.setTimeout(LONG_MS);
    await page.goto('/');
    await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
    await page.getByRole('button', { name: 'Correct commission sheet', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
    await page.getByRole('button', { name: /^Add (another )?rule$/ }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'This rule needs a fix', exact: true })).toBeVisible();
    const hints = page.locator('.screen-fix .fix-hint.hint');
    expect(await hints.count()).toBeGreaterThanOrEqual(1);
    const rows = await hints.evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect();
        const text = el.querySelector('.fix-hint-text')?.getBoundingClientRect();
        const fix = el.querySelector('.fix-hint-fix')?.getBoundingClientRect();
        return {
          stacked: text !== undefined && fix !== undefined && fix.top >= text.bottom - 1,
          sameColumn: text !== undefined && fix !== undefined && Math.abs(fix.left - text.left) <= 1,
          wide: text !== undefined && text.width >= box.width * 0.8,
        };
      }),
    );
    for (const row of rows) {
      expect(row.stacked).toBe(true);
      expect(row.sameColumn).toBe(true);
      expect(row.wide).toBe(true);
    }
    // No orphan "2." label: with section 1 hidden the label has no number.
    await expect(page.locator('.screen-fix .cap')).toHaveText('Point it at cells');
    // The current stepper pill's text sits on the centre line of its pill.
    const centre = await page.locator('.cold-band .step-current .step-button').evaluate((el) => {
      const box = el.getBoundingClientRect();
      const after = getComputedStyle(el, '::after');
      return { alignSelf: after.alignSelf, height: box.height };
    });
    expect(centre.alignSelf).toBe('center');
  });

  test('24.5 (L10): a file problem puts its panel within 260px of the page top', async ({ page }) => {
    test.setTimeout(LONG_MS);
    await page.goto('/');
    await dropZoneInput(page).setInputFiles(textFile());
    const panel = page.locator('.file-problem').first();
    await expect(panel).toBeVisible();
    const top = await panel.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    expect(top).toBeLessThanOrEqual(260);
    // The hero, the "What a check finds" card, the second drop zone and the samples link are hidden.
    for (const selector of ['.landing-audience', '.card.loop', '.open-card > .drop-zone', '.open-card > .disclosure']) {
      const size = await page.locator(selector).first().evaluate((el) => {
        const box = el.getBoundingClientRect();
        return Math.max(box.width, box.height);
      });
      expect(size, selector).toBeLessThanOrEqual(1);
    }
  });
});

for (const width of [390, 1440] as const) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`24.2 (L7): no gap over 48px inside the findings card at ${width}px`, async ({ page }) => {
      test.setTimeout(LONG_MS);
      await openFindings(page);
      const gaps = await page.locator('.screen-results .screen-card-body').first().evaluate((card) => {
        const kids = Array.from(card.children)
          .map((el) => ({ el, box: el.getBoundingClientRect(), position: getComputedStyle(el).position }))
          .filter((k) => k.position !== 'absolute' && k.box.height > 0);
        const out: number[] = [];
        for (let i = 1; i < kids.length; i += 1) {
          const prev = kids[i - 1];
          const next = kids[i];
          if (prev === undefined || next === undefined) continue;
          out.push(next.box.top - prev.box.bottom);
        }
        return out;
      });
      expect(gaps.length).toBeGreaterThan(0);
      for (const gap of gaps) expect(gap).toBeLessThanOrEqual(48);
      // The header of the finding card is one row, "See why" on one line.
      const link = await page.locator('.overview-rule-broken > .link-button').first().evaluate((el) => el.getBoundingClientRect().height);
      expect(link).toBeLessThanOrEqual(48);
    });
  });
}
