/**
 * Convention check (spec 3, property tests run at least 100 times; PR #87 fix round 3, finding 3):
 * every `numRuns` that mapTiles.property.test.ts passes to fast-check is at least 100.
 * Method: reads the source text of the property file and checks each `numRuns: N` literal.
 * Limit: a text check of the literals. It cannot see a run count set by a variable or by a
 * fast-check environment setting, and it does not run the properties.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('mapTiles.property.test.ts run counts', () => {
  it('passes numRuns of at least 100 to every property', () => {
    const source = readFileSync(new URL('./mapTiles.property.test.ts', import.meta.url), 'utf8');
    const counts = [...source.matchAll(/numRuns:\s*(\d+)/g)].map((m) => Number(m[1]));
    const properties = [...source.matchAll(/fc\.assert\(/g)].length;
    expect(counts.length).toBe(properties);
    expect(counts.length).toBeGreaterThan(0);
    for (const n of counts) expect(n).toBeGreaterThanOrEqual(100);
  });
});
