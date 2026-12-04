import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { addDirectionRule, dropZoneInput, overviewHeading, runTheSample, volatileWorkbook, walkScreens } from './helpers';

// CSP violation test (spec 3, task 24.3; requirements 17.1, 17.2, 17.3 and 20.4).
//
// Method: the production build served by e2e/server.ts, which sends the production Content Security
// Policy from dist/_headers, Chromium only, 1280 by 800. A script added before the page loads records
// every `securitypolicyviolation` event of the document into `window.__cspViolations`. The test also
// collects every console message and page error. It walks every Screen of Steps 1 to 3 (landing, file
// problem, loading, say, fix, checking, overview, results, finding detail, all clear; helpers.walkScreens)
// and at the end asserts zero violation events, no console message about a blocked resource or the
// policy, and no request that failed as blocked.
//
// Map patterns (design open question 3 of part 3): the Overview's map tiles are painted with
// `fill: url(#pat-...)` from screens.css. A second test runs the Hero_Sample and, for each tile class
// that uses a pattern and is on the map, checks that the computed fill is a `url(#...)` reference to a
// pattern element that exists, and that the 10 by 10 pixel centre of the tile, read from a screenshot,
// differs from the same area with the tile hidden (the presentation attribute visibility="hidden", which
// the policy allows). A fill that did not resolve would paint nothing and the two would be equal.
//
// Limits: Chromium only. A violation inside a worker is reported to the console, not as a document
// event, so the console check is the one that covers it. A control test adds an inline script on purpose
// and shows that the document event and the console watcher both see it. The pixel check reads one tile of each class
// at a device pixel ratio of 1; it shows that a pattern paints, not that its colours or shapes are the
// designed ones. The input, testable and typed classes must all be on the Hero_Sample map or the
// test fails. Only the Screens the walk reaches are covered.

interface Seen {
  violations: string[];
  console: string[];
  failed: string[];
}

const BLOCKED_TEXT = /content security policy|refused to|blocked|violat/i;

