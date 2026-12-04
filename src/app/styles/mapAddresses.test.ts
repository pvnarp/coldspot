import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Requirement 30, criteria 2 and 6: a CSS text scan. It shows the rules exist, not how they paint.
const css = readFileSync('src/app/styles/coldScreens.css', 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  expect(at).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};

describe('map address styles', () => {
  it('lays the headers on the 14px tile step', () => {
    expect(rule('.map-cols > span')).toContain('width: 14px');
    expect(rule('.map-rows > span')).toContain('height: 14px');
    expect(rule('.map-cols,\n.map-rows')).toContain('var(--f-mono)');
  });

  it('shrinks the frame to its grid and keeps it from overflowing the page', () => {
    expect(rule('.map-addr')).toContain('width: max-content');
    expect(css).toMatch(/\.map-frame \{\s*width: fit-content;\s*max-width: 100%;/);
  });
});
