import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findFunctionCalls } from './calls';
import type { NameDefinition } from './names';
import { isOneCellLookup } from './tableShape';
import { tokenizeFormula } from './tokenize';

// Run through Vitest in the container (headless session), not in the Kiro IDE.
//
// The expected answers do not come from `tableShape`. Forms without names carry their answer by
// construction. Forms with names are checked against a reference over an abstract model of the
// definitions (`reference*` below), written as reachability and not as the production walk.

const FORMULA_SHEET = 'Data';
const RUNS = 300;

type CaseMode = 0 | 1 | 2 | 3; // as written, lower, upper, first letter upper

function applyCase(text: string, mode: CaseMode): string {
  if (mode === 1) return text.toLowerCase();
  if (mode === 2) return text.toUpperCase();
  if (mode === 3) return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
  return text;
}

const arbMode: fc.Arbitrary<CaseMode> = fc.constantFrom<CaseMode>(0, 1, 2, 3);

// ---------- cell references ----------

interface CellParts {
  col: string;
  row: string;
  dc: boolean;
  dr: boolean;
}
const arbCell: fc.Arbitrary<CellParts> = fc.record({
  col: fc.constantFrom('A', 'b', 'XFD', 'aa', 'Q'),
  row: fc.constantFrom('1', '12', '1048576'),
  dc: fc.boolean(),
  dr: fc.boolean(),
});
function cellText(c: CellParts): string {
  return `${c.dc ? '$' : ''}${c.col}${c.dr ? '$' : ''}${c.row}`;
}
function flipCase(text: string): string {
  return text === text.toUpperCase() ? text.toLowerCase() : text.toUpperCase();
}
// The same cell written again with other dollars and the other letter case.
function sameCellText(c: CellParts, dc: boolean, dr: boolean): string {
  return `${dc ? '$' : ''}${flipCase(c.col)}${dr ? '$' : ''}${c.row}`;
}
// A different cell (other row, or other column).
function otherCellText(c: CellParts, byRow: boolean): string {
  if (byRow) return `${c.dc ? '$' : ''}${c.col}${c.dr ? '$' : ''}${c.row === '1' ? '2' : '1'}`;
  const col = c.col.toUpperCase() === 'A' ? 'B' : 'A';
  return `${c.dc ? '$' : ''}${col}${c.dr ? '$' : ''}${c.row}`;
}

const QUALIFIERS: readonly string[] = [
  '',
  'Sheet2!',
  "'My Sheet'!",
  'Nowhere!',
  "'INDEX(x)'!",
  "'Offset(1)'!",
  "'O''Neil'!",
  "'Z\u00fcrich'!",
  '2025Q1!', // a digit-leading sheet name, read as a number then a name
  "'2025Q1'!",
  '1Q!',
];
const arbQualifier: fc.Arbitrary<string> = fc.constantFrom(...QUALIFIERS);

// Ways to write the range operator, with or without spaces around it.
const arbRangeOperator: fc.Arbitrary<string> = fc.constantFrom(':', ':', ' : ', ': ', ' :');

// One cell, written as a reference or as a range with equal corners. The second corner may
// carry the same qualifier as the first.
const arbOneCellText: fc.Arbitrary<string> = fc
  .record({
    c: arbCell,
    q: arbQualifier,
    same: fc.boolean(),
    dc: fc.boolean(),
    dr: fc.boolean(),
    op: arbRangeOperator,
    both: fc.boolean(),
  })
  .map((r) =>
    r.same
      ? `${r.q}${cellText(r.c)}${r.op}${r.both ? r.q : ''}${sameCellText(r.c, r.dc, r.dr)}`
      : `${r.q}${cellText(r.c)}`,
  );

// A range whose corners differ.
const arbTwoCornerText: fc.Arbitrary<string> = fc
  .record({ c: arbCell, q: arbQualifier, byRow: fc.boolean(), op: arbRangeOperator, both: fc.boolean() })
  .map((r) => `${r.q}${cellText(r.c)}${r.op}${r.both ? r.q : ''}${otherCellText(r.c, r.byRow)}`);

