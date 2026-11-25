import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CannotTestReason, Finding } from '../../model/findings';
import type { CellResult } from '../../model/results';
import type { DefinedNameModel, WorkbookModel } from '../../model/workbook';
import { FormulaEngine } from '../FormulaEngine';
import { buildEngine, registeredFunctionNames } from '../hyperformulaAdapter';
import type { EngineInstance } from '../hyperformulaAdapter';
import type { EngineBuilder } from '../loadWorkbook';
import { collectOwnReasons } from './ownReasons';
import type { NameDefinition } from './names';
import { runFixedSample } from '../../testing/fixedSample';

// Run through Vitest in the container (headless session), not in the Kiro IDE.
//
// The registry the analysis reads can be swapped for one that also registers LOOKUP, so the whole
// path (load, analyze, run) is repeated with it, as task 17.12 says (PR #30 review round 1, should
// fix 6).
const registry = vi.hoisted(() => ({ addLookup: false }));
vi.mock('../hyperformulaAdapter', async (importOriginal) => {
  const original = await importOriginal<typeof import('../hyperformulaAdapter')>();
  return {
    ...original,
    registeredFunctionNames: (): string[] => {
      const names = original.registeredFunctionNames();
      return registry.addLookup ? [...names, 'LOOKUP'] : names;
    },
  };
});
afterEach(() => {
  registry.addLookup = false;
});
//
// The expected reasons do not come from `collectOwnReasons` or the name walk. Each generated
// workbook carries its own answer by construction: the generator knows which unsupported function
// each direct call and each name definition holds, and the reference below closes that over the
// names a definition uses (a plain reachability over indexes, not the production walk).

const SHEET = 'Sheet1';
const RUNS = 150;

// ---------- the abstract workbook ----------

// A function the engine does not register, as it is written in a formula.
type Fn = 'LOOKUP' | 'INDIRECT' | 'ZQFN' | 'ZQGN';
const FUNCTIONS: readonly Fn[] = ['LOOKUP', 'INDIRECT', 'ZQFN', 'ZQGN'];

function callText(fn: Fn, lower: boolean): string {
  const text =
    fn === 'LOOKUP'
      ? 'LOOKUP(1,Sheet1!$A$1:$A$3,Sheet1!$B$1:$B$3)'
      : fn === 'INDIRECT'
        ? 'INDIRECT("A1")'
        : `${fn}(1)`;
  return lower ? text.replace(/^[A-Z]+/, (head) => head.toLowerCase()) : text;
}

// Places `%` inside a wrapper, so a call sits at depth one to three.
const WRAPPERS: readonly string[] = [
  '%',
  'IFERROR(%,0)',
  'IF(TRUE,%,1)',
  '1+%',
  'SUM(1,%)',
  'ROUND(%,0)',
  'IFERROR(IFERROR(%,0),1)',
  'IF(FALSE,1,IFERROR(%,2))',
];

// Letters only: the engine refuses a name that ends in digits (it reads as a cell address).
function nameOf(index: number): string {
  return `Rate${'ABCD'.charAt(index)}`;
}

interface Part {
  /** The call, or the index of the name, that this part holds. */
  what: { call: Fn; lower: boolean } | { name: number };
  /** Indexes into WRAPPERS, outermost first. */
  wrap: number[];
}

function partText(part: Part): string {
  let text = 'call' in part.what ? callText(part.what.call, part.what.lower) : nameOf(part.what.name);
  for (const w of [...part.wrap].reverse()) text = (WRAPPERS[w] as string).replace('%', text);
  return text;
}

interface Layout {
  /** Name i may use only names with a lower index. */
  names: Part[][];
  cell: Part[];
}

const arbWrap: fc.Arbitrary<number[]> = fc.array(fc.nat(WRAPPERS.length - 1), { maxLength: 3 });

function arbPart(maxName: number): fc.Arbitrary<Part> {
  const call = fc.record({ call: fc.constantFrom(...FUNCTIONS), lower: fc.boolean() });
  const choices: fc.Arbitrary<Part['what']>[] = [call];
  if (maxName >= 0) choices.push(fc.nat(maxName).map((name) => ({ name })));
  return fc.record({ what: fc.oneof(...choices), wrap: arbWrap });
}

const arbLayout: fc.Arbitrary<Layout> = fc.nat(3).chain((nameCount) => {
  const names: fc.Arbitrary<Part[]>[] = [];
  for (let i = 0; i < nameCount; i += 1) names.push(fc.array(arbPart(i - 1), { maxLength: 2 }));
  return fc.record({
    names: fc.tuple(...names).map((lists) => lists as Part[][]),
    cell: fc.array(arbPart(nameCount - 1), { minLength: 1, maxLength: 3 }),
  });
});

