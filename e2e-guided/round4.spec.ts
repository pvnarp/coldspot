import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { dropZoneInput, formulaWorkbook, kindTile, LONG_MS, overviewHeading, runSampleButton, textFile } from './helpers';

// Round 4 (cold-read-design, task group 21, Requirement 33) in the browser.
//
// Method: the production build served by e2e/server.ts, in Chromium, at 390 and 1440px. It reads
// what the page shows (headings, classes, boxes and computed styles), not pixels. J1 is timed with
// a MutationObserver from the press of "Run the sample" to the Overview.
// Limits: Chromium only, one run per case, the speed of the machine that runs it; no pixel diff
// against the mock.

const WIDTHS = [390, 1440] as const;

async function openSay(page: Page): Promise<void> {
  await page.goto('/');
  await dropZoneInput(page).setInputFiles(formulaWorkbook());
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
}

test('J1: Run the sample shows Step 2 filled, then Checking with a moving real count, then the Overview', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.addInitScript(() => {
    const log: { what: string; at: number; text?: string }[] = [];
    (window as unknown as { __flow: typeof log }).__flow = log;
    const read = (): void => {
      const h1 = document.querySelector('h1')?.textContent ?? '';
      const last = log[log.length - 1];
      if (last === undefined || last.what !== h1) log.push({ what: h1, at: performance.now() });
      const n = document.querySelector('.screen-checking .bignum .n')?.textContent;
      if (n !== undefined && n !== null) {
        const prev = [...log].reverse().find((e) => e.what === 'count');
        if (prev === undefined || prev.text !== n) log.push({ what: 'count', at: performance.now(), text: n });
        const of = document.querySelector('.screen-checking .bignum .of')?.textContent ?? '';
        const prevOf = [...log].reverse().find((e) => e.what === 'of');
        if (prevOf === undefined || prevOf.text !== of) log.push({ what: 'of', at: performance.now(), text: of });
      }
      if (document.querySelector('.filled') !== null && !log.some((e) => e.what === 'filled')) {
        log.push({ what: 'filled', at: performance.now(), text: document.querySelector('.filled')?.textContent ?? '' });
      }
    };
    new MutationObserver(read).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
  const log = await page.evaluate(() => (window as unknown as { __flow: { what: string; at: number; text?: string }[] }).__flow);
  const order = log.filter((e) => e.what !== 'count').map((e) => e.what);
  const say = order.indexOf('Say what should hold');
  const checking = order.indexOf('Checking your rules');
  const overview = order.findIndex((text) => /^\d+ of \d+ rules? broke\./.test(text)); // J2: the h1 is the verdict sentence
  expect(say, 'Step 2 showed').toBeGreaterThanOrEqual(0);
  expect(checking, 'Checking came after Step 2').toBeGreaterThan(say);
  expect(overview, 'the Overview came last').toBeGreaterThan(checking);
  expect(log.find((e) => e.what === 'filled')?.text).toBe('Coldspot filled this rule for the sample. Checking it next.');
  const at = (what: string | RegExp): number =>
    log.find((e) => (typeof what === 'string' ? e.what === what : what.test(e.what)))?.at ?? Number.NaN;
  expect(at('Checking your rules') - at('Say what should hold'), 'Step 2 held about 2.2 s').toBeGreaterThan(1800);
  expect(at(/^\d+ of \d+ rules? broke\./) - at('Checking your rules'), 'Checking held at least about 2.4 s').toBeGreaterThan(2000); // J2: the Overview h1 is the verdict
  const counts = log.filter((e) => e.what === 'count').map((e) => Number((e.text ?? '').replace(/,/g, '')));
  expect(counts.some((n) => n > 0) && counts.length >= 3, `the count moved (saw ${counts.join(', ')})`).toBe(true);
  for (let i = 1; i < counts.length; i += 1) expect(counts[i] ?? 0).toBeGreaterThanOrEqual(counts[i - 1] ?? 0);
  // J1 follow-up: the second number is the planned runs (78 for the sample), the count ends there, and
  // the line never says "tried".
  expect(Math.max(...counts)).toBeLessThanOrEqual(78);
  const ofs = log.filter((e) => e.what === 'of').map((e) => e.text);
  expect(ofs.length).toBeGreaterThan(0);
  for (const text of ofs) expect(text).toBe('of 78 scenarios run');
});

test('J1: with reduced motion Run the sample goes to the results with no Step 2 hold', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
  await expect(page.locator('.filled')).toHaveCount(0);
});