// References to another file (bracketed link index), sheet ranges, ends with different
// qualifiers, and malformed dollar signs. None of them is a one-cell table.
const EXTERNAL_TEXTS: readonly string[] = [
  '[1]Sheet1!A1',
  "'[1]Sales Plan'!A1",
  "'[12]Sales Plan'!A1:A1",
  '[2]!A1',
  '[1]Sheet1!A1:A1',
  '[1]!Rate',
  "'[1]Sheet'!Idx",
  "'Jan:Dec'!A1",
  'Jan:Dec!A1',
  "'Jan':'Dec'!A1",
  'Data!A1:Other!A1',
  'Data!A1:Data!A2',
  'A1:Data!A1',
  'A$$1',
  '$$A1',
  'A1$',
  'A1:A$$1',
];

// ---------- INDEX and OFFSET calls ----------

const CALL_ARGS: Readonly<Record<string, readonly string[]>> = {
  INDEX: ['A1:B5,1', 'A1:A5,3', 'B2:C4,2,1', '$A$1:$A$9,MATCH(1,B1:B9,0)'],
  OFFSET: ['A1,0,0,3,1', 'A1,2,0', '$A$1,1,1', 'A1,0,0,1,1'],
};
const arbCall: fc.Arbitrary<string> = fc
  .record({
    fn: fc.constantFrom('INDEX', 'OFFSET'),
    mode: arbMode,
    prefix: fc.constantFrom('', '_xlfn.'),
    pick: fc.nat({ max: 3 }),
  })
  .map((r) => {
    const args = CALL_ARGS[r.fn] as readonly string[];
    return `${r.prefix}${applyCase(r.fn, r.mode)}(${args[r.pick % args.length] as string})`;
  });

const arbCallTable: fc.Arbitrary<string> = fc
  .record({ a: arbCall, b: arbCall, shape: fc.nat({ max: 7 }) })
  .map(({ a, b, shape }) => {
    switch (shape) {
      case 0:
        return a;
      case 1:
        return `A1:${a}`;
      case 2:
        return `${a}:A5`;
      case 3:
        return `${a}:${b}`;
      case 4:
        return `IF(cond,${a},A1)`;
      case 5:
        return `${a}+0`;
      case 6:
        return `N(${a})`;
      default:
        return `SUM(IF(cond,N(${a}),0))`;
    }
  });

// ---------- tables without names, with the answer by construction ----------

const UNMARKED_TEXTS: readonly string[] = [
  'A:A',
  '$B:$D',
  '1:1',
  '2:5',
  'Sheet1!$A$1:$B$2',
  'Sheet1!A:C',
  '7',
  '1.5',
  '"text"',
  '"Z\u00fcrich"',
  '"INDEX(A1:B2,1)"',
  '"OFFSET(A1,0,0)"',
  'TRUE',
  '#N/A',
  'SUM(A1:B2)',
  'IF(TRUE,A1,A1)',
  '(A1)',
  '(A1:A1)',
  'A1&B1',
  '{1,2;3,4}',
];

interface TableCase {
  tag: string;
  text: string;
  marked: boolean;
  hasCall: boolean;
}

const arbPlainTable: fc.Arbitrary<TableCase> = fc.oneof(
  arbOneCellText.map((text): TableCase => ({ tag: 'oneCell', text, marked: true, hasCall: false })),
  arbTwoCornerText.map((text): TableCase => ({ tag: 'twoCorners', text, marked: false, hasCall: false })),
  fc
    .constantFrom(...UNMARKED_TEXTS)
    .map((text): TableCase => ({ tag: 'unmarked', text, marked: false, hasCall: false })),
  fc
    .constantFrom(...EXTERNAL_TEXTS)
    .map((text): TableCase => ({ tag: 'external', text, marked: false, hasCall: false })),
  arbCallTable.map((text): TableCase => ({ tag: 'call', text, marked: true, hasCall: true })),
);

// ---------- defined names and the reference ----------

const NAME_POOL: readonly string[] = ['Rate', 'Z\u00e4hl', 'Idx', 'Link'];
const SCOPES: ReadonlyArray<string | null> = [null, null, 'Data', 'DATA', 'Other', "O'Neil", '2025Q1'];

