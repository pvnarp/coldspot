import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Requirement 30, criteria 2 and 6, as drawn by Requirement 32 (items 3 and 5): a CSS text scan. It
// shows the rules exist, not how they paint. The browser sizes are measured in e2e-guided/overviewCard.spec.ts.
const css = readFileSync('src/app/styles/coldScreens.css', 'utf8');
const rule = (selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  expect(at).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
};

describe('map address styles', () => {
  it('lays the headers and the cells on 20px columns, 18px cells and a 3px gap (Requirement 32, item 3)', () => {
    expect(rule('.map .h')).toContain('width: 20px');
    expect(rule('.map i')).toContain('width: 20px');
    expect(rule('.map i')).toContain('height: 18px');
    expect(rule('.map')).toContain('gap: 3px');
    expect(rule('.map .mr')).toContain('gap: 3px');
    expect(rule('.map')).toContain('var(--f-mono)');
  });

  it('scrolls the wrap sideways only, with no fixed height, and the grid keeps its width (item 3)', () => {
    const wrap = rule('.map-wrap');
    expect(wrap).toContain('overflow-x: auto');
    expect(wrap).not.toMatch(/(^|[;\s])(max-)?height:/);
    expect(rule('.map')).toContain('width: max-content');
  });
});
