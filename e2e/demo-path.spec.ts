import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import { APP_ORIGIN } from './fixtures';

// The demo path (spec 3, Browser_Guided_Tests, owner order 2026-12-02): one serial block, one test per
// step, from the Landing to the All_Clear_State. The count of steps passing out of 10 is the measure
// of how far spec 3 is built.
//
// Why this file is outside the gate: several steps drive Screens that are not built yet (the
// Results_View, the Finding_Detail with its copy button, the All_Clear_State on the Overview path),
// so the file is expected to fail today. playwright.config.ts ignores it, and `npm run test:demo`
// (playwright.demo.config.ts) runs only this file. It joins `npm run test:e2e` once all ten steps pass.
//
// Method: the real production build served by e2e/server.ts, Chromium only, as the other e2e specs.
// The steps share one page and run in order. A failed step skips the later ones (serial mode). Each
// step saves a full-page screenshot to test-results/demo/<NN>-<step-name>.png, also when it fails.
//
// Texts and roles come from .kiro/specs/guided-check-ui (requirements.md, design.md) and from the
// components that exist. Where the spec names no exact text or role, the step says so in a comment
// and uses a role or a class name instead. Limits: Chromium only; default viewport; the hero figures
// ($6,701.93, $10,052.89, $3,350.96) are the owner's, as Requirement 11 criterion 12 and Requirement
// 13 criterion 17 state; no check of colour; the clipboard is the real Chromium clipboard of a
// context that was granted clipboard permissions.

const SHOT_DIR = 'test-results/demo';
const LONG_MS = 90_000;

let context: BrowserContext;
let page: Page;

// State handed from one step to the next.
let brokenSentence = '';
let overviewRulesText = '';

async function shot(target: Page, name: string): Promise<void> {
  await target.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: true });
}

// Runs a step. Each step calls `snap` after its actions and before its checks, so the picture shows the
// state the checks look at and no check wait changes it. The screenshot is also taken in `finally`
// when `snap` was not reached, so a step whose action throws still leaves a picture.
async function runStep(name: string, body: (snap: () => Promise<void>) => Promise<void>): Promise<void> {
  let taken = false;
  const snap = async (): Promise<void> => {
    await shot(page, name);
    taken = true;
  };
  try {
    await body(snap);
  } finally {
    if (!taken) await shot(page, name);
  }
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('no bounding box');
  return box;
}

function overviewHeading(target: Page): Locator {
  return target.getByRole('heading', { level: 1, name: 'Overview', exact: true });
}

// A label and value pair, in any markup. The label is an element whose whole text is the label, and
// the value is an element whose whole text is the value (anchored, so $6,701.93 never matches
// -$6,701.93). They are associated when the value sits inside the widest ancestor of the label that
// holds no other label of the step's figures (`figureLabels`), so a pair cannot reach into another
// figure's row. Any one label element and value element that satisfy this make the pair hold; the
// inputs also appear in the Compare_Row.
async function expectPair(label: string, value: string, figureLabels: readonly string[]): Promise<void> {
  const visible = (text: string): Locator => page.getByText(text, { exact: true });
  await expect(visible(label).first(), `label ${label}`).toBeVisible();
  await expect(visible(value).first(), `value ${value}`).toBeVisible();
  await expect
    .poll(
      async () =>
        page.evaluate(
          ({ label: l, value: v, all }) => {
            const whole = (el: Element, text: string): boolean => (el.textContent ?? '').trim() === text;
            const withText = (text: string): Element[] =>
              Array.from(document.body.querySelectorAll('*')).filter((el) => whole(el, text));
            const otherLabels = all.filter((x) => x !== l);
            const holdsOther = (el: Element): boolean =>
              otherLabels.some((x) => withText(x).some((c) => el.contains(c)));
            const values = withText(v);
            return withText(l).some((labelEl) => {
              let scope: Element = labelEl;
              while (scope.parentElement !== null && scope.parentElement !== document.body && !holdsOther(scope.parentElement)) {
                scope = scope.parentElement;
              }
              return values.some((valueEl) => valueEl !== labelEl && scope.contains(valueEl));
            });
          },
          { label, value, all: [...figureLabels] },
        ),
      { message: `${label} = ${value}` },
    )
    .toBe(true);
}

const HERO_LABELS = [
  'pay before the refund',
  'pay after the refund and rebooking',
  'Off by',
  'Tracker!B19',
  'Tracker!B20',
  'Tracker!B21',
] as const;

test.describe.configure({ mode: 'serial', timeout: 120_000 });

