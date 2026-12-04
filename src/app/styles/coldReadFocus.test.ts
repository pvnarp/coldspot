// Cold Read task 15.2: the new stylesheets never remove an outline, so the :focus-visible ring of
// screens.css stays on every control. Limit: a text scan; it does not show a ring is painted.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = fileURLToPath(new URL('./', import.meta.url));
const REMOVES = /outline(?:-style)?:\s*(?:none|0)\b/;

describe('focus in the Cold Read stylesheets', () => {
  for (const name of ['coldBase.css', 'coldScreens.css']) {
    it(`${name} removes no outline`, () => {
      expect(readFileSync(`${HERE}${name}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(REMOVES);
    });
  }

  it('screens.css still draws the ring on :focus-visible', () => {
    expect(readFileSync(`${HERE}screens.css`, 'utf8')).toMatch(/:focus-visible\s*\{[^}]*outline:\s*var\(--focus-ring\)/);
  });

  it('a planted outline: none is caught', () => {
    expect('.a { outline: none; }').toMatch(REMOVES);
    expect('.a { outline: 0; }').toMatch(REMOVES);
    expect('.a { outline-color: var(--surface); }').not.toMatch(REMOVES);
  });
});