// ---------- the reference ----------

// The functions that name `index` reaches, itself included: a search over the indexes.
function reached(layout: Layout, index: number): Set<Fn> {
  const found = new Set<Fn>();
  const seen = new Set<number>();
  const pending = [index];
  while (pending.length > 0) {
    const at = pending.pop() as number;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const part of layout.names[at] ?? []) {
      if ('call' in part.what) found.add(part.what.call);
      else pending.push(part.what.name);
    }
  }
  return found;
}

// The functions the cell reaches: its own calls and those of the names it uses, at any depth. A
// call held only by a name the cell does not use is not reached (PR #30 review round 3, should
// fix 7).
function reachedFromCell(layout: Layout): Set<Fn> {
  const found = new Set<Fn>();
  for (const part of layout.cell) {
    if ('call' in part.what) found.add(part.what.call);
    else for (const fn of reached(layout, part.what.name)) found.add(fn);
  }
  return found;
}

// True when name `index` reaches a function only held by another name it uses, directly or
// further down: the cell reaches it through a chain.
function reachesThroughChain(layout: Layout, index: number): boolean {
  return (layout.names[index] ?? []).some(
    (part) => 'name' in part.what && reached(layout, part.what.name).size > 0,
  );
}

function sortedNames(fns: Iterable<Fn>): string[] {
  return [...new Set(fns)].sort();
}

// What 9.1, 9.2 and 9.13 require for the formula cell, in the order of 9.2. `registered` holds the
// functions the engine registers; LOOKUP is unsupported whatever it holds.
function expectedReasons(layout: Layout, registered: (fn: Fn) => boolean): CannotTestReason[] {
  const unsupported = (fn: Fn): boolean => fn === 'LOOKUP' || !registered(fn);
  const direct = layout.cell.flatMap((p) => ('call' in p.what ? [p.what.call] : [])).filter(unsupported);
  const out: CannotTestReason[] = [];
  if (direct.length > 0) out.push({ type: 'unsupportedFunction', functions: sortedNames(direct) });
  const used = [...new Set(layout.cell.flatMap((p) => ('name' in p.what ? [p.what.name] : [])))].sort(
    (a, b) => a - b,
  );
  for (const n of used) {
    const fns = [...reached(layout, n)].filter(unsupported);
    if (fns.length > 0) out.push({ type: 'unsupportedViaName', name: nameOf(n), functions: sortedNames(fns) });
  }
  return out;
}

function nameDefinitions(layout: Layout): DefinedNameModel[] {
  return layout.names.map((parts, i) => ({
    name: nameOf(i),
    scope: null,
    reference: parts.length === 0 ? '1+6' : parts.map(partText).join('+'),
  }));
}

function cellFormula(layout: Layout): string {
  return layout.cell.map(partText).join('+');
}

// ---------- hand-written message texts (Decision 5) ----------

