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
  // Written alone, as the end of a range after a cell (`A1:Name`), as its start (`Name:A1`), or
  // as two named endpoints (`First:Limits!Last`), which is two uses.
  layout: 'plain' | 'rangeEnd' | 'rangeStart' | 'namedRange';
  second: ReferenceUse; // the second endpoint of a `namedRange`; unused for the other layouts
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
  cells: string[]; // standalone cell and range references, which are never names
  decoys: string[]; // text that holds a name of the pool where no name is used (see DECOY_FORMS)
  noise: boolean;
  junk: string; // deliberately unparsable text kept at the very end of the definition
}

// Standalone references: cells, absolute cells, columns, rows, and a sheet qualified cell.
const CELL_POOL: readonly string[] = ['A1', '$B$2', 'c3', 'A1:B2', 'A:C', '$A:$XFD', '$1:$2', 'S1!D4', "'My Sheet'!E5"];
// Text that spells a name of the pool where the name is not used: inside brackets, as a quoted
// sheet name, after a link prefix, or as part of a sheet part (a 3D pair, or a dotted digit-leading
// sheet name that the tokenizer splits). A walk that reads any of them as a use shows up as an
// extra or missing entry against the reference, which lists none of them.
const DECOY_FORMS: ReadonlyArray<(name: string) => string> = [
  (n) => `Tbl[${n}]`,
  (n) => `Tbl[[#This Row],[${n}]]`,
  (n) => `[${n}]`,
  (n) => `'${n}'!A1`,
  (n) => `'${n}'!B2:C3`,
  (n) => `[1]!${n}`,
  (n) => `'[2]Plan'!${n}`,
  (n) => `[1]2025.01.Plan!${n}`,
  (n) => `[1]Jan:Dec!${n}`,
  (n) => `${n}:2025Q4!B4`,
  (n) => `Jan:${n}!A1`,
  (n) => `'${n}':Dec!A:C`,
  (n) => `2025.01.${n}!B4`,
  (n) => `${n}:Dec!1:2`,
];
const arbDecoy: fc.Arbitrary<string> = fc
  .record({ name: fc.constantFrom(...NAME_POOL), form: fc.constantFrom(...DECOY_FORMS) })
  .map((r) => r.form(r.name));
// Text the engine cannot parse. It holds no defined name, and it sits last so that an unclosed
// quote or bracket cannot swallow a name or a call written before it.
const JUNK_POOL: readonly string[] = ['', '', ')', '(', 'SUM(', '1+', '+*/', '"unclosed', "'unclosed", '[unclosed', '#BOGUS!', '{1,2'];

function applyCase(text: string, mode: 0 | 1 | 2): string {
  if (mode === 1) return text.toLowerCase();
  if (mode === 2) return text.toUpperCase();
  return text;
}

