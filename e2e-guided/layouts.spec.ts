import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { dropZoneInput, formulaWorkbook, horizontalOverflow, LONG_MS, overviewHeading, runSampleButton, walkScreens, wideWorkbook } from './helpers';

// Screen size tests (spec 3, task 24.2; requirements 15.1 to 15.10, 13.6 and 20.4).
//
// Method: the production build served by e2e/server.ts, Chromium only. One test per viewport walks
// every Screen of Steps 1 to 3 (landing, file problem, loading, say, fix, checking, overview, results,
// finding detail, all clear; see helpers.walkScreens) and reads the layout in the browser:
//  - 1280 by 800, 360 by 640 and 320 by 568: on every Screen `scrollWidth <= clientWidth`.
//  - 360 by 640 only: on the Landing the Run_Sample_Button's box lies inside the viewport; on every
//    Screen each visible button and each Step_Track button has a box of at least 44 by 44; each
//    visible text field and select has a computed font size of at least 16 px.
//  - 360: the Compare_Row's two sides are stacked (the second starts below the first ends).
//  - 360 Say_Screen: exactly one template card shows with the picker; choosing another radio shows
//    that card and hides the first; "More kinds of rule" adds two radio choices; the Tab key visits
//    the picker and the shown card's slots only and no control of a hidden card. At 1280 the three
//    first cards show and the picker is hidden.
//  - The Workbook_Map frame (`.map-frame`) is focusable (tabindex 0) and named ("Map of {sheet}") on
//    the Hero_Sample's Overview at 360. The Hero_Sample's map is 196 units wide and fits, so a second
//    test builds an invented workbook 40 columns wide, checks it and shows that its frame scrolls
//    inside itself while the page does not.
//
// Limits: Chromium only; the sizes are bounding boxes and computed styles, not a look at pixels. The
// 44 by 44 check covers visible native buttons, elements with role button, links, the Step_Track's
// buttons and, for a Broken map tile, its 44 by 44 hit region (the tile's own group is the 20 by 18
// ghost; the hit region is the tap area, see tapTargetsTooSmall). Links appear only when the owner fills in a Site_Config address, which is not the
// case in this build, so no link was measured. Screens are reached by the walk above in one session
// per size, so a Screen state that the walk does not reach is not measured. The Checking_Screen is
// held on show by delaying the page's `run` messages to the Engine_Worker (helpers.holdRuns).

const SIZES = [
  { name: '1280 by 800', width: 1280, height: 800 },
  { name: '360 by 640', width: 360, height: 640 },
  { name: '320 by 568', width: 320, height: 568 },
] as const;

async function visibleBoxes(locator: Locator): Promise<{ text: string; width: number; height: number }[]> {
  return locator.evaluateAll((elements) =>
    elements
      .map((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        const shown = style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
        return {
          shown,
          text: (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 40),
          width: box.width,
          height: box.height,
        };
      })
      .filter((entry) => entry.shown),
  );
}

async function tapTargetsTooSmall(page: Page): Promise<string[]> {
  // A Broken map tile's pointer target is its hit region (`.map-hit`, 44 by 44 units, layout.css), a
  // separate aria-hidden layer. The tile's own group is only the 20 by 18 ghost, kept for the keyboard
  // and the accessible name, so the tile is measured through its hit region (PR #99 review 2).
  const targets = page.locator('button, [role="button"]:not(.map-broken-tile), .step-track button, a[href], .map-hit');
  const boxes = await visibleBoxes(targets);
  return boxes.filter((box) => box.width < 44 || box.height < 44).map((box) => `${box.text}: ${box.width.toFixed(1)} by ${box.height.toFixed(1)}`);
}

async function smallFields(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('input:not([type="file"]):not([type="radio"]):not([type="checkbox"]), select, textarea'))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0;
      })
      .map((element) => ({ label: element.getAttribute('aria-label') ?? element.tagName, size: parseFloat(getComputedStyle(element).fontSize) }))
      .filter((field) => field.size < 16)
      .map((field) => `${field.label}: ${String(field.size)}px`),
  );
}

