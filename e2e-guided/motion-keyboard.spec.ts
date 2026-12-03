import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import {
  LONG_MS,
  addDirectionRule,
  breakingRevision,
  dropZoneInput,
  formulaWorkbook,
  heldBaselines,
  holdBaselines,
  holdRuns,
  overviewHeading,
  releaseAllBaselines,
  releaseOneBaseline,
  releaseRuns,
  runSampleButton,
  startHolding,
  startHoldingBaselines,
  twoFormulaWorkbook,
} from './helpers';

// Reduced motion, keyboard and recheck tests (spec 3, task 24.5; requirements 3.8, 8.8, 12.8, 13.12,
// 16.9, 16.10 and 20.4).
//
// Method: the production build served by e2e/server.ts, Chromium only.
//
// Motion. Each mode runs two tests. The first reads the computed `transition-duration` and
// `animation-duration` of the Drop_Zone (empty, and in its drag-over state, made by a synthetic
// dragenter that carries a file) and of the Toast (shown by adding a rule on the Say_Screen), for the
// element and everything inside it. The second runs the Guided_Run with the page's `run` messages held
// (helpers.holdRuns), so the Checking_Screen stays on show: it reads the same two durations for the
// Checking_Screen and its descendants, counts `.checking-spinner` elements, then lets the run go and
// waits for the Overview.
//  - With `page.emulateMedia({ reducedMotion: 'reduce' })`: every duration is 0s and the Checking_Screen
//    holds no spinner, and the Guided_Run still ends on the Overview.
//  - With no preference (`reducedMotion: 'no-preference'`): every duration is 0.2s or less.
//
// Keyboard. With the clipboard permission granted to the context, the test goes from the Landing to the
// copy button with the keyboard alone: after the page loads it makes no click and no other pointer call
// and uses `keyboard.press` only. Tab moves to "Run the sample", Enter starts the Guided_Run, Tab moves
// to "See why it breaks", Enter opens the Finding_Detail (focus must land on its heading), Tab moves to
// "Copy the breaking input", Enter copies. The Toast and the clipboard text are checked.
//
// Recheck. An invented workbook (A1 typed, B1 = A1*2) gets one "Never goes down" rule on B1 and is
// checked: all clear. On the Findings view the Recheck_Row takes a revised file (B1 = IF(A1>5,0,A1*2))
// through its file input. The rule must be carried, exactly one Check of the one rule must run (an
// init script counts the Baseline_Run `run` messages, one for each rule checked: 1 after the first
// Check, 2 after the recheck; the mounts of the Checking_Screen are counted beside it), and the page must
// end on the Overview with the carried rule broken.
//
// Reduced-motion progress. Two invented rules are added and the Baseline_Run messages are held. The
// Checking_Screen reads "0 of 2 rules" with a determinate progress element (position 0, not -1); after
// one held Baseline_Run is released it reads "1 of 2 rules" with value 1 (criteria 8.8 and 16.9).
//
// Limits: Chromium only. The duration checks read computed styles, not what is seen on screen, and they
// cover the three named parts and their descendants, not every element of the page. "One Check" is
// counted by the Baseline_Run messages the page posts to the worker, which is one for each rule, so it
// is one Check of the one rule and not a count of every probe. The keyboard path covers
// one route (the Hero_Sample), not every control. The clipboard is the real Chromium clipboard of a
// context that was granted clipboard permissions.

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

// The largest transition or animation duration, in seconds, of an element and everything inside it.
async function maxDurations(locator: Locator): Promise<{ transition: number; animation: number; elements: number }> {
  return locator.first().evaluate((root) => {
    const seconds = (list: string): number =>
      Math.max(0, ...list.split(',').map((part) => {
        const text = part.trim();
        return text.endsWith('ms') ? parseFloat(text) / 1000 : parseFloat(text);
      }));
    const all = [root, ...Array.from(root.querySelectorAll('*'))];
    let transition = 0;
    let animation = 0;
    for (const element of all) {
      const style = getComputedStyle(element);
      transition = Math.max(transition, seconds(style.transitionDuration));
      animation = Math.max(animation, seconds(style.animationDuration));
    }
    return { transition, animation, elements: all.length };
  });
}

async function expectDurations(locator: Locator, mode: 'reduce' | 'no-preference', what: string): Promise<void> {
  const found = await maxDurations(locator);
  expect(found.elements, `${what} was found`).toBeGreaterThan(0);
  const limit = mode === 'reduce' ? 0 : 0.2;
  expect(found.transition, `${what} transition-duration (${mode})`).toBeLessThanOrEqual(limit);
  expect(found.animation, `${what} animation-duration (${mode})`).toBeLessThanOrEqual(limit);
}

