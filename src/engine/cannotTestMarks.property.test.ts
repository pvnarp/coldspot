import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CannotTestReason, Finding } from '../model/findings';
import type { CellResult } from '../model/results';
import type { CellModel, WorkbookModel } from '../model/workbook';
import {
  FEATURE_LINKS,
  FEATURE_NAMES,
  FEATURE_OTHER_SHEET,
  FEATURE_QUOTED_SHEET,
  FEATURE_SHEET,
  TABLE_FORMS,
  arbFormulaFeatures,
  renderFormulaFeatures,
} from '../testing/arbFormula';
import type { FormulaFeatures, PlannedName } from '../testing/arbFormula';
import { FormulaEngine } from './FormulaEngine';
import { buildEngine } from './hyperformulaAdapter';
import type { EngineInstance } from './hyperformulaAdapter';
import type { EngineBuilder } from './loadWorkbook';
import { runFixedSample } from '../testing/fixedSample';

// Run through Vitest in the container (headless session), not in the Kiro IDE.
//
// The expected marks of each generated formula come from its plan (`arbFormulaFeatures`), which
// states the reasons the formula is built to carry. The reference below is written from the
// requirements (9.2 to 9.15, 11.18, 12.4) and the plan's own facts about each defined name. It
// does not call `collectOwnReasons`, `expandNames`, `tableShape` or the analysis.

const RUNS = 200;
const SHEET = FEATURE_SHEET;

// ---------- the reference ----------

// What the engine registers and what Coldspot calls volatile, as the plan states them.
const UNSUPPORTED: ReadonlySet<string> = new Set(['RANK', 'INDIRECT', 'LOOKUP', 'XMATCH', 'ZQFN']);
const VOLATILE: ReadonlySet<string> = new Set(['NOW', 'TODAY', 'RAND', 'RANDBETWEEN']);

// The order of 9.2.
const ORDER: readonly CannotTestReason['type'][] = [
  'unparsable',
  'arrayFormula',
  'unsupportedFunction',
  'unsupportedViaName',
  'externalFile',
  'unusableName',
  'circularName',
  'unusableViaName',
  'volatile',
  'volatileViaName',
  'matchEmptyText',
  'oneCellLookup',
  'upstream',
];

function byCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort(byCodeUnits);
}

// A name written in a cell on `sheet`: the sheet's own definition first, then the workbook's.
function resolveInCell(written: string, sheet: string): PlannedName | undefined {
  const lower = written.toLowerCase();
  const scoped = FEATURE_NAMES.find(
    (n) => n.scope !== null && n.scope.toLowerCase() === sheet.toLowerCase() && n.name.toLowerCase() === lower,
  );
  return scoped ?? resolveInDefinition(written);
}

// A name written inside a definition resolves at workbook scope only.
function resolveInDefinition(written: string): PlannedName | undefined {
  return FEATURE_NAMES.find((n) => n.scope === null && n.name.toLowerCase() === written.toLowerCase());
}

interface WalkFacts {
  ownRefused: boolean;
  circular: boolean;
  refused: string[];
  unsupported: string[];
  volatile: string[];
}

// A definition is one name at one scope: a sheet-local name and its workbook namesake are two
// definitions (PR #30 review round 2, should fix 8).
function definitionKey(n: PlannedName): string {
  return `${n.scope === null ? '' : n.scope.toLowerCase()}\u0000${n.name.toLowerCase()}`;
}