type AbsKind =
  | { t: 'cell'; text: string } // exactly one cell reference
  | { t: 'alias'; ref: string } // exactly one other name
  | { t: 'plain'; text: string } // no name, no call, not one cell
  | { t: 'idx'; text: string } // a call to INDEX or OFFSET, no name
  | { t: 'idxAnd'; ref: string } // a name and a call
  | { t: 'useOnly'; ref: string }; // a name, no call, not an alias

interface AbsDef {
  name: string;
  scope: string | null;
  usable: boolean;
  kind: AbsKind;
}

const arbNameText: fc.Arbitrary<string> = fc
  .record({ name: fc.constantFrom(...NAME_POOL), mode: arbMode })
  .map((r) => applyCase(r.name, r.mode));

const PLAIN_DEF_TEXTS: readonly string[] = [
  'A1:B3',
  '7',
  'A:A',
  'Sheet1!$A$1:$B$2',
  'B2*2',
  '"INDEX(A1)"',
  '[1]Sheet1!A1',
  "'[1]Sales Plan'!A1",
  '[1]!Rate', // a name of another file, not a use of this workbook's Rate
  "'[1]Sheet'!Idx",
  'Jan:Dec!A1',
];

const arbKind: fc.Arbitrary<AbsKind> = fc.oneof(
  arbOneCellText.map((text): AbsKind => ({ t: 'cell', text })),
  arbNameText.map((ref): AbsKind => ({ t: 'alias', ref })),
  fc.constantFrom(...PLAIN_DEF_TEXTS).map((text): AbsKind => ({ t: 'plain', text })),
  arbCall.map((text): AbsKind => ({ t: 'idx', text })),
  arbNameText.map((ref): AbsKind => ({ t: 'idxAnd', ref })),
  arbNameText.map((ref): AbsKind => ({ t: 'useOnly', ref })),
);

function defKey(d: AbsDef): string {
  return `${d.scope === null ? '' : d.scope.toLowerCase()}\u0000${d.name.toLowerCase()}`;
}