async function fileDrag(page: Page): Promise<Awaited<ReturnType<Page['evaluateHandle']>>> {
  return page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['x'], 'sheet.xlsx'));
    return transfer;
  });
}

for (const mode of ['reduce', 'no-preference'] as const) {
  test.describe(`motion with reducedMotion ${mode}`, () => {
    test(`the Drop_Zone and the Toast durations (${mode})`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ reducedMotion: mode });
      await page.goto('/');
      const zone = page.getByTestId('drop-zone');
      await expectDurations(zone, mode, 'the Drop_Zone');
      // The drag-over state is a class change, so its transition is read in that state as well.
      const drag = await fileDrag(page);
      await zone.dispatchEvent('dragenter', { dataTransfer: drag });
      await expect(zone).toHaveClass(/drop-zone-over/);
      await expectDurations(zone, mode, 'the Drop_Zone in its drag-over state');
      await zone.dispatchEvent('dragleave', { dataTransfer: drag });

      await dropZoneInput(page).setInputFiles(formulaWorkbook());
      await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
      await addDirectionRule(page, 'B1', 'A1');
      const toast = page.locator('.toast');
      await expect(toast.getByRole('status')).toHaveText('Rule added');
      await expectDurations(toast, mode, 'the Toast');
    });

    test(`the Checking_Screen durations, spinner and the Guided_Run end (${mode})`, async ({ page }) => {
      test.setTimeout(150_000);
      await page.emulateMedia({ reducedMotion: mode });
      await holdRuns(page);
      await page.goto('/');
      await startHolding(page);
      await runSampleButton(page).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Checking your rules', exact: true })).toBeVisible({ timeout: LONG_MS });
      await expectDurations(page.locator('.screen-checking'), mode, 'the Checking_Screen');
      const spinners = await page.locator('.screen-checking .checking-spinner').count();
      if (mode === 'reduce') expect(spinners, 'no spinner under reduced motion').toBe(0);
      else {
        // Control: with no preference the same reading finds motion, so a reading of 0s under
        // reduce is a result and not a blind spot.
        expect(spinners).toBe(1);
        expect((await maxDurations(page.locator('.screen-checking'))).animation).toBeGreaterThan(0);
      }
      // The progress element still shows (still frames: text and value in place).
      await expect(page.locator('.screen-checking progress')).toHaveCount(1);
      await expect(page.locator('.screen-checking .checking-progress-text')).toHaveText(/^\d+ of \d+ rules$/);
      await releaseRuns(page);
      await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
    });
  });
}

test('under reduced motion the progress is determinate and moves as each rule finishes', async ({ page }) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdBaselines(page);
  await page.goto('/');
  await dropZoneInput(page).setInputFiles(twoFormulaWorkbook());
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
  await addDirectionRule(page, 'B1', 'A1');
  await addDirectionRule(page, 'C1', 'A1');
  await startHoldingBaselines(page);
  await page.getByRole('button', { name: 'Check rules', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Checking your rules', exact: true })).toBeVisible({ timeout: LONG_MS });

  const text = page.locator('.screen-checking .checking-progress-text');
  const bar = page.locator('.screen-checking progress');
  const state = (): Promise<{ position: number; value: number; max: number }> =>
    bar.evaluate((element) => {
      const progress = element as HTMLProgressElement;
      return { position: progress.position, value: progress.value, max: progress.max };
    });
  await expect.poll(() => heldBaselines(page), { timeout: LONG_MS }).toBe(1);
  await expect(text).toHaveText('0 of 2 rules');
  expect(await state(), 'determinate at the start (position is -1 when indeterminate)').toEqual({ position: 0, value: 0, max: 2 });
  expect(await page.locator('.screen-checking .checking-spinner').count(), 'no spinner under reduced motion').toBe(0);

  await releaseOneBaseline(page);
  await expect(text).toHaveText('1 of 2 rules', { timeout: LONG_MS });
  expect(await state(), 'the value moved with the first finished rule').toEqual({ position: 0.5, value: 1, max: 2 });

  await releaseAllBaselines(page);
  // Both rules hold on this sheet, so the run ends on the All_Clear_State.
  await expect(page.getByRole('heading', { level: 1, name: 'All clear', exact: true })).toBeVisible({ timeout: LONG_MS });
});

async function activeLabel(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) return '';
    return (active.getAttribute('aria-label') ?? active.textContent ?? '').trim();
  });
}

