import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Task 3.2 (guided-check-ui, Requirement 16, criterion 2). The `TintedCard` of the design sets the
// class `tint-{tint}` for each Tint value, so every Tint value needs a selector of that exact
// spelling in `screens.css`, and a token of the same name with hyphens in `tokens.css`.
//
// The five values are read from the `TintedCard` row of the design, so a change to the design that
// adds, renames or removes a Tint fails here until the CSS follows. Limits: text checks on the
// files, not a CSS parser and not a painted-colour check.

const HERE = fileURLToPath(new URL('./', import.meta.url));
const DESIGN = readFileSync(`${HERE}../../../.kiro/specs/guided-check-ui/design.md`, 'utf8');
const SCREENS = readFileSync(`${HERE}screens.css`, 'utf8');
const TOKENS = readFileSync(`${HERE}tokens.css`, 'utf8');

// The quoted values of the `tint:` union in the `TintedCard` row of the design.
function tintValuesOf(design: string): string[] {
  const row = design.split('\n').find((line) => line.startsWith('| `TintedCard`'));
  if (row === undefined) throw new Error('The design has no TintedCard row.');
  const union = /tint:\s*([^;]+);/.exec(row)?.[1];
  if (union === undefined) throw new Error('The TintedCard row has no tint union.');
  return [...union.matchAll(/'([A-Za-z_]+)'/g)].map((match) => match[1] ?? '');
}

const TINTS = tintValuesOf(DESIGN);
const hyphenated = (tint: string): string => tint.replace(/_/g, '-');

describe('tint selectors', () => {
  it('reads the five Tint values of the design', () => {
    expect(TINTS).toEqual(['neutral', 'broken', 'holds', 'cant_test', 'needs_fix']);
  });

  it.each(TINTS)('tint %s has the selector .tint-{tint} and a background from its token', (tint) => {
    const selector = new RegExp(`\\.tint-${tint}(?![\\w-])\\s*[,{]`);
    expect(SCREENS).toMatch(selector);
    const rule = new RegExp(`\\.tint-${tint}\\s*\\{[^}]*background:\\s*var\\(--tint-${hyphenated(tint)}\\)`);
    expect(SCREENS).toMatch(rule);
    expect(TOKENS).toMatch(new RegExp(`--tint-${hyphenated(tint)}\\s*:`));
  });

  it('defines no tint class other than the five of the design', () => {
    const classes = new Set([...SCREENS.matchAll(/\.(tint-[\w-]+)/g)].map((match) => match[1] ?? ''));
    expect([...classes].sort()).toEqual(TINTS.map((tint) => `tint-${tint}`).sort());
  });

  it('finds the values in a design row and refuses a design with no row', () => {
    const row = "| `TintedCard` | `{ tint: 'a' \\| 'b_c'; heading?: string }` | x |";
    expect(tintValuesOf(`${row}\n`)).toEqual(['a', 'b_c']);
    expect(() => tintValuesOf('no row here')).toThrow('no TintedCard row');
  });
});