// Everything that a used name reaches. A refused name ends its branch. A name is circular when a
// loaded name that it reaches (itself included) can reach itself again.
function walkFacts(used: PlannedName): WalkFacts {
  if (used.refused) {
    return { ownRefused: true, circular: false, refused: [], unsupported: [], volatile: [] };
  }
  const loaded = new Map<string, PlannedName>();
  const refused = new Map<string, string>();
  const pending: PlannedName[] = [used];
  while (pending.length > 0) {
    const at = pending.pop() as PlannedName;
    const key = definitionKey(at);
    if (loaded.has(key)) continue;
    loaded.set(key, at);
    for (const written of at.uses) {
      const target = resolveInDefinition(written);
      if (target === undefined) continue;
      if (target.refused) refused.set(target.name.toLowerCase(), target.name);
      else pending.push(target);
    }
  }
  const reachesItself = (start: PlannedName): boolean => {
    const seen = new Set<string>();
    const stack: PlannedName[] = [];
    const push = (from: PlannedName): void => {
      for (const written of from.uses) {
        const target = resolveInDefinition(written);
        if (target !== undefined && !target.refused) stack.push(target);
      }
    };
    push(start);
    while (stack.length > 0) {
      const at = stack.pop() as PlannedName;
      const key = definitionKey(at);
      if (key === definitionKey(start)) return true;
      if (seen.has(key)) continue;
      seen.add(key);
      push(at);
    }
    return false;
  };
  const calls = [...loaded.values()].flatMap((n) => n.calls);
  return {
    ownRefused: false,
    circular: [...loaded.values()].some(reachesItself),
    refused: sortedUnique(refused.values()),
    unsupported: sortedUnique(calls.filter((c) => UNSUPPORTED.has(c))),
    volatile: sortedUnique(calls.filter((c) => VOLATILE.has(c))),
  };
}

interface Ranked {
  reason: CannotTestReason;
  key: string;
}

// The reasons the plan requires for a formula on `sheet`, in the order of 9.2. `arrayCell` is true
// for the anchor of an array formula.
function expectedReasons(f: FormulaFeatures, sheet: string, arrayCell: boolean): CannotTestReason[] {
  const ranked: Ranked[] = [];
  const add = (reason: CannotTestReason, key = ''): void => {
    ranked.push({ reason, key: key.toLowerCase() });
  };

  // HyperFormula 3.5.0 cannot parse `[1]Sheet1!A1`, so a formula that refers to another file is
  // also unparsable (9.7). The test "reads a reference to another file as unparsable" pins this.
  if (f.unparsable || f.links.length > 0 || f.lookups.some((l) => !TABLE_FORMS[l.table].parses)) {
    add({ type: 'unparsable' });
  }
  if (arrayCell) add({ type: 'arrayFormula' });

  const direct = f.unsupported.map((c) => c.fn as string);
  if (direct.length > 0) add({ type: 'unsupportedFunction', functions: sortedUnique(direct) });

  for (const used of f.names) {
    const def = resolveInCell(used.name, sheet);
    if (def === undefined) continue;
    const facts = walkFacts(def);
    if (facts.ownRefused) add({ type: 'unusableName', name: def.name }, def.name);
    if (facts.circular) add({ type: 'circularName', name: def.name }, def.name);
    if (facts.refused.length > 0) {
      add({ type: 'unusableViaName', name: def.name, unusable: facts.refused }, def.name);
    }
    if (facts.unsupported.length > 0) {
      add({ type: 'unsupportedViaName', name: def.name, functions: facts.unsupported }, def.name);
    }
    if (facts.volatile.length > 0) {
      add({ type: 'volatileViaName', name: def.name, functions: facts.volatile }, def.name);
    }
  }

  for (const index of f.links) {
    const file = FEATURE_LINKS.find((l) => l.index === index)?.file ?? null;
    add({ type: 'externalFile', file }, file ?? 'another file');
  }

  const volatileDirect = f.volatile.map((c) => c.fn as string);
  for (const m of f.matches) {
    if (m === 'volatileIf' || m === 'volatileKeyEmptyText') volatileDirect.push('RAND');
  }
  if (volatileDirect.length > 0) add({ type: 'volatile', functions: sortedUnique(volatileDirect) });

  const emptyTextModes = new Set(['emptyText', 'emptyTextRef', 'volatileKeyEmptyText']);
  if (f.matches.some((m) => emptyTextModes.has(m))) add({ type: 'matchEmptyText' });
  if (f.lookups.some((l) => TABLE_FORMS[l.table].oneCell)) add({ type: 'oneCellLookup' });

  return ranked
    .map((r, position) => ({ ...r, position }))
    .sort(
      (a, b) =>
        ORDER.indexOf(a.reason.type) - ORDER.indexOf(b.reason.type) ||
        byCodeUnits(a.key, b.key) ||
        a.position - b.position,
    )
    .map((r) => r.reason);
}

// ---------- hand-written message texts (Decision 5) ----------