const arbDefs: fc.Arbitrary<AbsDef[]> = fc
  .array(
    fc.record({
      name: fc.constantFrom(...NAME_POOL),
      scope: fc.constantFrom(...SCOPES),
      usable: fc.oneof({ weight: 4, arbitrary: fc.constant(true) }, { weight: 1, arbitrary: fc.constant(false) }),
      kind: arbKind,
    }),
    { maxLength: 6 },
  )
  .map((defs) => {
    const seen = new Set<string>();
    return defs.filter((d) => {
      const key = defKey(d);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

function defText(kind: AbsKind): string {
  switch (kind.t) {
    case 'cell':
    case 'plain':
    case 'idx':
      return kind.text;
    case 'alias':
      return kind.ref;
    case 'idxAnd':
      return `${kind.ref}+INDEX(A1:B2,1)`;
    case 'useOnly':
      return `${kind.ref}+1`;
  }
}

function toNameDefinitions(defs: readonly AbsDef[]): NameDefinition[] {
  return defs.map((d) => ({ name: d.name, scope: d.scope, text: defText(d.kind), usable: d.usable }));
}

// ----- reference (graph reachability over the abstract model) -----

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function refOf(kind: AbsKind): string | null {
  return kind.t === 'alias' || kind.t === 'idxAnd' || kind.t === 'useOnly' ? kind.ref : null;
}

function hasCall(kind: AbsKind): boolean {
  return kind.t === 'idx' || kind.t === 'idxAnd';
}

// Sheet scope first (the qualifier, else the scope the text sits in), then workbook scope. A
// definition in workbook scope looks at workbook scope only.
function resolveIndex(defs: readonly AbsDef[], name: string, qualifier: string | undefined, from: string | null): number {
  if (from !== null) {
    const sheet = qualifier ?? from;
    const local = defs.findIndex((d) => d.scope !== null && same(d.scope, sheet) && same(d.name, name));
    if (local >= 0) return local;
  }
  return defs.findIndex((d) => d.scope === null && same(d.name, name));
}

function loadedTargets(defs: readonly AbsDef[], index: number): number[] {
  const d = defs[index] as AbsDef;
  const ref = refOf(d.kind);
  if (ref === null) return [];
  const target = resolveIndex(defs, ref, undefined, d.scope);
  return target >= 0 && (defs[target] as AbsDef).usable ? [target] : [];
}

function reachFrom(defs: readonly AbsDef[], start: number): Set<number> {
  const seen = new Set<number>([start]);
  const stack = [start];
  while (stack.length > 0) {
    const at = stack.pop() as number;
    for (const t of loadedTargets(defs, at)) {
      if (!seen.has(t)) {
        seen.add(t);
        stack.push(t);
      }
    }
  }
  return seen;
}

// A loaded name that leads to a cycle (or is in one) is a Circular_Chain.
function leadsToCycle(defs: readonly AbsDef[], start: number): boolean {
  for (const v of reachFrom(defs, start)) {
    for (const t of loadedTargets(defs, v)) {
      if (reachFrom(defs, t).has(v)) return true;
    }
  }
  return false;
}

function walkHasCall(defs: readonly AbsDef[], start: number): boolean {
  return [...reachFrom(defs, start)].some((i) => hasCall((defs[i] as AbsDef).kind));
}

function endsInOneCell(defs: readonly AbsDef[], first: number): boolean {
  const seen = new Set<number>();
  let at = first;
  while (at >= 0) {
    const d = defs[at] as AbsDef;
    if (!d.usable || seen.has(at)) return false;
    seen.add(at);
    if (d.kind.t === 'cell') return true;
    if (d.kind.t !== 'alias') return false;
    at = resolveIndex(defs, d.kind.ref, undefined, d.scope);
  }
  return false;
}

// ---------- name tables ----------

interface NameUseCase {
  form: 'bare' | 'plus' | 'inIf' | 'inFn' | 'rangeEnd' | 'rangeStart';
  name: string; // as written
  qualifier: { text: string; sheet: string | undefined; external?: boolean };
}

const QUALIFIER_CHOICES: ReadonlyArray<NameUseCase['qualifier']> = [
  { text: '', sheet: undefined },
  { text: 'Data!', sheet: 'Data' },
  { text: 'DATA!', sheet: 'DATA' },
  { text: 'Other!', sheet: 'Other' },
  { text: "'O''Neil'!", sheet: "O'Neil" },
  { text: 'Nowhere!', sheet: 'Nowhere' },
  { text: '2025Q1!', sheet: '2025Q1' },
  // A name after an external link belongs to another file: never resolved here.
  { text: '[1]!', sheet: undefined, external: true },
  { text: "'[1]Sheet'!", sheet: undefined, external: true },
  { text: '[2]Sheet1!', sheet: undefined, external: true },
];

const arbNameUse: fc.Arbitrary<NameUseCase> = fc.record({
  form: fc.constantFrom<NameUseCase['form']>('bare', 'plus', 'inIf', 'inFn', 'rangeEnd', 'rangeStart'),
  name: arbNameText,
  qualifier: fc.constantFrom(...QUALIFIER_CHOICES),
});

function nameTableText(u: NameUseCase): string {
  const n = `${u.qualifier.text}${u.name}`;
  switch (u.form) {
    case 'bare':
      return n;
    case 'plus':
      return `${n}+0`;
    case 'inIf':
      return `IF(cond,${n},A1)`;
    case 'inFn':
      return `N(${n})`;
    case 'rangeEnd':
      return `A1:${n}`;
    case 'rangeStart':
      return `${n}:A1`;
  }
}

// Expected answer for a table that uses one name, from the abstract definitions.
function expectedForName(defs: readonly AbsDef[], u: NameUseCase): boolean {
  if (u.qualifier.external === true) return false;
  const start = resolveIndex(defs, u.name, u.qualifier.sheet, FORMULA_SHEET);
  if (start < 0 || !(defs[start] as AbsDef).usable) return false;
  if (!leadsToCycle(defs, start) && walkHasCall(defs, start)) return true;
  return u.form === 'bare' && endsInOneCell(defs, start);
}

// The definitions the table actually uses: the start, then each single name it points at, in
// order, ending at a refused or repeated one (which is included).
function usedDefinitions(defs: readonly AbsDef[], u: NameUseCase): AbsDef[] {
  if (u.qualifier.external === true) return [];
  const out: AbsDef[] = [];
  const seen = new Set<number>();
  let at = resolveIndex(defs, u.name, u.qualifier.sheet, FORMULA_SHEET);
  while (at >= 0 && !seen.has(at)) {
    seen.add(at);
    const d = defs[at] as AbsDef;
    out.push(d);
    const ref = d.usable ? refOf(d.kind) : null;
    at = ref === null ? -1 : resolveIndex(defs, ref, undefined, d.scope);
  }
  return out;
}

// ---------- the other arguments and the formula ----------

const FIRST_ARGS: readonly string[] = [
  'A1',
  '"z\u00e9ro"',
  'Z\u00e4hl',
  'Idx',
  'INDEX(A1:A5,2)',
  'offset(A1,1,0)',
  'Rate*2',
];
const REST_ARGS: readonly string[] = ['2', '', 'FALSE', 'TRUE', '0', 'INDEX(B1:B2,1)', 'MATCH("a",A1:A5,0)'];

const arbRest: fc.Arbitrary<string[]> = fc.array(fc.constantFrom(...REST_ARGS), { maxLength: 3 });

interface LookupShape {
  fn: string;
  mode: CaseMode;
  first: string;
  rest: string[];
  wrap: number;
  sep: string;
}
const arbShape = (fns: readonly string[]): fc.Arbitrary<LookupShape> =>
  fc.record({
    fn: fc.constantFrom(...fns),
    mode: arbMode,
    first: fc.constantFrom(...FIRST_ARGS),
    rest: arbRest,
    wrap: fc.nat({ max: 3 }),
    sep: fc.constantFrom(',', ', '),
  });

function buildFormula(s: LookupShape, table: string): string {
  const call = `${applyCase(s.fn, s.mode)}(${[s.first, table, ...s.rest].join(s.sep)})`;
  switch (s.wrap) {
    case 1:
      return `IFERROR(${call},0)`;
    case 2:
      return `1+${call}`;
    case 3:
      return `IF(cond,${call},0)`;
    default:
      return call;
  }
}

// True when any lookup call in the formula gets the one-cell reason.
function anyMarked(formula: string, defs: readonly NameDefinition[]): boolean {
  return findFunctionCalls(tokenizeFormula(formula)).some((c) => isOneCellLookup(c, FORMULA_SHEET, defs));
}

const LOOKUP_ONLY: readonly string[] = ['VLOOKUP', 'HLOOKUP'];
const NEVER_MARKED: readonly string[] = ['LOOKUP', 'MATCH', 'XLOOKUP'];

describe('table shape property', () => {
  // Feature: workbook-import-formula-runner, Property 34: A VLOOKUP or HLOOKUP table is marked exactly for the forms of 9.12
  it('marks a VLOOKUP or HLOOKUP table exactly for the forms of 9.12', () => {
    // Tables without names, with the answer fixed by construction, whatever the defined names are.
    fc.assert(
      fc.property(arbPlainTable, arbShape(LOOKUP_ONLY), arbDefs, (table, shape, defs) => {
        const formula = buildFormula(shape, table.text);
        expect(anyMarked(formula, toNameDefinitions(defs)), formula).toBe(table.marked);
      }),
      { numRuns: RUNS },
    );

    // Tables that use a defined name, against the reachability reference.
    fc.assert(
      fc.property(arbNameUse, arbShape(LOOKUP_ONLY), arbDefs, (use, shape, defs) => {
        const formula = buildFormula(shape, nameTableText(use));
        const expected = expectedForName(defs, use);
        expect(anyMarked(formula, toNameDefinitions(defs)), `${formula} ${JSON.stringify(defs)}`).toBe(expected);
      }),
      { numRuns: RUNS },
    );

    // LOOKUP, MATCH and XLOOKUP never get the reason, for any table form.
    fc.assert(
      fc.property(
        fc.oneof(
          arbPlainTable.map((t) => t.text),
          arbNameUse.map(nameTableText),
        ),
        arbShape(NEVER_MARKED),
        arbDefs,
        (text, shape, defs) => {
          const formula = buildFormula(shape, text);
          expect(anyMarked(formula, toNameDefinitions(defs)), formula).toBe(false);
        },
      ),
      { numRuns: RUNS },
    );

    // An INDEX or OFFSET call outside a lookup table never gives the reason.
    fc.assert(
      fc.property(arbCallTable, arbDefs, (callText, defs) => {
        expect(anyMarked(callText, toNameDefinitions(defs)), callText).toBe(false);
        expect(anyMarked(`SUM(${callText},A1)`, toNameDefinitions(defs)), callText).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });
});

// Supplementary generator check, no design property number: the generators above reach every
// table form, both lookup functions, argument counts 2 to 5, non-ASCII names and both answers.
describe('table shape generators (supplementary, no design property)', () => {
  it('reach every form the property claims', () => {
    const plain = fc.sample(arbPlainTable, { numRuns: 800, seed: 7 });
    expect(new Set(plain.map((p) => p.tag))).toEqual(
      new Set(['oneCell', 'twoCorners', 'unmarked', 'external', 'call']),
    );
    expect(plain.some((p) => p.text.includes(':') && p.marked && !p.hasCall)).toBe(true);
    expect(plain.some((p) => /[a-z]/.test(p.text) && p.hasCall)).toBe(true);
    expect(plain.some((p) => p.text.includes('_xlfn.'))).toBe(true);
    // The forms of the review: bracketed external references, sheet ranges, a digit-leading
    // sheet name, spaces around the range operator, and the same qualifier on both ends.
    const oneCells = plain.filter((p) => p.tag === 'oneCell').map((p) => p.text);
    expect(plain.some((p) => p.tag === 'external' && p.text.includes('[1]'))).toBe(true);
    expect(plain.some((p) => p.tag === 'external' && /^'?Jan/.test(p.text))).toBe(true);
    expect(oneCells.some((t) => /^'?\d/.test(t))).toBe(true);
    expect(oneCells.some((t) => / :|: /.test(t))).toBe(true);
    expect(oneCells.some((t) => /^(.+!)[^:]+:\1/.test(t))).toBe(true);

    const shapes = fc.sample(arbShape(LOOKUP_ONLY), { numRuns: 400, seed: 7 });
    expect(new Set(shapes.map((s) => s.fn.toUpperCase()))).toEqual(new Set(LOOKUP_ONLY));
    expect(new Set(shapes.map((s) => s.rest.length + 2))).toEqual(new Set([2, 3, 4, 5]));

    const uses = fc.sample(arbNameUse, { numRuns: 400, seed: 7 });
    expect(new Set(uses.map((u) => u.form)).size).toBe(6);
    expect(uses.some((u) => /\u00e4|\u00c4/.test(u.name))).toBe(true);
    expect(uses.some((u) => u.qualifier.external === true)).toBe(true);

    // Each check below counts only the definitions the table uses (the name it writes and the
    // names its chain reaches), not every definition in the pool.
    const withDefs = fc.sample(fc.tuple(arbNameUse, arbDefs), { numRuns: 3000, seed: 7 });
    const answers = withDefs.map(([u, d]) => expectedForName(d, u));
    expect(answers.some((a) => a)).toBe(true);
    expect(answers.some((a) => !a)).toBe(true);
    const used = withDefs.map(([u, d]) => usedDefinitions(d, u));
    expect(used.some((list) => list.some((x) => !x.usable))).toBe(true);
    expect(used.some((list) => list.length >= 2 && list[0]?.kind.t === 'alias')).toBe(true);
    // A chain that reaches a refused name after at least one step.
    expect(used.some((list) => list.length >= 2 && list.slice(1).some((x) => !x.usable))).toBe(true);
    // A chain that ends in a call, and a circular chain.
    expect(used.some((list) => list.length >= 2 && list.some((x) => hasCall(x.kind)))).toBe(true);
    expect(withDefs.some(([u, d]) => {
      const at = resolveIndex(d, u.name, u.qualifier.sheet, FORMULA_SHEET);
      return u.qualifier.external !== true && at >= 0 && (d[at] as AbsDef).usable && leadsToCycle(d, at);
    })).toBe(true);
  });
});
