import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// PR #94 fix round 1, item 1 (task 13.11; Requirement 16.5). A scan of the text of `screens.css`.
// Limit: it does not measure a painted colour. The contrast of the two pairs used is checked by the
// token contrast test (task 3.3), which lists every tile token and `--color-text` against `--color-surface`.

const HERE = fileURLToPath(new URL('./', import.meta.url));
const SCREENS = readFileSync(`${HERE}screens.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function declarations(selector: string): Map<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = new Map<string, string>();
  for (const block of SCREENS.matchAll(new RegExp(`(?:^|[}\\s,])${escaped}\\s*\\{([^}]*)\\}`, 'g'))) {
    for (const d of (block[1] ?? '').split(';')) {
      const at = d.indexOf(':');
      if (at > 0) out.set(d.slice(0, at).trim(), d.slice(at + 1).trim());
    }
  }
  return out;
}

describe('the ghost on a broken tile is readable (Requirement 16.5)', () => {
  it('.ghost-tile has a backing and a body colour, and neither is the tile fill', () => {
    const rule = declarations('.ghost-tile');
    const backing = rule.get('background');
    const body = rule.get('color');
    expect(backing).toBeDefined();
    expect(body).toBeDefined();
    expect(backing).not.toBe('var(--tile-broken)');
    expect(body).not.toBe('var(--tile-broken)');
    expect(backing).not.toBe(body);
    expect(backing).toMatch(/^var\(--/);
    expect(body).toMatch(/^var\(--/);
  });
});
