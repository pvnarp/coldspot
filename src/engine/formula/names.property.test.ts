import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  referenceExpansions,
  type ReferenceDefinition,
  type ReferenceUse,
} from '../../testing/referenceNameWalk';
import { expandNames, type NameDefinition, type NameExpansion } from './names';

// Run through Vitest in the container (headless session), not in the Kiro IDE.

const NAME_POOL: readonly string[] = [
  'Alpha',
  'beta',
  'Gamma',
  'Delta',
  '\u00c9psilon',
  '\u00dcn\u00efcode',
  'Zeta',
  'Eta',
];
const SHEETS: readonly string[] = ['S1', 'My Sheet', "O'Neil"];
const SUPPORTED: ReadonlySet<string> = new Set([
  'SUM',
  'IF',
  'INDEX',
  'OFFSET',
  'NOW',
  'TODAY',
  'RAND',
  'RANDBETWEEN',
]);
const FUNCTION_POOL: readonly string[] = [
  'FOO',
  'BAR',
  'LOOKUP',
  'NOW',
  'TODAY',
  'RAND',
  'RANDBETWEEN',
  'SUM',
  'INDEX',
  'OFFSET',
];

const isSupported = (name: string): boolean => SUPPORTED.has(name);
const lower = (text: string): string => text.toLowerCase();

interface UseSpec {
  use: ReferenceUse;
  caseMode: 0 | 1 | 2; // as written, lower case, upper case
  wrap: boolean;
}
interface FuncSpec {
  name: string;
  caseMode: 0 | 1 | 2;
  prefixed: boolean;
}
interface DefSpec {
  name: string;
  scope: string | null;
  usable: boolean;
  uses: UseSpec[];
  funcs: FuncSpec[];
  noise: boolean;
}

function applyCase(text: string, mode: 0 | 1 | 2): string {
  if (mode === 1) return text.toLowerCase();
  if (mode === 2) return text.toUpperCase();
  return text;
}

function quoteSheet(sheet: string): string {
  return /^[A-Za-z0-9_]+$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
}

function useText(spec: UseSpec): string {
  const name = applyCase(spec.use.name, spec.caseMode);
  if (spec.use.sheet === undefined) return name;
  return `${quoteSheet(applyCase(spec.use.sheet, spec.caseMode))}!${name}`;
}

function partsOf(def: DefSpec, reverse: boolean): string {
  const parts: string[] = [];
  for (const u of def.uses) parts.push(u.wrap ? `SUM(${useText(u)},1)` : useText(u));
  for (const f of def.funcs) {
    parts.push(`${f.prefixed ? '_xlfn.' : ''}${applyCase(f.name, f.caseMode)}(1)`);
  }
  // Text that mentions names and calls but holds none: a string and a quoted sheet reference.
  if (def.noise) parts.push('"Alpha+NOW()+INDEX(1)+beta"', "'Sheet 1'!A1");
  if (parts.length === 0) parts.push('7');
  return (reverse ? [...parts].reverse() : parts).join('+');
}

function toEngineDefs(specs: readonly DefSpec[], reverse: boolean): NameDefinition[] {
  const defs = specs.map((s) => ({
    name: s.name,
    scope: s.scope,
    text: partsOf(s, reverse),
    usable: s.usable,
  }));
  return reverse ? defs.reverse() : defs;
}

function toReferenceDefs(specs: readonly DefSpec[]): ReferenceDefinition[] {
  return specs.map((s) => ({
    name: s.name,
    scope: s.scope,
    usable: s.usable,
    refs: s.uses.map((u) => u.use),
    funcs: s.funcs.map((f) => f.name),
  }));
}

function canonical(list: readonly (NameExpansion | ReturnType<typeof referenceExpansions>[number])[]): string[] {
  return list.map((e) => JSON.stringify({ ...e, name: lower(e.name) })).sort();
}

function nameOrderIgnoringCase(list: readonly NameExpansion[]): boolean {
  for (let i = 1; i < list.length; i += 1) {
    if (lower((list[i - 1] as NameExpansion).name) > lower((list[i] as NameExpansion).name)) return false;
  }
  return true;
}

const arbCaseMode: fc.Arbitrary<0 | 1 | 2> = fc.constantFrom(0, 1, 2);
const arbUseSpec: fc.Arbitrary<UseSpec> = fc
  .record({
    name: fc.constantFrom(...NAME_POOL),
    sheet: fc.option(fc.constantFrom(...SHEETS), { nil: undefined }),
    caseMode: arbCaseMode,
    wrap: fc.boolean(),
  })
  .map((r) => ({
    use: r.sheet === undefined ? { name: r.name } : { name: r.name, sheet: r.sheet },
    caseMode: r.caseMode,
    wrap: r.wrap,
  }));
const arbFuncSpec: fc.Arbitrary<FuncSpec> = fc.record({
  name: fc.constantFrom(...FUNCTION_POOL),
  caseMode: arbCaseMode,
  prefixed: fc.boolean(),
});

