import { expect, test } from '@playwright/test';
import { walkScreens } from './helpers';
import { LONG_MS } from './helpers';

// Style attributes in the production build (cold-read-design, tasks 2.1 and 2.3).
//
// Method: the production build served by e2e/server.ts under the production Content Security Policy
// (`style-src 'self'`). walkScreens visits ten Screens (landing, file-problem, loading, say, fix,
// checking, overview, results, detail, all-clear); on each one the test counts `[style]` elements and
// logs the tag and class of any. The owner saw 33 on Step 2; this spec is the check for that figure.
// Limits: Chromium only; the Screens are the ones walkScreens reaches; a style set later by script on
// an element that is not in the page at the moment of the count is not seen.

test('no element of any Screen carries a style attribute', async ({ page }) => {
  test.setTimeout(LONG_MS * 2);
  const counts: Record<string, number> = {};
  await walkScreens(page, async (name) => {
    const found = await page.locator('[style]').evaluateAll((els) =>
      els.map((e) => `${e.tagName.toLowerCase()}.${e.getAttribute('class') ?? ''}`),
    );
    counts[name] = found.length;
    if (found.length > 0) test.info().annotations.push({ type: `style attributes on ${name}`, description: found.join(', ') });
  });
  test.info().annotations.push({ type: 'style attribute counts', description: JSON.stringify(counts) });
  expect(Object.values(counts).every((n) => n === 0), JSON.stringify(counts)).toBe(true);
});