for (const width of WIDTHS) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('D1 to D4: tiles, one sentence of chips, How far to test and the foot rows', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await openSay(page);
      await expect(page.locator('.screen-say input[type="radio"]')).toHaveCount(0);
      await expect(page.locator('.screen-say .tpls .tpl:not(.morebtn)')).toHaveCount(3);
      await kindTile(page, 'Never goes down').click();
      const visible = await page.locator('.screen-say .template-card').evaluateAll((cards) =>
        cards.filter((c) => getComputedStyle(c).display !== 'none').map((c) => c.getAttribute('aria-label')),
      );
      expect(visible).toEqual(['Never goes down']);
      const card = page.locator('section.template-card[aria-label="Never goes down"]');
      const caret = await card.locator('.slotw').first().evaluate((el) => getComputedStyle(el, '::after').borderTopColor);
      expect(caret).not.toBe('rgba(0, 0, 0, 0)');
      // Edited for 24.0d (Requirement 36, criterion 4): "How far to test" starts closed, and is opened to read its grid.
      await expect(card.locator('details.adv')).not.toHaveAttribute('open', '');
      await card.locator('details.adv > summary').click();
      const columns = await card.locator('.fr.three').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
      expect(columns).toBe(width < 641 ? 1 : 3);
      await expect(card.locator('.foot').getByRole('button', { name: /^Add (another )?rule$/ })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });

    test('E1: a bad rule marks its parts inline, and the foot says how many', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await openSay(page);
      await kindTile(page, 'Never goes down').click();
      const card = page.locator('section.template-card[aria-label="Never goes down"]');
      await card.getByLabel('Watched cell', { exact: true }).fill('ZZZ999999');
      await card.getByLabel('Input cell', { exact: true }).fill('A1');
      // Edited for 24.0d: "How far to test" starts closed, so it is opened first.
      await card.locator('details.adv > summary').click();
      await card.getByLabel('Try values for A1 smallest').fill('0');
      await card.getByLabel('Try values for A1 largest').fill('10');
      await card.getByLabel('Try values for A1 step').fill('0');
      await card.getByRole('button', { name: /^Add (another )?rule$/ }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'This rule needs a fix', exact: true })).toBeVisible();
      const form = page.locator('.screen-fix .template-card');
      await expect(form.locator('.slotw.bad')).toHaveCount(1);
      await expect(form.locator('.hint.warn')).toHaveCount(1);
      await expect(form.locator('details.adv .err')).toHaveCount(1);
      await expect(form.locator('.foot .why')).toHaveText('Fix the 2 marked parts to check this rule.');
      await expect(form.locator('.foot [data-heat]')).toBeDisabled();
      const lines = await form.locator('.hint.warn').evaluate((el) => {
        const box = el.getBoundingClientRect();
        return { width: box.width, parent: (el.parentElement?.getBoundingClientRect().width ?? 0) };
      });
      expect(lines.width, 'the problem line runs the width of its list').toBeGreaterThan(lines.parent - 2);
    });

    test('C1, A2 and B1: the file problem panel, no ring on the focused heading, the centred drop zone', async ({ page }) => {
      test.setTimeout(LONG_MS);
      await page.goto('/');
      const zone = page.getByTestId('drop-zone');
      expect(await zone.evaluate((el) => getComputedStyle(el).textAlign)).toBe('center');
      await expect(zone.locator('.ico svg')).toHaveCount(1);
      await dropZoneInput(page).setInputFiles(textFile());
      const alert = page.getByRole('alert');
      await expect(alert).toHaveClass(/problem/);
      expect(await alert.locator('.pi').evaluate((el) => getComputedStyle(el, '::before').content)).toContain('!');
      await expect(page.getByRole('button', { name: 'Run the sample instead', exact: true })).toHaveCount(0);
      // A2: a heading the app focuses draws no ring. The app's own focus move is read when it happened;
      // a programmatic focus of the same kind is then made and read in every case.
      const heading = page.locator('h1[tabindex="-1"]');
      if ((await heading.count()) > 0 && (await heading.evaluate((el) => el === document.activeElement))) {
        expect(await heading.evaluate((el) => getComputedStyle(el).outlineColor)).toBe('rgba(0, 0, 0, 0)');
      }
      const ring = await page.locator('h1').first().evaluate((el) => {
        el.setAttribute('tabindex', '-1');
        (el as HTMLElement).focus();
        return { focused: document.activeElement === el, color: getComputedStyle(el).outlineColor };
      });
      expect(ring).toEqual({ focused: true, color: 'rgba(0, 0, 0, 0)' });
      // A control keeps its ring after a key press.
      await page.keyboard.press('Tab');
      const control = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return el === null ? null : { tag: el.tagName, style: getComputedStyle(el).outlineStyle };
      });
      expect(control?.style).not.toBe('none');
    });
  });
}

test('J7: at 390px the current step tile fills the row and the others show the mark only', async ({ page }) => {
  test.setTimeout(LONG_MS);
  await page.setViewportSize({ width: 390, height: 844 });
  await openSay(page);
  const sizes = await page.locator('.cold-band .step-item').evaluateAll((items) =>
    items.map((li) => ({ current: li.classList.contains('step-current'), width: li.getBoundingClientRect().width })),
  );
  const current = sizes.find((s) => s.current);
  const others = sizes.filter((s) => !s.current);
  expect(current).toBeDefined();
  for (const other of others) expect(other.width).toBeLessThan((current?.width ?? 0) / 2);
  const done = page.locator('.cold-band .step-done:not(.step-current) .step-button').first();
  await expect.poll(() => done.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(255, 255, 255, 0.08)');
});