function listOf(items: readonly string[]): string {
  if (items.length === 1) return items[0] as string;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] as string}`;
}

function messageOf(reason: CannotTestReason): string {
  switch (reason.type) {
    case 'unsupportedFunction':
      return `This cell uses ${listOf(reason.functions)}, which Coldspot cannot calculate, so it cannot be tested.`;
    case 'unsupportedViaName':
      return `This cell uses the name ${reason.name}, whose definition uses ${listOf(reason.functions)}, which Coldspot cannot calculate, so it cannot be tested.`;
    case 'upstream':
      return `This cell depends on ${reason.upstream.sheet}!${reason.upstream.address}, which cannot be tested, so it cannot be tested either.`;
    default:
      throw new Error(`unexpected reason ${reason.type}`);
  }
}

// ---------- the workbook ----------

function workbook(layout: Layout): WorkbookModel {
  const num = (address: string, value: number): WorkbookModel['sheets'][number]['cells'][number] => ({
    address,
    kind: 'constant',
    value: { type: 'number', value },
  });
  const f = (address: string, formula: string): WorkbookModel['sheets'][number]['cells'][number] => ({
    address,
    kind: 'formula',
    formula,
  });
  return {
    fileName: 'unsupported.xlsx',
    date1904: false,
    sheets: [
      {
        name: SHEET,
        visibility: 'visible',
        cells: [
          num('A1', 1),
          num('B1', 4),
          f('C1', 'A1+B1'),
          f('D1', cellFormula(layout)),
          f('E1', 'D1*2'),
          f('F1', 'SUM(D1:D2)'),
          f('G1', 'E1+1'),
          num('A2', 2),
          num('B2', 5),
          num('D2', 5),
          num('A3', 3),
          num('B3', 6),
        ],
      },
    ],
    names: nameDefinitions(layout),
    externalLinks: [],
  };
}

const DEPENDENTS = ['E1', 'F1', 'G1'] as const;

// Every cell of the sheet that carries a formula, in the order they are read back.
const READ = ['C1', 'D1', ...DEPENDENTS] as const;

function findingsOf(findings: readonly Finding[], address: string): Finding[] {
  return findings.filter((x) => 'cell' in x && x.cell.sheet === SHEET && x.cell.address === address);
}

function loadAndRead(layout: Layout): {
  findings: Finding[];
  results: CellResult[];
} {
  const engines: EngineInstance[] = [];
  const build: EngineBuilder = (sheets, config, names) => {
    const engine = buildEngine(sheets, config, names);
    engines.push(engine);
    return engine;
  };
  try {
    const facade = new FormulaEngine({ build });
    const outcome = facade.load(workbook(layout));
    if (outcome.status !== 'loaded') throw new Error('expected loaded');
    const run = facade.run({
      inputs: [],
      outputs: READ.map((address) => ({ sheet: SHEET, address })),
    });
    return { findings: outcome.findings, results: run.results };
  } finally {
    for (const engine of engines) engine.destroy();
  }
}

interface Seen {
  direct: number;
  viaName: number;
  viaChain: number;
  wrapped: number;
  lookup: number;
  indirect: number;
  clean: number;
}

function checkFullPath(layout: Layout, seen: Seen): void {
  const expected = expectedReasons(layout, () => false);
  const { findings, results } = loadAndRead(layout);

  const reasonsOnD1 = findingsOf(findings, 'D1')
    .filter((x): x is Extract<Finding, { kind: 'cannotTest' }> => x.kind === 'cannotTest')
    .map((x) => ({ reason: x.reason, message: x.message }));
  expect(reasonsOnD1).toEqual(expected.map((reason) => ({ reason, message: messageOf(reason) })));

  const [c1, d1, ...dependents] = results as [CellResult, CellResult, ...CellResult[]];
  expect(c1).toEqual({ kind: 'value', value: 5 });

  if (expected.length > 0) {
    expect(d1).toEqual({ kind: 'cannotTest', reasons: expected });
    const upstream: CannotTestReason = { type: 'upstream', upstream: { sheet: SHEET, address: 'D1' } };
    expect(dependents).toEqual(DEPENDENTS.map(() => ({ kind: 'cannotTest', reasons: [upstream] })));
    for (const address of DEPENDENTS) {
      expect(findingsOf(findings, address).map((x) => x.kind)).toEqual(['cannotTest']);
      const only = findingsOf(findings, address)[0] as Extract<Finding, { kind: 'cannotTest' }>;
      expect(only.reason).toEqual(upstream);
      expect(only.message).toBe(messageOf(upstream));
    }
  } else {
    seen.clean += 1;
    expect(d1.kind).toBe('value');
    expect(dependents.map((r) => r.kind)).toEqual(['value', 'value', 'value']);
    expect(findingsOf(findings, 'D1').filter((x) => x.kind === 'cannotTest')).toEqual([]);
  }

  // No cell of the sheet has an errorValue Finding, and no output is an error result.
  expect(findings.filter((x) => x.kind === 'errorValue')).toEqual([]);
  expect(results.filter((r) => r.kind === 'error')).toEqual([]);
  // A call to INDIRECT is never volatile.
  expect(findings.some((x) => x.kind === 'cannotTest' && x.reason.type === 'volatile')).toBe(false);

  if (expected.some((r) => r.type === 'unsupportedFunction')) seen.direct += 1;
  if (expected.some((r) => r.type === 'unsupportedViaName')) seen.viaName += 1;
  // Counted only for a name the cell uses that reaches an unsupported call through another name.
  const usedNames = layout.cell.flatMap((p) => ('name' in p.what ? [p.what.name] : []));
  if (usedNames.some((n) => reachesThroughChain(layout, n))) seen.viaChain += 1;
  const text = [cellFormula(layout), ...nameDefinitions(layout).map((n) => n.reference)].join(' ');
  if (/IFERROR\(/.test(text) && expected.length > 0) seen.wrapped += 1;
  const reachable = reachedFromCell(layout);
  if (reachable.has('LOOKUP')) seen.lookup += 1;
  if (reachable.has('INDIRECT')) seen.indirect += 1;
}

describe('Property 15: unsupported functions', () => {
  it('counts a LOOKUP only when the cell reaches it', () => {
    const lookup: Part = { what: { call: 'LOOKUP', lower: false }, wrap: [] };
    const indirect: Part = { what: { call: 'INDIRECT', lower: false }, wrap: [] };
    // RateA holds LOOKUP but the cell uses only INDIRECT.
    expect(reachedFromCell({ names: [[lookup]], cell: [indirect] })).toEqual(new Set(['INDIRECT']));
    // RateB uses RateA, and the cell uses RateB.
    const viaB: Layout = { names: [[lookup], [{ what: { name: 0 }, wrap: [] }]], cell: [{ what: { name: 1 }, wrap: [] }] };
    expect(reachedFromCell(viaB)).toEqual(new Set(['LOOKUP']));
  });

  it('pins the engine registry facts the test relies on', () => {
    const names = new Set(registeredFunctionNames().map((n) => n.toUpperCase()));
    expect(names.has('INDIRECT')).toBe(false);
    expect(names.has('ZQFN')).toBe(false);
    expect(names.has('ZQGN')).toBe(false);
    expect(names.has('IFERROR')).toBe(true);
  });

  // Feature: workbook-import-formula-runner, Property 15: Unsupported functions are marked and never pass, directly and through names
  it('marks unsupported functions at any depth and through names, and never lets a cell pass', () => {
    const newSeen = (): Seen => ({ direct: 0, viaName: 0, viaChain: 0, wrapped: 0, lookup: 0, indirect: 0, clean: 0 });
    // Coverage floors are counted over a fixed-seed sample of the same generator, so they do not
    // depend on the run's seed (task 18.3). They run through fast-check, so a failure there is
    // shrunk (PR #31 review round 1, should fix 3). The random cases still run every check.
    const floorRuns = Math.max(RUNS, 150);
    const seen = newSeen();

    // The real engine registry: LOOKUP and INDIRECT are not registered, so every generated call is
    // unsupported. The facade runs the whole path: load, analyze, run.
    fc.assert(
      fc.property(arbLayout, (layout) => checkFullPath(layout, newSeen())),
      { numRuns: RUNS },
    );
    runFixedSample(arbLayout, floorRuns, (layout) => checkFullPath(layout, seen));
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(0);

    // The same whole path with a registry that registers LOOKUP: LOOKUP stays unsupported (9.1), so
    // every expectation is the same.
    const seenWithLookup: Seen = newSeen();
    registry.addLookup = true;
    try {
      fc.assert(
        fc.property(arbLayout, (layout) => checkFullPath(layout, newSeen())),
        { numRuns: RUNS },
      );
      runFixedSample(arbLayout, floorRuns, (layout) => checkFullPath(layout, seenWithLookup));
    } finally {
      registry.addLookup = false;
    }
    expect(seenWithLookup.lookup).toBeGreaterThan(0);

    // A registry that registers LOOKUP: LOOKUP stays unsupported (9.1). The other functions are
    // registered by this fake, so they give no reason. The pure collector takes the registry.
    let lookupSeen = 0;
    const checkPure = (layout: Layout): boolean => {
      const expected = expectedReasons(layout, () => true);
      const defs: NameDefinition[] = nameDefinitions(layout).map((n) => ({
        name: n.name,
        scope: null,
        text: n.reference,
        usable: true,
      }));
      const reasons = collectOwnReasons(
        { text: cellFormula(layout), isArray: false, isParsable: true },
        {
          sheet: SHEET,
          isSupported: () => true,
          names: defs,
          links: [],
          evaluateArg: () => ({ type: 'empty' }),
        },
      );
      expect(reasons).toEqual(expected);
      expect(reasons.some((r) => r.type === 'volatile')).toBe(false);
      return expected.length > 0;
    };
    fc.assert(
      fc.property(arbLayout, (layout) => {
        checkPure(layout);
      }),
      { numRuns: 300 },
    );
    runFixedSample(arbLayout, floorRuns, (layout) => {
      if (checkPure(layout)) lookupSeen += 1;
    });
    expect(lookupSeen).toBeGreaterThan(0);

    // INDIRECT directly: unsupportedFunction, not volatile.
    fc.assert(
      fc.property(arbWrap, fc.boolean(), (wrap, lower) => {
        const layout: Layout = { names: [], cell: [{ what: { call: 'INDIRECT', lower }, wrap }] };
        const reasons = collectOwnReasons(
          { text: cellFormula(layout), isArray: false, isParsable: true },
          {
            sheet: SHEET,
            isSupported: (name) => name !== 'INDIRECT',
            names: [],
            links: [],
            evaluateArg: () => ({ type: 'empty' }),
          },
        );
        expect(reasons).toEqual([{ type: 'unsupportedFunction', functions: ['INDIRECT'] }]);
      }),
      { numRuns: 100 },
    );
  });
});