// Presses Tab until the focused control's name matches, and returns the names passed on the way.
async function tabTo(page: Page, label: string | RegExp, max = 80): Promise<string[]> {
  const passed: string[] = [];
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const name = await activeLabel(page);
    passed.push(name);
    if (typeof label === 'string' ? name === label : label.test(name)) return passed;
  }
  throw new Error(`Tab did not reach ${String(label)} in ${String(max)} presses; it passed ${passed.join(' | ')}`);
}

test('the keyboard alone goes from the Landing to the Finding_Detail and the copy button', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/');
  await expect(runSampleButton(page)).toBeVisible();

  // From here on only the keyboard is used.
  await tabTo(page, 'Run the sample');
  await expect(runSampleButton(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });

  // The Overview's order puts "See why it breaks" after the map and the list of rules. Focus stays
  // where the real Guided_Run leaves it; Tab goes on from there.
  await tabTo(page, 'See why it breaks');
  await page.keyboard.press('Enter');
  const sentence = await page.getByRole('heading', { level: 1 }).innerText();
  expect(sentence).toMatch(/should stay the same/);
  await expect(page.getByRole('button', { name: 'Copy the breaking input', exact: true })).toBeVisible();
  // Requirement 13, criterion 15: focus moves to the Finding_Detail heading when it opens.
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('H1');
  expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe(sentence.trim());

  await tabTo(page, 'Copy the breaking input');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Copied the breaking input' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Tracker!B19 = 10000000\nTracker!B20 = -5000000\nTracker!B21 = 5000000');
});

test('a recheck with a revised file carries the rules, runs one Check and ends on the Overview', async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    const w = window as unknown as { __checkingMounts: number; __baselineRuns: number };
    w.__checkingMounts = 0;
    w.__baselineRuns = 0;
    // Every Baseline_Run (a `run` message with no input assignment) is the start of one rule's Check.
    const original = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]): void {
      const message = args[0] as { type?: unknown; request?: { inputs?: unknown } } | null;
      if (message?.type === 'run' && Array.isArray(message.request?.inputs) && message.request.inputs.length === 0) w.__baselineRuns += 1;
      original.apply(this, args);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.addedNodes)) {
          if (node instanceof Element && (node.matches('.screen-checking') || node.querySelector('.screen-checking') !== null)) w.__checkingMounts += 1;
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const mounts = (): Promise<number> => page.evaluate(() => (window as unknown as { __checkingMounts: number }).__checkingMounts);
  const baselines = (): Promise<number> => page.evaluate(() => (window as unknown as { __baselineRuns: number }).__baselineRuns);

  await page.goto('/');
  await dropZoneInput(page).setInputFiles(formulaWorkbook('first.xlsx'));
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
  await addDirectionRule(page, 'B1', 'A1');
  expect(await mounts(), 'loading and adding a rule start no Check').toBe(0);
  expect(await baselines(), 'loading and adding a rule run no rule').toBe(0);
  await page.getByRole('button', { name: 'Check rules', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'All clear', exact: true })).toBeVisible({ timeout: LONG_MS });
  expect(await mounts()).toBe(1);
  expect(await baselines(), 'the first Check ran the one rule once').toBe(1);
  const ruleBefore = await page.locator('ul.overview-rules > li .overview-rule-sentence').allInnerTexts();
  expect(ruleBefore).toHaveLength(1);

  await page.locator('.view-switch').getByRole('button', { name: 'Findings', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Findings', exact: true })).toBeVisible();
  await expect(page.locator('.recheck-row')).toContainText('Fixed the sheet? Drop the new file here to check again with the same rules.');

  // The revised file: B1 now falls to 0 when A1 passes 5, so the carried rule breaks.
  await page.locator('.recheck-row input[type="file"]').setInputFiles(breakingRevision());
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
  await expect(page.getByText('Broken: 1. Holds: 0.', { exact: false })).toBeVisible();
  // The same rule is listed, carried over, and exactly one more Check ran.
  expect(await page.locator('ul.overview-rules > li .overview-rule-sentence').allInnerTexts()).toEqual(ruleBefore);
  expect(await mounts(), 'one Check screen for the recheck').toBe(2);
  expect(await baselines(), 'exactly one more Check of the one rule ran (its Baseline_Run went to the worker once)').toBe(2);
});