function quoteSheet(sheet: string): string {
  return /^[A-Za-z0-9_]+$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`;
}

function writtenName(use: ReferenceUse, caseMode: 0 | 1 | 2): string {
  const name = applyCase(use.name, caseMode);
  return use.sheet === undefined ? name : `${quoteSheet(applyCase(use.sheet, caseMode))}!${name}`;
}

function useText(spec: UseSpec): string {
  const written = writtenName(spec.use, spec.caseMode);
  if (spec.layout === 'rangeEnd') return `A1:${written}`;
  if (spec.layout === 'rangeStart') return `${written}:A1`;
  if (spec.layout === 'namedRange') return `${written}:${writtenName(spec.second, spec.caseMode)}`;
  return written;
}

// The uses a written spec stands for: one, or two for two named endpoints.
function usesOf(spec: UseSpec): ReferenceUse[] {
  return spec.layout === 'namedRange' ? [spec.use, spec.second] : [spec.use];
}

function partsOf(def: DefSpec, reverse: boolean): string {
  const parts: string[] = [];
  for (const u of def.uses) parts.push(u.wrap ? `SUM(${useText(u)},1)` : useText(u));
  for (const f of def.funcs) {
    parts.push(`${f.prefixed ? '_xlfn.' : ''}${applyCase(f.name, f.caseMode)}(1)`);
  }
  parts.push(...def.cells, ...def.decoys);
  // Text that mentions names and calls but holds none: a string and a quoted sheet reference.
  if (def.noise) parts.push('"Alpha+NOW()+INDEX(1)+beta"', "'Sheet 1'!A1");
  if (parts.length === 0) parts.push('7');
  const body = (reverse ? [...parts].reverse() : parts).join('+');
  return def.junk === '' ? body : `${body}+${def.junk}`;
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
    refs: s.uses.flatMap(usesOf),
    funcs: s.funcs.map((f) => f.name),
  }));
}

// The exact name is compared, with its spelling as defined. Entries are sorted so the order of
// the two lists does not matter here; the order of `expandNames` has its own check below.
function canonical(list: readonly (NameExpansion | ReturnType<typeof referenceExpansions>[number])[]): string[] {
  return list.map((e) => JSON.stringify(e)).sort();
}

function nameOrderIgnoringCase(list: readonly NameExpansion[]): boolean {
  for (let i = 1; i < list.length; i += 1) {
    if (lower((list[i - 1] as NameExpansion).name) > lower((list[i] as NameExpansion).name)) return false;
  }
  return true;
}

const arbCaseMode: fc.Arbitrary<0 | 1 | 2> = fc.constantFrom(0, 1, 2);
// The second endpoint of two named endpoints is never `Eta`: three letters are a column, and two
// column ends are a column range and not two names.
const arbSecondUse: fc.Arbitrary<ReferenceUse> = fc
  .record({
    name: fc.constantFrom(...NAME_POOL.filter((n) => n !== 'Eta')),
    sheet: fc.option(fc.constantFrom(...SHEETS), { nil: undefined }),
  })
  .map((r) => (r.sheet === undefined ? { name: r.name } : { name: r.name, sheet: r.sheet }));
const arbUseSpec: fc.Arbitrary<UseSpec> = fc
  .record({
    name: fc.constantFrom(...NAME_POOL),
    sheet: fc.option(fc.constantFrom(...SHEETS), { nil: undefined }),
    caseMode: arbCaseMode,
    wrap: fc.boolean(),
    layout: fc.constantFrom<UseSpec['layout']>('plain', 'plain', 'rangeEnd', 'rangeStart', 'namedRange'),
    second: arbSecondUse,
  })
  .map((r) => ({
    use: r.sheet === undefined ? { name: r.name } : { name: r.name, sheet: r.sheet },
    caseMode: r.caseMode,
    wrap: r.wrap,
    layout: r.layout,
    second: r.second,
  }));
const arbFuncSpec: fc.Arbitrary<FuncSpec> = fc.record({
  name: fc.constantFrom(...FUNCTION_POOL),
  caseMode: arbCaseMode,
  prefixed: fc.boolean(),
});

const arbDefRest = fc.record({
  usable: fc.integer({ min: 0, max: 3 }).map((n) => n !== 0),
  uses: fc.array(arbUseSpec, { maxLength: 4 }),
  funcs: fc.array(arbFuncSpec, { maxLength: 3 }),
  cells: fc.array(fc.constantFrom(...CELL_POOL), { maxLength: 3 }),
  decoys: fc.array(arbDecoy, { maxLength: 3 }),
  noise: fc.boolean(),
  junk: fc.constantFrom(...JUNK_POOL),
});

// Each slot is one definition, and often a second one with the same scope and name written in a
// different letter case, placed before or after it. Either one may be refused, so a refused
// definition can come before a loaded one.
const arbDefSpecs: fc.Arbitrary<DefSpec[]> = fc
  .uniqueArray(
    fc.tuple(fc.constantFrom<string | null>(null, ...SHEETS), fc.constantFrom(...NAME_POOL)),
    { minLength: 1, maxLength: 7, selector: ([scope, name]) => `${scope ?? ''}|${lower(name)}|${scope === null}` },
  )
  .chain((slots) =>
    fc.tuple(
      ...slots.map(([scope, name]) =>
        fc
          .record({
            main: arbDefRest,
            dup: fc.option(fc.record({ rest: arbDefRest, caseMode: arbCaseMode, first: fc.boolean() }), {
              nil: undefined,
            }),
          })
          .map(({ main, dup }): DefSpec[] => {
            const original: DefSpec = { name, scope, ...main };
            if (dup === undefined) return [original];
            const copy: DefSpec = {
              name: applyCase(name, dup.caseMode),
              scope: scope === null ? null : applyCase(scope, dup.caseMode),
              ...dup.rest,
            };
            return dup.first ? [copy, original] : [original, copy];
          }),
      ),
    ),
  )
  .map((lists) => lists.flat());

function hasDuplicate(specs: readonly DefSpec[]): boolean {
  const seen = new Set<string>();
  for (const s of specs) {
    const key = `${s.scope === null ? '' : `s:${lower(s.scope)}`}|${lower(s.name)}`;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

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
        fc.array(fc.constantFrom(...CELL_POOL), { maxLength: 3 }),
        fc.array(arbDecoy, { maxLength: 3 }),
        fc.constantFrom(...JUNK_POOL),
        (specs, formulaUses, formulaSheet, formulaCells, formulaDecoys, formulaJunk) => {
          // Standalone references, decoys and unparsable text go in the formula too. The junk is
          // last, so that an unclosed quote cannot swallow a name written before it.
          const write = (uses: readonly UseSpec[]): string => {
            const body = [...uses.map(useText), ...formulaCells, ...formulaDecoys].join('+');
            return formulaJunk === '' ? body : `${body}+${formulaJunk}`;
          };
          const formula = write(formulaUses);
          const expected = canonical(
            referenceExpansions(
              toReferenceDefs(specs),
              formulaUses.flatMap(usesOf),
              formulaSheet,
              isSupported,
            ),
          );
          const forward = expandNames(formula, formulaSheet, toEngineDefs(specs, false), isSupported);
          expect(canonical(forward)).toEqual(expected);
          expect(nameOrderIgnoringCase(forward)).toBe(true);
          const backward = expandNames(
            write([...formulaUses].reverse()),
            formulaSheet,
            toEngineDefs(specs, true),
            isSupported,
          );
          // Which duplicate stands depends on the order of the definition list, so with a
          // duplicate the reversed list is compared with the reference on the reversed list.
          const expectedBackward = hasDuplicate(specs)
            ? canonical(
                referenceExpansions(
                  toReferenceDefs([...specs].reverse()),
                  formulaUses.flatMap(usesOf),
                  formulaSheet,
                  isSupported,
                ),
              )
            : expected;
          expect(canonical(backward)).toEqual(expectedBackward);
        },
      ),
      { numRuns: 500 },
    );

    // A diamond is not circular: Top uses L and R, both use C, C calls NOW. Names vary. A
    // second diamond has a cycle whose member E also uses C, so a cycle member reaches the
    // shared name: the walk is circular and still finds NOW once.
    fc.assert(
      fc.property(
        fc.shuffledSubarray([...NAME_POOL], { minLength: 6, maxLength: 6 }),
        (names) => {
          const [top, l, r, c, d, e] = names as [string, string, string, string, string, string];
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
          const withCycle: NameDefinition[] = [
            { name: top, scope: null, text: `${l}+${r}`, usable: true },
            { name: l, scope: null, text: `${c}+${d}`, usable: true },
            { name: r, scope: null, text: `${c}+2`, usable: true },
            { name: c, scope: null, text: 'NOW()', usable: true },
            { name: d, scope: null, text: `${e}+1`, usable: true },
            { name: e, scope: null, text: `${d}+${c}`, usable: true },
          ];
          const [looped] = expandNames(top, 'S1', withCycle, isSupported);
          expect(looped).toEqual({
            name: top,
            ownUnusable: false,
            unsupported: [],
            volatile: ['NOW'],
            unusable: [],
            circular: true,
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
