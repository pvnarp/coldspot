import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { LONG_MS, walkScreens } from './helpers';

// Screenshot script for the side-by-side check (cold-read-design, task 16.2; design.md, "Verification",
// layer 3). It writes images and makes no claim about how they look: the only assertions are that each
// state was reached and each image was written. It is not part of the gate.
//
// Method: the production build served by e2e/server.ts (the page runs under the production policy).
// For each width (1280 and 390) it walks the Screens with helpers.walkScreens and writes
// `<screen>-<width>-app.png` to local/design-shots/, then opens docs/design/cold-read-mock.html by
// file URL and writes `<mock id>-<width>-mock.png` for each Mock_Screen. At 390 the script sets the
// Mock frame's width with addStyleTag, which is allowed in the check tool and not in the app.
//
// Limits: Chromium only; the files are for a person to open, not compared by a tool; the app's text
// differs from the Mock's; the Mock's container queries react to the frame width, so the Mock at 390
// is the narrow layout by the frame, not by the viewport.

const HERE = fileURLToPath(new URL('.', import.meta.url));
const OUT = join(HERE, '..', 'local', 'design-shots');
const MOCK = pathToFileURL(join(HERE, '..', 'docs', 'design', 'cold-read-mock.html')).href;
const WIDTHS = [1440, 1280, 390] as const;
const MOCK_IDS = ['scr-start', 'scr-rule', 'scr-checking', 'scr-overview', 'scr-results', 'scr-detail', 'scr-all-clear'] as const;

test.describe.configure({ mode: 'serial' });

for (const width of WIDTHS) {
  test(`app screens at ${width}px`, async ({ page }) => {
    test.setTimeout(LONG_MS * 3);
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width, height: 900 });
    const seen: string[] = [];
    await walkScreens(page, async (name) => {
      await page.screenshot({ path: join(OUT, `${name}-${width}-app.png`), fullPage: true });
      seen.push(name);
      // Strict review round 1 (group 17): two facts of the new parts, read in the production build.
      if (name === 'say') {
        const circle = await page.locator('.step-current .step-button').evaluate((el) => getComputedStyle(el, '::before').content);
        expect(circle).toContain('2');
      }
      if (name === 'results') {
        await expect(page.locator('td.ghost')).toHaveCount(1);
        await expect(page.locator('.finding-figure')).not.toHaveCount(0);
      }
    });
    expect(seen).toEqual(['landing', 'file-problem', 'loading', 'say', 'fix', 'checking', 'overview', 'results', 'detail', 'all-clear']);
  });

  test(`mock screens at ${width}px`, async ({ page }) => {
    test.skip(width === 1440, 'the Mock frame is 1280 wide; the 1440 review widens it by hand');
    mkdirSync(OUT, { recursive: true });
    await page.setViewportSize({ width: Math.max(width, 1320), height: 900 });
    await page.goto(MOCK);
    if (width < 1280) await page.addStyleTag({ content: `.frame { width: ${width}px !important; }` });
    for (const id of MOCK_IDS) {
      const frame = page.locator(`#${id}`);
      await expect(frame).toHaveCount(1);
      await frame.screenshot({ path: join(OUT, `${id}-${width}-mock.png`) });
    }
  });
}