test.describe('demo path', () => {
  test.beforeAll(async ({ browser }: { browser: Browser }) => {
    context = await browser.newContext({
      baseURL: APP_ORIGIN,
      viewport: { width: 1280, height: 800 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    page = await context.newPage();
  });

  test.afterAll(async () => {
    await context.close();
  });

  test('01 landing', async () => {
    await runStep('01-landing', async (snap) => {
      await page.goto('/');
      await snap();
      // Requirement 1 criterion 1 and Requirement 2: the Top_Band, the Step_Track and the Run_Sample_Button.
      const band = page.locator('header.top-band');
      await expect(band.getByText('Coldspot', { exact: true })).toBeVisible();
      const track = page.getByRole('navigation', { name: 'Steps' });
      const labels = (await track.locator('.step-label').allTextContents()).map((text) => text.trim());
      expect(labels).toEqual(['1 Open a sheet', '2 Say what should hold', '3 See what breaks']);
      await expect(page.getByRole('button', { name: 'Run the sample', exact: true })).toBeVisible();
    });
  });

  test('02 guided-run-starts', async () => {
    await runStep('02-guided-run-starts', async (snap) => {
      // The Checking_Screen can be short. A watcher in the page records whether the Loading text
      // or the Checking_Screen heading was ever in the document after the press.
      await page.evaluate(() => {
        const w = window as unknown as { __coldspotSeen: string[] };
        w.__coldspotSeen = [];
        const look = (): void => {
          const text = document.body.innerText;
          if (text.includes('Checking your rules') && !w.__coldspotSeen.includes('checking')) w.__coldspotSeen.push('checking');
          if (text.includes('Opening the sample') && !w.__coldspotSeen.includes('loading')) w.__coldspotSeen.push('loading');
        };
        new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
        look();
      });
      await page.getByRole('button', { name: 'Run the sample', exact: true }).click();
      // The picture is taken right after the press, before the polls below wait for any state.
      await snap();
      await expect
        .poll(async () => page.evaluate(() => (window as unknown as { __coldspotSeen: string[] }).__coldspotSeen.length), {
          timeout: LONG_MS,
        })
        .toBeGreaterThan(0);
      await expect(overviewHeading(page)).toBeVisible({ timeout: LONG_MS });
    });
  });

  test('03 overview', async () => {
    await runStep('03-overview', async (snap) => {
      // The step has no action of its own: the wait for the Overview is its action.
      await snap();
      await expect(overviewHeading(page)).toBeVisible();
      // Workbook_Map: at least one sheet map (class names `map-sheet` and `map-svg`; the spec gives no role).
      await expect(page.locator('section.map-sheet').first()).toBeVisible();
      expect(await page.locator('.map-svg').count()).toBeGreaterThanOrEqual(1);
      // Map_Key: a list named "Map key" with its five tile classes (Requirement 10 criterion 8).
      const key = page.getByRole('list', { name: 'Map key' });
      await expect(key).toBeVisible();
      await expect(key.getByRole('listitem')).toHaveCount(5);
      // Testable_Count: "{t} of {n} formula cells can be tested" (class name `overview-count-total`).
      await expect(page.locator('.overview-count-total')).toHaveText(/^[\d,]+ of [\d,]+ formula cells? can be tested$/);
      // Rules with Verdict_Chips (class `verdict-chip`), and at least one Broken rule.
      const rules = page.locator('ul.overview-rules > li');
      expect(await rules.count()).toBeGreaterThanOrEqual(1);
      expect(await page.locator('ul.overview-rules .verdict-chip').count()).toBe(await rules.count());
      const broken = page.locator('li.overview-rule-broken');
      expect(await broken.count()).toBeGreaterThanOrEqual(1);
      await expect(broken.first().locator('.verdict-text')).toHaveText('Broken');
      brokenSentence = (await broken.first().locator('.overview-rule-sentence').innerText()).trim();
      expect(brokenSentence.length).toBeGreaterThan(0);
      overviewRulesText = await page.locator('ul.overview-rules').innerText();
    });
  });

  test('04 map-ghost', async () => {
    await runStep('04-map-ghost', async (snap) => {
      // No action: the Overview of step 3 is the state under test.
      await snap();
      // Same measurements as e2e/ghost-geometry.spec.ts: 20 by 18 CSS px (0.5 px), inside the map.
      const tolerance = 0.5;
      const brokenTile = page.locator('.map-broken-tile').first();
      await expect(brokenTile).toBeVisible();
      const marker = brokenTile.locator('svg.ghost-tile');
      const map = page.locator('.map-svg').filter({ has: brokenTile }).first();
      const markerBox = await boxOf(marker);
      const mapBox = await boxOf(map);
      expect(Math.abs(markerBox.width - 20)).toBeLessThanOrEqual(tolerance);
      expect(Math.abs(markerBox.height - 18)).toBeLessThanOrEqual(tolerance);
      expect(markerBox.x).toBeGreaterThanOrEqual(mapBox.x - tolerance);
      expect(markerBox.y).toBeGreaterThanOrEqual(mapBox.y - tolerance);
      expect(markerBox.x + markerBox.width).toBeLessThanOrEqual(mapBox.x + mapBox.width + tolerance);
      expect(markerBox.y + markerBox.height).toBeLessThanOrEqual(mapBox.y + mapBox.height + tolerance);
    });
  });

  test('05 findings', async () => {
    await runStep('05-findings', async (snap) => {
      // View_Switch: two buttons, "Overview" and "Findings" (the current one adds the text "(current)").
      await page.locator('.view-switch').getByRole('button', { name: 'Findings', exact: true }).click();
      await snap();
      await expect(page.getByRole('heading', { level: 1, name: 'Findings', exact: true })).toBeVisible();
      // Result_Groups with name and count (Requirement 12 criterion 2). The spec gives no heading role
      // for a group, so any heading that starts with "Broken" counts.
      await expect(page.getByRole('heading', { name: /^Broken/ }).first()).toBeVisible();
      // The broken rule is listed with its Rule_Sentence and the link "See the details" (criterion 3).
      await expect(page.getByText(brokenSentence, { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'See the details' }).or(page.getByRole('link', { name: 'See the details' })).first()).toBeVisible();
    });
  });

  test('06 finding-detail', async () => {
    await runStep('06-finding-detail', async (snap) => {
      await page.getByRole('button', { name: 'See the details' }).or(page.getByRole('link', { name: 'See the details' })).first().click();
      await snap();
      // Requirement 13 criterion 1: the Rule_Sentence is the heading, then "Broken at {Cell_Label}".
      await expect(page.getByRole('heading', { name: brokenSentence, exact: true })).toBeVisible();
      await expect(page.getByText(/^Broken at /)).toBeVisible();
      // Hero figures (Requirement 11 criterion 12, Requirement 13 criterion 17): the owner's numbers.
      // Each figure is an exact label and value pair in any markup (see expectPair): exact whole-text
      // matching, and the value must sit in the label's own scope, not another figure's.
      await expectPair('pay before the refund', '$6,701.93', HERO_LABELS);
      await expectPair('pay after the refund and rebooking', '$10,052.89', HERO_LABELS);
      await expectPair('Off by', '$3,350.96', HERO_LABELS);
      // The Breaking_Input as cell and Money_Number pairs (Requirement 11 criterion 12).
      await expectPair('Tracker!B19', '$10,000,000.00', HERO_LABELS);
      await expectPair('Tracker!B20', '-$5,000,000.00', HERO_LABELS);
      await expectPair('Tracker!B21', '$5,000,000.00', HERO_LABELS);
      await expect(page.getByRole('button', { name: 'Copy the breaking input', exact: true })).toBeVisible();
    });
  });

  test('07 copy', async () => {
    await runStep('07-copy', async (snap) => {
      await page.getByRole('button', { name: 'Copy the breaking input', exact: true }).click();
      await snap();
      // The Toast (Requirement 13 criterion 9); the Toast has role "status".
      await expect(page.getByRole('status').filter({ hasText: 'Copied the breaking input' })).toBeVisible();
      // Copy_Text: one line "{Cell_Label} = {value}" per cell in the Rule_Cell_Order, numbers as plain
      // shortest decimal text (Requirement 13 criterion 7). The hero Breaking_Input is one block of
      // three lines, with no trailing newline. The raw clipboard string is compared as it is.
      const text = await page.evaluate(() => navigator.clipboard.readText());
      expect(text).toBe('Tracker!B19 = 10000000\nTracker!B20 = -5000000\nTracker!B21 = 5000000');
    });
  });

  test('08 back-to-overview', async () => {
    await runStep('08-back-to-overview', async (snap) => {
      await page.getByRole('button', { name: 'Back to findings', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Findings', exact: true })).toBeVisible();
      await page.locator('.view-switch').getByRole('button', { name: 'Overview' }).click();
      await snap();
      await expect(overviewHeading(page)).toBeVisible();
      // No Rule or Rule_Result changed: the rule list reads exactly as it did on the first Overview.
      expect(await page.locator('ul.overview-rules').innerText()).toBe(overviewRulesText);
    });
  });

  test('09 step-two', async () => {
    await runStep('09-step-two', async (snap) => {
      // The Step_Track button name holds the label and a mark ("current" or "done"), so match the start.
      await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: /^2 Say what should hold/ }).click();
      await snap();
      await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible();
      // Above 640 px the "Kind of rule" picker is hidden and the first three Rule_Template cards all
      // show (design, "Phone layouts"; the Say_Screen test plan). A card is a group named by its
      // template label (RuleTemplate.tsx, templates.ts). The picker must not be required here.
      for (const label of ['Unchanged when a refund is offset', 'Never goes down', 'Stays between two numbers']) {
        await expect(page.getByRole('group', { name: label, exact: true })).toBeVisible();
      }
    });
  });

  test('10 all-clear', async () => {
    await runStep('10-all-clear', async (snap) => {
      await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: /^1 Open a sheet/ }).click();
      await page.getByRole('button', { name: 'Other sample sheets', exact: true }).click();
      await page.getByRole('button', { name: 'Planted pair: clean copy', exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: LONG_MS });
      await page.getByRole('button', { name: 'Check rules', exact: true }).click();
      await snap();
      // Requirement 14: the All_Clear_State, with the words "not a proof" and never "passed" or "proved".
      await expect(page.getByRole('heading', { level: 1, name: 'All clear', exact: true })).toBeVisible({ timeout: LONG_MS });
      await expect(page.getByText('No rule broke in the scenarios Coldspot tried.')).toBeVisible();
      await expect(page.getByText(/This is a test of those scenarios, not a proof\.$/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add a rule', exact: true })).toBeVisible();
    });
  });
});