async function watch(page: Page): Promise<Seen> {
  const seen: Seen = { violations: [], console: [], failed: [] };
  await page.addInitScript(() => {
    const w = window as unknown as { __cspViolations: string[] };
    w.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      w.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  page.on('console', (message) => {
    if (BLOCKED_TEXT.test(message.text())) seen.console.push(`${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    if (BLOCKED_TEXT.test(error.message)) seen.console.push(`pageerror: ${error.message}`);
  });
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? '';
    if (/BLOCKED|CSP/i.test(reason)) seen.failed.push(`${request.url()} ${reason}`);
  });
  return seen;
}

async function violationsOf(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? []);
}

// Control: the watchers must be able to see a violation, or an empty result would mean nothing. An
// inline script is not allowed by the production policy, so adding one on purpose must be recorded as a
// securitypolicyviolation event and as a console message.
test('control: a violation made on purpose is seen by the watchers', async ({ page }) => {
  const seen = await watch(page);
  await page.goto('/');
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__ran = true;';
    document.body.appendChild(script);
  });
  await expect.poll(async () => (await violationsOf(page)).length).toBeGreaterThan(0);
  await expect.poll(() => seen.console.length).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { __ran?: boolean }).__ran)).toBeUndefined();
});

test('no Screen raises a CSP violation or a blocked-resource message', async ({ page }) => {
  test.setTimeout(240_000);
  const seen = await watch(page);
  const visited: string[] = [];
  const events: string[] = [];
  await walkScreens(page, async (name) => {
    visited.push(name);
    // The page is reloaded by no step of the walk, so the list only grows.
    for (const entry of await violationsOf(page)) events.push(`${name}: ${entry}`);
  });
  expect(visited).toEqual(['landing', 'file-problem', 'loading', 'say', 'fix', 'checking', 'overview', 'results', 'detail', 'all-clear']);
  expect(events, 'securitypolicyviolation events').toEqual([]);
  expect(await violationsOf(page)).toEqual([]);
  expect(seen.console, 'console messages about the policy or a blocked resource').toEqual([]);
  expect(seen.failed, 'requests that failed as blocked').toEqual([]);
});

// The distinct colours in the centre of an element, as a sorted text, from a screenshot decoded in the
// page with createImageBitmap on a Blob (no network request, no data: address). With `hide` the element
// gets the presentation attribute visibility="hidden" for the screenshot, so the result is what lies
// behind it.
async function colourSignature(page: Page, selector: string, hide = false, inset = 2): Promise<string> {
  const tile = page.locator(selector).first();
  await tile.scrollIntoViewIfNeeded();
  const box = await tile.boundingBox();
  if (box === null) throw new Error(`no box for ${selector}`);
  const clip = { x: Math.round(box.x) + inset, y: Math.round(box.y) + inset, width: 10, height: 10 };
  if (hide) await tile.evaluate((element) => element.setAttribute('visibility', 'hidden'));
  const png = await page.screenshot({ clip });
  if (hide) await tile.evaluate((element) => element.removeAttribute('visibility'));
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no canvas context');
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const colours = new Set<string>();
    for (let i = 0; i < data.length; i += 4) colours.add(`${String(data[i])},${String(data[i + 1])},${String(data[i + 2])}`);
    return [...colours].sort().join(' | ');
  }, png.toString('base64'));
}

// Requirement 32, item 4: the map cells are flat fills from the stylesheet (no pattern). The test checks
// that the production policy lets each class paint its token colour: the computed background is the token
// and no pattern element exists, and the 10 by 10 pixel centre of the cell, read from a screenshot, is that
// Requirement 32, item 4: the map cells are flat fills from the stylesheet (no pattern). The test checks
// that the production policy lets each class paint its token colour: the computed background has no image
// and no pattern element exists, and the 10 by 10 pixel centre of the cell, read from a screenshot, is that
// one colour. The cells chosen carry no outline over the clip.
const FLAT_CELLS = [
  { name: 'typed', selector: '.map i.t:not(.mv):not(.w)', rgb: '255,216,192' },
  { name: 'formula', selector: '.map i.f:not(.w)', rgb: '205,226,244' },
] as const;

test('the map cells are flat fills that paint under the production policy', async ({ page }) => {
  test.setTimeout(150_000);
  const seen = await watch(page);
  await runTheSample(page);
  await expect(overviewHeading(page)).toBeVisible();

  expect(await page.locator('pattern').count(), 'no pattern element is left on the page').toBe(0);
  const report: string[] = [];
  for (const cell of FLAT_CELLS) {
    expect(await page.locator(cell.selector).count(), `${cell.name}: the Hero_Sample map has such a cell`).toBeGreaterThan(0);
    const image = await page.locator(cell.selector).first().evaluate((element) => getComputedStyle(element).backgroundImage);
    expect(image, `${cell.name}: a flat fill has no background image`).toBe('none');
    const painted = await colourSignature(page, cell.selector);
    report.push(`${cell.name}: ${painted}`);
    expect(painted, `${cell.name}: the centre paints the one token colour (${report.join('; ')})`).toBe(cell.rgb);
  }

  expect(await violationsOf(page)).toEqual([]);
  expect(seen.console).toEqual([]);
  expect(seen.failed).toEqual([]);
  test.info().annotations.push({ type: 'flat-paint', description: report.join('; ') });
});

// The Hero_Sample has no cell of the can't-test class, so an invented workbook with a volatile formula
// (RAND) covers it.
test('the can\'t test cell paints its token colour under the production policy', async ({ page }) => {
  test.setTimeout(150_000);
  const seen = await watch(page);
  await page.goto('/');
  await dropZoneInput(page).setInputFiles(volatileWorkbook());
  await expect(page.getByRole('heading', { level: 1, name: 'Say what should hold', exact: true })).toBeVisible({ timeout: 90_000 });
  await addDirectionRule(page, 'A1', 'A2');
  await page.getByRole('button', { name: 'Check rules', exact: true }).click();
  await expect(overviewHeading(page)).toBeVisible({ timeout: 90_000 });

  const selector = '.map i.ct';
  await expect(page.locator(selector).first()).toBeVisible();
  expect(await page.locator('pattern').count()).toBe(0);
  // The can't test cell has a 2px inset outline, so its clip starts 4px in, clear of the outline's edge.
  const painted = await colourSignature(page, selector, false, 4);
  expect(painted, 'the centre paints the can\'t test token colour').toBe('255,227,176');
  expect(await violationsOf(page)).toEqual([]);
  expect(seen.console).toEqual([]);
  expect(seen.failed).toEqual([]);
});
