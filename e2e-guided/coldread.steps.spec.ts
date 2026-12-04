import { expect, test } from '@playwright/test';
import { runTheSample } from './helpers';

// Each step number is drawn once (cold-read-design, task 3.5 (c)).
//
// Method: the production build in Chromium, the hero sample run to the Overview so all three tiles are
// available. For each tile it reads the computed `::before` content and `::after` content of the
// tile's button, and the bounding box of its `.step-text`. A digit is visible once when the `::before`
// content is that digit (or a check mark for a done tile), the `::after` content holds the name and no
// digit, and `.step-text` is clipped to a 1 by 1 px box.
// Limits: Chromium only; it reads computed styles and boxes, not pixels.

test('each step tile shows its number once and clips the DOM label', async ({ page }) => {
  await runTheSample(page);
  const tiles = page.locator('.step-list .step-button, .step-list .step-plain');
  await expect(tiles).toHaveCount(3);
  const read = await tiles.evaluateAll((els) =>
    els.map((el) => {
      const text = el.querySelector('.step-text') as HTMLElement;
      const box = text.getBoundingClientRect();
      return {
        before: getComputedStyle(el, '::before').content,
        after: getComputedStyle(el, '::after').content,
        no: el.getAttribute('data-no'),
        width: box.width,
        height: box.height,
      };
    }),
  );
  read.forEach((tile, i) => {
    const digit = String(i + 1);
    const before = tile.before.replace(/^"|"$/g, '').replace(/ \/ ""$/, '').replace(/"$/, '');
    // Tiles 1 and 2 are done at the Overview and show a check mark; tile 3 shows its digit.
    if (i < 2) expect(before, `tile ${digit}`).toContain('\u2713');
    else expect(before, `tile ${digit}`).toContain(digit);
    expect(tile.after, `tile ${digit} name`).not.toMatch(/\d/);
    expect(tile.width, `tile ${digit} clip width`).toBeLessThanOrEqual(1);
    expect(tile.height, `tile ${digit} clip height`).toBeLessThanOrEqual(1);
  });
});