test('control: a wide element on purpose is counted as overflow', async ({ page }) => {
  await page.goto('/');
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await page.evaluate(() => {
    const wide = document.createElement('div');
    wide.style.width = '3000px';
    wide.style.height = '10px';
    document.body.appendChild(wide);
  });
  expect(await horizontalOverflow(page)).toBeGreaterThan(0);
});

for (const size of SIZES) {
  test(`every Screen fits at ${size.name}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    const overflows: string[] = [];
    const smallTargets: string[] = [];
    const smallText: string[] = [];
    await walkScreens(page, async (name) => {
      const overflow = await horizontalOverflow(page);
      if (overflow > 0) overflows.push(`${name}: ${String(overflow)}px`);
      if (size.width === 360) {
        if (name === 'landing') {
          const box = await runSampleButton(page).boundingBox();
          expect(box, 'the Run_Sample_Button has a box').not.toBeNull();
          if (box === null) return;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(size.width);
          expect(box.y + box.height).toBeLessThanOrEqual(size.height);
        }
        for (const entry of await tapTargetsTooSmall(page)) smallTargets.push(`${name} ${entry}`);
        for (const entry of await smallFields(page)) smallText.push(`${name} ${entry}`);
      }
    });
    expect(overflows, 'Screens with horizontal overflow').toEqual([]);
    if (size.width === 360) {
      expect(smallTargets, 'buttons and Step_Track entries under 44 by 44').toEqual([]);
      expect(smallText, 'text fields and selects under 16 px').toEqual([]);
    }
  });
}

test('the Compare_Row is stacked at 360 and the map frame is named and reachable', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await runSampleButton(page).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });

  // The map frame: focusable, named, and scrolling inside itself when the sheet is wider.
  const frames = page.locator('.map-frame');
  await expect(frames.first()).toBeVisible();
  await expect.poll(() => frames.count()).toBeGreaterThan(0);
  const frameCount = await frames.count();
  for (let i = 0; i < frameCount; i += 1) {
    const frame = frames.nth(i);
    await expect(frame).toHaveAttribute('tabindex', '0');
    await expect(frame).toHaveAttribute('aria-label', /^Map of .+/);
  }
  await expect(page.getByRole('group', { name: /^Map of / }).first()).toBeVisible();
  await frames.first().focus();
  expect(await frames.first().evaluate((element) => document.activeElement === element)).toBe(true);
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  // The Compare_Row on the Finding_Detail.
  await page.getByRole('button', { name: 'See why it breaks', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy the breaking input', exact: true })).toBeVisible();
  const before = await page.locator('.compare-side').nth(0).boundingBox();
  const after = await page.locator('.compare-side').nth(1).boundingBox();
  expect(before, 'the before side has a box').not.toBeNull();
  expect(after, 'the after side has a box').not.toBeNull();
  if (before === null || after === null) return;
  // Stacked: the after side starts at or below the bottom of the before side, and they overlap in x.
  expect(after.y).toBeGreaterThanOrEqual(before.y + before.height - 1);
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
});

test('a wide sheet scrolls inside its own map frame', async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  await dropZoneInput(page).setInputFiles(wideWorkbook());
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
  await page.getByRole('radio', { name: 'Never goes down' }).check();
  const card = page.locator('section.template-card[aria-label="Never goes down"]');
  await card.getByLabel('Watched cell', { exact: true }).fill('A1');
  await card.getByLabel('Input cell', { exact: true }).fill('A2');
  await card.getByLabel('Try values for A2 smallest').fill('0');
  await card.getByLabel('Try values for A2 largest').fill('10');
  await card.getByLabel('Try values for A2 step').fill('1');
  await card.getByRole('button', { name: 'Add rule' }).click();
  await page.getByRole('button', { name: 'Check rules', exact: true }).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });

  const frame = page.locator('.map-frame').first();
  await expect(frame).toHaveAttribute('tabindex', '0');
  await expect(frame).toHaveAttribute('aria-label', /^Map of .+/);
  const sizes = await frame.evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth }));
  expect(sizes.scroll, 'the map is wider than its frame').toBeGreaterThan(sizes.client);
  expect(await horizontalOverflow(page), 'the page itself does not scroll sideways').toBeLessThanOrEqual(0);
  await frame.focus();
  expect(await frame.evaluate((element) => document.activeElement === element)).toBe(true);
  // The frame scrolls: setting scrollLeft moves it.
  await frame.evaluate((element) => {
    element.scrollLeft = 50;
  });
  expect(await frame.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
});

async function shownCards(page: Page): Promise<string[]> {
  return page.locator('.screen-say .template-card').evaluateAll((cards) =>
    cards
      .filter((card) => {
        const box = card.getBoundingClientRect();
        return getComputedStyle(card).display !== 'none' && box.width > 0 && box.height > 0;
      })
      .map((card) => card.getAttribute('aria-label') ?? ''),
  );
}

async function openSay(page: Page): Promise<void> {
  await page.goto('/');
  await dropZoneInput(page).setInputFiles(formulaWorkbook());
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
}

test('the Say_Screen shows one template card and the picker at 360', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 640 });
  await openSay(page);

  const picker = page.locator('.screen-say .template-picker');
  await expect(picker).toBeVisible();
  const radios = picker.getByRole('radio');
  await expect(radios).toHaveCount(3);
  const first = await shownCards(page);
  expect(first).toHaveLength(1);

  // Choosing another radio shows that card and hides the first.
  await picker.getByRole('radio', { name: 'Never goes down' }).check();
  const second = await shownCards(page);
  expect(second).toEqual(['Never goes down']);
  expect(second[0]).not.toBe(first[0]);
  await expect(page.getByRole('group', { name: first[0] ?? '', exact: true })).toHaveCount(0);

  // "More kinds of rule" adds two choices to the picker.
  await page.getByRole('button', { name: 'More kinds of rule', exact: true }).click();
  await expect(radios).toHaveCount(5);
  expect(await shownCards(page)).toHaveLength(1);

  // The keyboard reaches the picker and the shown card's slots only. Start from the heading and press
  // Tab through the page, noting where each focused control sits.
  await picker.getByRole('radio', { name: 'Never goes down' }).check();
  await page.locator('.screen-say h1').evaluate((heading) => {
    heading.setAttribute('tabindex', '-1');
    (heading as HTMLElement).focus();
  });
  const seen: { place: string; label: string }[] = [];
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press('Tab');
    const where = await page.evaluate(() => {
      const active = document.activeElement;
      if (active === null || active === document.body) return null;
      const label = active.getAttribute('aria-label') ?? active.textContent?.trim().slice(0, 40) ?? active.tagName;
      let place = 'other';
      if (active.closest('.template-picker') !== null) place = 'picker';
      else if (active.closest('.template-card[data-shown="true"]') !== null) place = 'shown-card';
      else if (active.closest('.template-card[data-shown="false"]') !== null) place = 'hidden-card';
      return { place, label };
    });
    if (where === null) break;
    seen.push(where);
    if (where.label === 'More kinds of rule') break;
  }
  expect(seen.filter((entry) => entry.place === 'hidden-card'), 'focus entered a hidden card').toEqual([]);
  expect(seen.some((entry) => entry.place === 'picker')).toBe(true);
  const cardStops = seen.filter((entry) => entry.place === 'shown-card').map((entry) => entry.label);
  // The shown card is "Never goes down": its slots and its button are all reached.
  expect(cardStops).toEqual(expect.arrayContaining(['Watched cell', 'Input cell']));
  expect(cardStops).toContain('Add rule');
  expect(seen.map((entry) => entry.label)).toContain('More kinds of rule');
});

test('the Say_Screen shows three template cards and no picker at 1280', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSay(page);
  await expect(page.locator('.screen-say .template-picker')).toBeHidden();
  expect(await shownCards(page)).toEqual(['Unchanged when a refund is offset', 'Never goes down', 'Stays between two numbers']);
});