const arbDefSpecs: fc.Arbitrary<DefSpec[]> = fc
  .uniqueArray(
    fc.tuple(fc.constantFrom<string | null>(null, ...SHEETS), fc.constantFrom(...NAME_POOL)),
    { minLength: 1, maxLength: 7, selector: ([scope, name]) => `${scope ?? ''}|${lower(name)}|${scope === null}` },
  )
  .chain((slots) =>
    fc.tuple(
      ...slots.map(([scope, name]) =>
        fc.record({
          usable: fc.integer({ min: 0, max: 3 }).map((n) => n !== 0),
          uses: fc.array(arbUseSpec, { maxLength: 4 }),
          funcs: fc.array(arbFuncSpec, { maxLength: 3 }),
          noise: fc.boolean(),
        }).map((rest): DefSpec => ({ name, scope, ...rest })),
      ),
    ),
  );

describe('name walk (property)', () => {
  // Feature: workbook-import-formula-runner, Property 33: Name expansion equals reachability and ends on cycles
  it('Property 33: Name expansion equals reachability and ends on cycles', () => {
    // Random name sets: every field of every expansion equals the reference graph search, the
    // walk ends, the entries are ordered by name without regard to case, and the result does
    // not change when the text and the definition list are written in reverse order.
    fc.assert(
      fc.property(
        arbDefSpecs,
        fc.array(arbUseSpec, { minLength: 1, maxLength: 4 }),
        fc.constantFrom(...SHEETS),
        (specs, formulaUses, formulaSheet) => {
          const formula = formulaUses.map(useText).join('+');
          const expected = canonical(
            referenceExpansions(
              toReferenceDefs(specs),
              formulaUses.map((u) => u.use),
              formulaSheet,
              isSupported,
            ),
          );
          const forward = expandNames(formula, formulaSheet, toEngineDefs(specs, false), isSupported);
          expect(canonical(forward)).toEqual(expected);
          expect(nameOrderIgnoringCase(forward)).toBe(true);
          const backward = expandNames(
            [...formulaUses].reverse().map(useText).join('+'),
            formulaSheet,
            toEngineDefs(specs, true),
            isSupported,
          );
          expect(canonical(backward)).toEqual(expected);
        },
      ),
      { numRuns: 500 },
    );

    // A diamond is not circular: Top uses L and R, both use C, C calls NOW. Names vary.
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...NAME_POOL], { minLength: 4, maxLength: 4 }),
        (names) => {
          const [top, l, r, c] = names as [string, string, string, string];
          const defs: NameDefinition[] = [
            { name: top, scope: null, text: `${l}+${r}`, usable: true },
            { name: l, scope: null, text: `${c}+1`, usable: true },
            { name: r, scope: null, text: `${c}+2`, usable: true },
            { name: c, scope: null, text: 'NOW()', usable: true },
          ];
          const [only] = expandNames(top, 'S1', defs, isSupported);
          expect(only).toEqual({
            name: top,
            ownUnusable: false,
            unsupported: [],
            volatile: ['NOW'],
            unusable: [],
            circular: false,
            indexOrOffset: false,
          });
        },
      ),
      { numRuns: 100 },
    );

    // A name that only leads into a cycle is circular, and keeps the marks found on the way.
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...NAME_POOL], { minLength: 3, maxLength: 3 }),
        fc.constantFrom('RAND', 'TODAY', 'FOO'),
        (names, fn) => {
          const [n, a, b] = names as [string, string, string];
          const defs: NameDefinition[] = [
            { name: n, scope: null, text: `${a}+${fn}()`, usable: true },
            { name: a, scope: null, text: `${b}+1`, usable: true },
            { name: b, scope: null, text: `${a}+1`, usable: true },
          ];
          const [only] = expandNames(n, 'S1', defs, isSupported);
          expect(only?.circular).toBe(true);
          expect(only?.ownUnusable).toBe(false);
          expect(only?.unusable).toEqual([]);
          expect(only?.volatile).toEqual(fn === 'FOO' ? [] : [fn]);
          expect(only?.unsupported).toEqual(fn === 'FOO' ? ['FOO'] : []);
        },
      ),
      { numRuns: 100 },
    );

    // A refused name written in a cycle is never circular: used directly it is only
    // ownUnusable, reached through a definition it is listed in `unusable`.
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...NAME_POOL], { minLength: 2, maxLength: 2 }),
        (names) => {
          const [x, y] = names as [string, string];
          const defs: NameDefinition[] = [
            { name: x, scope: null, text: `${y}+1`, usable: false },
            { name: y, scope: null, text: `${x}+1`, usable: true },
          ];
          const [viaY] = expandNames(y, 'S1', defs, isSupported);
          expect(viaY).toEqual({
            name: y,
            ownUnusable: false,
            unsupported: [],
            volatile: [],
            unusable: [x],
            circular: false,
            indexOrOffset: false,
          });
          const [direct] = expandNames(x, 'S1', defs, isSupported);
          expect(direct).toEqual({
            name: x,
            ownUnusable: true,
            unsupported: [],
            volatile: [],
            unusable: [],
            circular: false,
            indexOrOffset: false,
          });
        },
      ),
      { numRuns: 100 },
    );
  });
});