function listOf(items: readonly string[]): string {
  if (items.length === 1) return items[0] as string;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] as string}`;
}

function volatileClause(functions: readonly string[]): string {
  return `${listOf(functions)}, which ${functions.length === 1 ? 'gives' : 'give'} a different result each time`;
}

function messageOf(reason: CannotTestReason): string {
  switch (reason.type) {
    case 'unparsable':
      return 'This cell has a formula that Coldspot cannot read, so it cannot be tested.';
    case 'arrayFormula':
      return 'This cell is part of an array formula, which Coldspot does not test, so it cannot be tested.';
    case 'unsupportedFunction':
      return `This cell uses ${listOf(reason.functions)}, which Coldspot cannot calculate, so it cannot be tested.`;
    case 'unsupportedViaName':
      return `This cell uses the name ${reason.name}, whose definition uses ${listOf(reason.functions)}, which Coldspot cannot calculate, so it cannot be tested.`;
    case 'externalFile':
      return `This cell refers to ${reason.file === null ? 'another file' : `the file "${reason.file}"`}, which Coldspot does not open, so it cannot be tested.`;
    case 'unusableName':
      return `This cell uses the name ${reason.name}, which Coldspot cannot load, so it cannot be tested.`;
    case 'circularName':
      return `This cell uses the name ${reason.name}, whose chain of names is circular, so it cannot be tested.`;
    case 'unusableViaName':
      return `This cell uses the name ${reason.name}, whose definition uses the name ${listOf(reason.unusable)}, which Coldspot cannot load, so it cannot be tested.`;
    case 'volatile':
      return `This cell uses ${volatileClause(reason.functions)}, so it cannot be tested.`;
    case 'volatileViaName':
      return `This cell uses the name ${reason.name}, whose definition uses ${volatileClause(reason.functions)}, so it cannot be tested.`;
    case 'matchEmptyText':
      return "Coldspot's formula engine can't calculate this lookup's empty-text match type, so this cell is not tested.";
    case 'oneCellLookup':
      return "Coldspot's formula engine can't calculate this lookup, so this cell is not tested.";
    case 'upstream':
      return `This cell depends on ${reason.upstream.sheet}!${reason.upstream.address}, which cannot be tested, so it cannot be tested either.`;
  }
}

// ---------- the workbook ----------

function num(address: string, value: number): CellModel {
  return { address, kind: 'constant', value: { type: 'number', value } };
}
function formula(address: string, text: string, arrayRange?: string): CellModel {
  return arrayRange === undefined
    ? { address, kind: 'formula', formula: text }
    : { address, kind: 'formula', formula: text, arrayRange };
}

// D1 is the formula under test. E1 reads D1, G1 is volatile and reads D1, F1 holds the empty text,
// H9 is empty. `Other!A1` uses the name `Scp`, which a sheet-scoped definition shadows on Sheet1.
function workbook(d1: string, options: { array?: boolean; keys?: number[] } = {}): WorkbookModel {
  const keys = options.keys ?? [1, 2, 3];
  return {
    fileName: 'marks.xlsx',
    date1904: false,
    sheets: [
      {
        name: SHEET,
        visibility: 'visible',
        cells: [
          ...keys.map((v, i) => num(`A${i + 1}`, v)),
          num('B1', 10),
          num('B2', 20),
          num('B3', 30),
          num('C1', 4),
          num('C2', 5),
          num('C3', 6),
          formula('D1', d1, options.array === true ? 'D1:D2' : undefined),
          formula('E1', 'D1*2'),
          formula('F1', '""'),
          formula('G1', 'NOW()+D1'),
        ],
      },
      {
        name: 'Sheet2',
        visibility: 'visible',
        cells: [num('A1', 11), num('B1', 12), num('A2', 13), num('B2', 14), num('A3', 15), num('B3', 16)],
      },
      {
        name: FEATURE_OTHER_SHEET,
        visibility: 'visible',
        cells: [formula('A1', 'Scp+1')],
      },
      {
        name: FEATURE_QUOTED_SHEET,
        visibility: 'visible',
        cells: [num('A1', 1), num('B1', 2), num('A2', 3), num('B2', 4), num('A3', 5), num('B3', 6)],
      },
    ],
    names: FEATURE_NAMES.map((n) => ({ name: n.name, scope: n.scope, reference: n.reference })),
    externalLinks: FEATURE_LINKS.map((l) => ({ index: l.index, file: l.file })),
  };
}

interface Observed {
  findings: Finding[];
  results: CellResult[];
}

const OUTPUTS: readonly { sheet: string; address: string }[] = [
  { sheet: SHEET, address: 'D1' },
  { sheet: SHEET, address: 'D2' },
  { sheet: SHEET, address: 'E1' },
  { sheet: SHEET, address: 'G1' },
  { sheet: FEATURE_OTHER_SHEET, address: 'A1' },
];

// Loads through the facade, so the whole path runs: load, analyze, run.
function observe(model: WorkbookModel): Observed {
  const engines: EngineInstance[] = [];
  const build: EngineBuilder = (sheets, config, names) => {
    const engine = buildEngine(sheets, config, names);
    engines.push(engine);
    return engine;
  };
  try {
    const facade = new FormulaEngine({ build });
    const outcome = facade.load(model);
    if (outcome.status !== 'loaded') throw new Error('expected a loaded workbook');
    const run = facade.run({ inputs: [], outputs: OUTPUTS.map((o) => ({ ...o })) });
    return { findings: outcome.findings, results: run.results };
  } finally {
    for (const engine of engines) engine.destroy();
  }
}

type MarkRow = { reason: CannotTestReason; message: string };

function marksAt(findings: readonly Finding[], sheet: string, address: string): MarkRow[] {
  return findings.flatMap((x) =>
    x.kind === 'cannotTest' && x.cell.sheet === sheet && x.cell.address === address
      ? [{ reason: x.reason, message: x.message }]
      : [],
  );
}

function rowsOf(reasons: readonly CannotTestReason[]): MarkRow[] {
  return reasons.map((reason) => ({ reason, message: messageOf(reason) }));
}

function resultIsMarked(result: CellResult | undefined, reasons: readonly CannotTestReason[]): void {
  if (reasons.length > 0) expect(result).toEqual({ kind: 'cannotTest', reasons });
  else expect(result?.kind).not.toBe('cannotTest');
}

const D1_REF: CannotTestReason = { type: 'upstream', upstream: { sheet: SHEET, address: 'D1' } };

describe('Property 31: cannot-test marks', () => {
  // HyperFormula 3.5.0 throws while it adds a sheet-scoped name that a built OFFSET formula uses
  // (hyperformulaFacts.test.ts pins it). Owner decision "Sheet-scoped names with OFFSET"
  // (2026-11-25, design `load` steps 3 and 5): the loader builds such a cell empty and writes it
  // after the names, so the load succeeds and the generator includes the shape.
  it('loads an OFFSET formula that uses a sheet-scoped name and marks it like any other', () => {
    const facade = new FormulaEngine();
    expect(facade.load(workbook('Scp+OFFSET(A1,1,0)')).status).toBe('loaded');
    const { findings } = observe(workbook('Scp+OFFSET(A1,1,0)'));
    const reasons = marksAt(findings, SHEET, 'D1').map((m) => m.reason);
    expect(reasons.length).toBeGreaterThan(0);
    const run = facade.run({ inputs: [], outputs: [{ sheet: SHEET, address: 'D1' }] });
    expect(run.results).toEqual([{ kind: 'cannotTest', reasons }]);
  });

  // Observed behavior that the reference above relies on, named for what it observes.
  it('reads a reference to another file as unparsable, beside the external-file mark', () => {
    const { findings } = observe(workbook('[1]Sheet1!A1+1'));
    expect(marksAt(findings, SHEET, 'D1').map((m) => m.reason)).toEqual([
      { type: 'unparsable' },
      { type: 'externalFile', file: 'Budget.xlsx' },
    ]);
  });

  // Feature: workbook-import-formula-runner, Property 31: A cell carries one mark for each reason that applies, in the order of 9.2
  it('carries exactly one mark for each planted reason, in the order of 9.2, and none for an unplanted one', () => {
    const newSeen = (): Record<CannotTestReason['type'], number> => ({
      unparsable: 0,
      arrayFormula: 0,
      unsupportedFunction: 0,
      unsupportedViaName: 0,
      externalFile: 0,
      unusableName: 0,
      circularName: 0,
      unusableViaName: 0,
      volatile: 0,
      volatileViaName: 0,
      matchEmptyText: 0,
      oneCellLookup: 0,
      upstream: 0,
    });
    type Extra = {
      severalOfOneRank: number;
      ownAndUpstream: number;
      circularBesideOthers: number;
      refusedInCycle: number;
      empty: number;
      diamond: number;
      plainValue: number;
      selfReference: number;
      intoCycle: number;
      nameInTableExpression: number;
      nameChainToIndex: number;
      scopedNameWithOffset: number;
    };
    const newExtra = (): Extra => ({
      severalOfOneRank: 0,
      ownAndUpstream: 0,
      circularBesideOthers: 0,
      refusedInCycle: 0,
      empty: 0,
      // PR #30 review round 1, should fix 4.
      diamond: 0,
      plainValue: 0,
      selfReference: 0,
      intoCycle: 0,
      nameInTableExpression: 0,
      nameChainToIndex: 0,
      scopedNameWithOffset: 0,
    });
    const seen = newSeen();
    const extra = newExtra();

    // The plan, rendered and loaded. Each cell is checked against the reasons the plan requires.
    const runPlan = (
      features: FormulaFeatures,
      seen: Record<CannotTestReason['type'], number>,
      extra: Extra,
    ): void => {
      {
        const text = renderFormulaFeatures(features);
        const d1 = expectedReasons(features, SHEET, features.array);
        const marked = d1.length > 0;
        const { findings, results } = observe(workbook(text, { array: features.array }));

        // Exactly the planted marks on D1, in order, with the template text.
        expect(marksAt(findings, SHEET, 'D1')).toEqual(rowsOf(d1));

        // A cell that reads D1 is marked as upstream of it, and a volatile cell that reads D1 has
        // its own mark beside it. The other cells carry nothing else.
        expect(marksAt(findings, SHEET, 'E1')).toEqual(rowsOf(marked ? [D1_REF] : []));
        const g1 = expectedReasons({ ...emptyPlan(), volatile: [{ fn: 'NOW', lower: false, wrap: 'bare' }] }, SHEET, false);
        const g1All: CannotTestReason[] = marked ? [...g1, D1_REF] : g1;
        expect(marksAt(findings, SHEET, 'G1')).toEqual(rowsOf(g1All));
        const other = expectedReasons({ ...emptyPlan(), names: [{ name: 'Scp', lower: false }] }, FEATURE_OTHER_SHEET, false);
        expect(marksAt(findings, FEATURE_OTHER_SHEET, 'A1')).toEqual(rowsOf(other));
        expect(marksAt(findings, SHEET, 'D2')).toEqual(rowsOf(features.array ? [{ type: 'arrayFormula' }] : []));

        // No cannotTest Finding on any other cell, and no errorValue Finding on a marked cell.
        const listed = new Set(['D1', 'D2', 'E1', 'G1']);
        for (const x of findings) {
          if (x.kind === 'cannotTest') {
            const known =
              (x.cell.sheet === SHEET && listed.has(x.cell.address)) ||
              (x.cell.sheet === FEATURE_OTHER_SHEET && x.cell.address === 'A1');
            expect(known).toBe(true);
          }
          if (x.kind === 'errorValue') {
            const onMarked =
              (x.cell.sheet === FEATURE_OTHER_SHEET && x.cell.address === 'A1') ||
              (x.cell.sheet === SHEET && x.cell.address === 'G1') ||
              (marked && x.cell.sheet === SHEET && ['D1', 'D2', 'E1'].includes(x.cell.address));
            expect(onMarked).toBe(false);
          }
        }

        // The scenario results carry the same reasons in the same order.
        resultIsMarked(results[0], d1);
        resultIsMarked(results[1], features.array ? [{ type: 'arrayFormula' }] : []);
        resultIsMarked(results[2], marked ? [D1_REF] : []);
        resultIsMarked(results[3], g1All);
        resultIsMarked(results[4], other);

        for (const reason of d1) seen[reason.type] += 1;
        for (const reason of g1All) if (reason.type === 'upstream') seen.upstream += 1;
        if (d1.length === 0) extra.empty += 1;
        const ranks = d1.map((r) => r.type);
        if (ranks.some((t, i) => ranks.indexOf(t) !== i)) extra.severalOfOneRank += 1;
        if (marked) extra.ownAndUpstream += 1;
        if (d1.some((r) => r.type === 'circularName') && d1.length > 1) extra.circularBesideOthers += 1;
        if (
          features.names.some((n) => ['refa', 'refb'].includes(n.name.toLowerCase())) &&
          d1.some((r) => r.type === 'unusableName' || r.type === 'unusableViaName')
        ) {
          extra.refusedInCycle += 1;
        }
        const usesName = (name: string): boolean => features.names.some((n) => n.name.toLowerCase() === name.toLowerCase());
        if (usesName('DiaTop')) extra.diamond += 1;
        if (usesName('Plain')) extra.plainValue += 1;
        if (usesName('Selfie')) extra.selfReference += 1;
        if (usesName('IntoCyc')) extra.intoCycle += 1;
        if (features.lookups.some((l) => l.table === 'nameInIf' || l.table === 'offsetNameInIf')) {
          extra.nameInTableExpression += 1;
        }
        if (features.lookups.some((l) => l.table === 'nameIndexChain')) extra.nameChainToIndex += 1;
        if (usesName('Scp') && /offset\(/i.test(text)) extra.scopedNameWithOffset += 1;
      }
    };
    // Each new shape is run once for certain, beside the random plans (should fix 8).
    const EXAMPLES: [FormulaFeatures][] = [
      [{ ...emptyPlan(), names: [{ name: 'DiaTop', lower: false }] }],
      [{ ...emptyPlan(), names: [{ name: 'Plain', lower: true }] }],
      [{ ...emptyPlan(), names: [{ name: 'Selfie', lower: false }] }],
      [{ ...emptyPlan(), names: [{ name: 'IntoCyc', lower: false }] }],
      [{ ...emptyPlan(), lookups: [{ fn: 'VLOOKUP', lower: false, table: 'nameInIf' }] }],
      [{ ...emptyPlan(), lookups: [{ fn: 'HLOOKUP', lower: true, table: 'offsetNameInIf' }] }],
      [{ ...emptyPlan(), lookups: [{ fn: 'VLOOKUP', lower: false, table: 'nameIndexChain' }] }],
      [{ ...emptyPlan(), names: [{ name: 'Scp', lower: false }], neutral: ['offset(A1,1,0)'] }],
      [{ ...emptyPlan(), names: [{ name: 'Scp', lower: true }], neutral: ['LEN("OFFSET(")'] }],
      [{ ...emptyPlan(), names: [{ name: 'Shad', lower: false }] }],
      [{ ...emptyPlan(), names: [{ name: 'shad', lower: true }, { name: 'VolA', lower: false }] }],
    ];
    fc.assert(
      fc.property(arbFormulaFeatures, (features) => {
        runPlan(features, newSeen(), newExtra());
      }),
      { numRuns: RUNS, examples: EXAMPLES },
    );
    // Coverage floors are counted over the examples and a fixed-seed sample of the same generator,
    // so they do not depend on the run's seed (task 18.3). They run through fast-check, so a failure
    // there is shrunk (PR #31 review round 1, should fix 3).
    for (const [features] of EXAMPLES) runPlan(features, seen, extra);
    runFixedSample(arbFormulaFeatures, Math.max(RUNS, 300), (features) => runPlan(features, seen, extra));
    // The generator reaches every reason, and the cases the property names.
    for (const [type, count] of Object.entries(seen)) expect(count, type).toBeGreaterThan(0);
    for (const [what, count] of Object.entries(extra)) expect(count, what).toBeGreaterThan(0);

    // Negative cases, each over generated variants.
    // OFFSET is never volatile, and a call of it alone carries no mark.
    fc.assert(
      fc.property(
        fc.constantFrom('OFFSET(A1,0,0,1,1)', 'offset(A1,1,0)', 'OFFSET($A$1,0,1)', 'Offset(A1,2,0,1,1)'),
        fc.constantFrom('%', 'IFERROR(%,0)', '1+%', 'SUM(1,%)'),
        (call, wrapper) => {
          const { findings, results } = observe(workbook(wrapper.replace('%', call)));
          expect(marksAt(findings, SHEET, 'D1')).toEqual([]);
          expect(results[0]?.kind).not.toBe('cannotTest');
        },
      ),
      { numRuns: 100 },
    );

    // INDIRECT carries the unsupported-function mark only, never a volatile one.
    fc.assert(
      fc.property(
        fc.constantFrom('INDIRECT("A1")', 'indirect("B1")', 'Indirect("A1")'),
        fc.constantFrom('%', 'IFERROR(%,0)', '1+%', 'IF(TRUE,%,1)'),
        (call, wrapper) => {
          const { findings, results } = observe(workbook(wrapper.replace('%', call)));
          const reason: CannotTestReason = { type: 'unsupportedFunction', functions: ['INDIRECT'] };
          expect(marksAt(findings, SHEET, 'D1')).toEqual(rowsOf([reason]));
          expect(results[0]).toEqual({ kind: 'cannotTest', reasons: [reason] });
        },
      ),
      { numRuns: 100 },
    );

    // MATCH and XLOOKUP over one cell, and VLOOKUP or HLOOKUP over several cells, are never marked.
    fc.assert(
      fc.property(
        fc.constantFrom(
          'MATCH(2,B1,0)',
          'match(2,$B$1,1)',
          'MATCH(2,B1:B1,-1)',
          '_xlfn.XLOOKUP(2,B1,B1)',
          'XLOOKUP(2,$B$1:$B$1,$B$1:$B$1,0,1)',
          'VLOOKUP(2,A1:B3,2,FALSE)',
          'hlookup(2,$A$1:$C$3,2,FALSE)',
          'VLOOKUP(2,Sheet2!A1:B3,2,TRUE)',
          'VLOOKUP(2,A:B,2,0)',
        ),
        (call) => {
          const { findings, results } = observe(workbook(call));
          expect(marksAt(findings, SHEET, 'D1')).toEqual([]);
          expect(results[0]?.kind).not.toBe('cannotTest');
        },
      ),
      { numRuns: 100 },
    );

    // A LOOKUP cell over a range that is not sorted ascending has both a mark and a warning.
    fc.assert(
      fc.property(
        fc.constantFrom([3, 1, 2], [2, 1, 3], [3, 2, 1]),
        fc.constantFrom('LOOKUP(2,$A$1:$A$3,$B$1:$B$3)', 'lookup(2,A1:A3,B1:B3)', 'IFERROR(LOOKUP(2,A1:A3,B1:B3),0)'),
        (keys, call) => {
          const { findings, results } = observe(workbook(call, { keys: [...keys] }));
          const reason: CannotTestReason = { type: 'unsupportedFunction', functions: ['LOOKUP'] };
          expect(marksAt(findings, SHEET, 'D1')).toEqual(rowsOf([reason]));
          expect(results[0]).toEqual({ kind: 'cannotTest', reasons: [reason] });
          const warnings = findings.filter((x) => x.kind === 'lookupWarning' && x.cell.address === 'D1');
          expect(warnings).toHaveLength(1);
          expect(warnings[0]).toMatchObject({ kind: 'lookupWarning', cell: { sheet: SHEET, address: 'D1' }, functions: ['LOOKUP'] });
        },
      ),
      { numRuns: 100 },
    );

    // A refused name inside a cycle gets the 9.10 mark used directly and the 9.14 mark through a
    // definition, and never the 9.15 mark.
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.constantFrom('%', '1+%', 'IFERROR(%,0)'), (useA, lower, wrapper) => {
        const written = (n: string): string => (lower ? n.toLowerCase() : n);
        const text = wrapper.replace('%', written(useA ? 'RefA' : 'RefB'));
        const { findings, results } = observe(workbook(text));
        const expected: CannotTestReason = useA
          ? { type: 'unusableName', name: 'RefA' }
          : { type: 'unusableViaName', name: 'RefB', unusable: ['RefA'] };
        expect(marksAt(findings, SHEET, 'D1')).toEqual(rowsOf([expected]));
        expect(results[0]).toEqual({ kind: 'cannotTest', reasons: [expected] });
        expect(marksAt(findings, SHEET, 'D1').some((m) => m.reason.type === 'circularName')).toBe(false);
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});

function emptyPlan(): FormulaFeatures {
  return {
    unparsable: false,
    array: false,
    unsupported: [],
    volatile: [],
    names: [],
    links: [],
    matches: [],
    lookups: [],
    neutral: [],
    rotation: 0,
  };
}
