/**
 * Feature: rules-check, Property 27: The workbook is unchanged by a Check
 * Validates: Requirements 8.4, 19.6
 *
 * Generator: a small generated workbook with a rule that binds to it (`arbRule`), up to two more
 * rules moved onto the same workbook's sheets, a probe budget of 0 to 40, a narrowing cap of 0 to
 * 40, and a way to end the Check: it runs to the end, it goes stale after a number of rule-currency
 * reads, the port wrapper rejects every run from a chosen run on, or the real engine rejects every
 * run from a chosen run on (PR #64 review round 1, blocking 4). The Check runs through spec 1's real
 * `FormulaEngine` behind the in-process port of task 16.2.
 *
 * Oracle, two parts:
 *  - a full read of every cell of the model, with every member of an array range, as an
 *    empty-assignment run with every cell as an output, before and after each Check. The reads must
 *    give equal results. The run time is not compared;
 *  - a snapshot of the serialized content and the value of every address of a grid that holds the
 *    whole generated sheet, read on the engine instance that the port runs on, before and after each
 *    Check. A formula restored as a constant with the same value fails this part (PR #64 review
 *    round 1, blocking 4).
 * Each case first runs the Check to its end (the pilot), which counts its runs and currency reads.
 * The cut-short Check then picks its cut inside that count, so the chosen interruption is reached,
 * and the test asserts that it was (PR #64 review round 1, blocking 4).
 *
 * Up to two more rules are kept only when they bind, and a rule after the first must send a run
 * in the pilot. A stale cut is placed after the reads made before the first run, so the cut Check
 * sends a request first; when the pilot reads nothing after its first run, the cut may come before
 * any request and that case does not count toward the stale floor (PR #64 review round 2, should
 * fix 6).
 *
 * Limits: this rests on spec 1's restore after each run. Every generated workbook must load in full:
 * a setup error fails the property, and the test asserts that every run loaded one (PR #64 review
 * round 1, should fix 5). It does not prove how a browser Worker behaves. An engine fault in the
 * middle of a run is not injected here.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FormulaEngine } from '../../engine/FormulaEngine';
import { buildEngine } from '../../engine/hyperformulaAdapter';
import type { EngineInstance } from '../../engine/hyperformulaAdapter';
import { formatColumn, parseCellAddress } from '../../model/address';
import type { OutputCell, ScenarioOutcome } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { arbRule } from '../../testing/arbRules';
import type { RuleCase } from '../../testing/arbRules';
import { createInProcessEnginePort } from '../../testing/inProcessEnginePort';
import type { InProcessEnginePort } from '../../testing/inProcessEnginePort';
import { validateBinding } from '../binding/validate';
import { defaultCheckConfig } from '../types';
import type { Rule, RuleSpec } from '../types';
import type { CheckDeps, PortResult, ScenarioPort } from './context';
import { runCheck } from './runCheck';

const RUNS = 100;

// The grid the snapshot reads: every generated cell sits in rows 1 to 10 and columns A to G.
const GRID_ROWS = 12;
const GRID_COLUMNS = 9;

type Ending =
  | { kind: 'full' }
  | { kind: 'stale'; pick: number }
  | { kind: 'reject'; pick: number }
  | { kind: 'engineReject'; pick: number };

// `pick` chooses the cut inside the pilot's count (PR #64 review round 1, blocking 4).
const arbEnding: fc.Arbitrary<Ending> = fc.oneof(
  fc.constant<Ending>({ kind: 'full' }),
  fc.nat({ max: 1000 }).map((pick): Ending => ({ kind: 'stale', pick })),
  fc.nat({ max: 1000 }).map((pick): Ending => ({ kind: 'reject', pick })),
  fc.nat({ max: 1000 }).map((pick): Ending => ({ kind: 'engineReject', pick })),
);

function members(range: string): string[] {
  const [from, to] = range.split(':');
  const a = parseCellAddress(from ?? '');
  const b = parseCellAddress(to ?? from ?? '');
  if (!a.ok || !b.ok) throw new Error(`internal: an array range that does not parse: ${range}`);
  const out: string[] = [];
  for (let row = a.row; row <= b.row; row += 1) {
    for (let column = a.column; column <= b.column; column += 1) out.push(`${formatColumn(column)}${row}`);
  }
  return out;
}

// Every cell of the model, and every member of an array range, not only its anchor (PR #64 review
// round 1, blocking 4).
function allCells(model: WorkbookModel): OutputCell[] {
  const cells: OutputCell[] = [];
  for (const sheet of model.sheets) {
    const seen = new Set<string>();
    const add = (address: string): void => {
      if (seen.has(address)) return;
      seen.add(address);
      cells.push({ sheet: sheet.name, address });
    };
    for (const cell of sheet.cells) {
      add(cell.address);
      if (cell.kind === 'formula' && cell.arrayRange !== undefined) {
        for (const member of members(cell.arrayRange)) add(member);
      }
    }
  }
  return cells;
}

async function readAll(enginePort: InProcessEnginePort, outputs: OutputCell[]): Promise<ScenarioOutcome['results']> {
  const answer = await enginePort.port.run({ inputs: [], outputs });
  if (answer.kind !== 'outcome') throw new Error('internal: the full read was not answered');
  return answer.outcome.results;
}

// The serialized content and value of every grid address on every sheet, read on the engine the
// port runs on (PR #64 review round 1, blocking 4; as in `src/engine/restore.property.test.ts`).
function engineSnapshot(engine: EngineInstance, model: WorkbookModel): unknown[] {
  const out: unknown[] = [];
  for (const sheet of model.sheets) {
    const id = engine.sheetId(sheet.name);
    if (id === undefined) throw new Error('internal: a loaded sheet has no engine id');
    for (let row = 0; row < GRID_ROWS; row += 1) {
      for (let col = 0; col < GRID_COLUMNS; col += 1) {
        const address = { sheet: id, row, col };
        out.push([sheet.name, row, col, engine.cellSerialized(address), engine.cellValue(address)]);
      }
    }
  }
  return out;
}

// Moves a rule built for another generated workbook onto this workbook's sheets. Every generated
// sheet has the same layout, so the moved rule usually binds too; one that does not ends Not_Run,
// which a Check must also leave the workbook alone for (PR #64 review round 1, blocking 4).
function moveSpec(spec: RuleSpec, from: readonly string[], to: readonly string[]): RuleSpec {
  const rename = (name: string): string => {
    const i = Math.max(0, from.indexOf(name));
    return to[i % to.length] ?? name;
  };
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(value)) {
        out[key] = key === 'sheet' && typeof inner === 'string' ? rename(inner) : walk(inner);
      }
      return out;
    }
    return value;
  };
  return walk(spec) as RuleSpec;
}

function sheetNames(c: RuleCase): string[] {
  return c.model.sheets.map((s) => s.name);
}

interface CheckCounts {
  runs: number;
  reads: number;
  wrapperRejections: number;
  engineRejections: number;
  staleReads: number;
  /** Currency reads made before the first run was sent (PR #64 review round 2, should fix 6). */
  readsAtFirstRun: number;
  /** Runs sent while a rule after the first was running (round 2, should fix 6). */
  laterRuleRuns: number;
}

describe('Property 27: The workbook is unchanged by a Check', () => {
  it(
    'a full read of every cell is equal before and after a Check, also when it is cut short',
    async () => {
      let loaded = 0;
      const reached = { stale: 0, reject: 0, engineReject: 0, multiRule: 0 };
      await fc.assert(
        fc.asyncProperty(
          arbRule,
          fc.array(arbRule, { minLength: 1, maxLength: 2 }),
          fc.integer({ min: 0, max: 40 }),
          fc.integer({ min: 0, max: 40 }),
          arbEnding,
          async (main, others, budget, cap, ending) => {
            const { model, index, spec } = main;
            // The engine instance the port runs on, so the snapshot reads the workbook itself.
            let built: EngineInstance | undefined;
            const engine = new FormulaEngine({
              build: (...args: Parameters<typeof buildEngine>): EngineInstance => {
                built = buildEngine(...args);
                return built;
              },
            });
            // A setup error fails the property (PR #64 review round 1, should fix 5).
            const enginePort = await createInProcessEnginePort(model, { engine });
            loaded += 1;
            try {
              const live = built;
              if (live === undefined) throw new Error('internal: the engine instance was not captured');
              const outputs = allCells(model);
              const before = await readAll(enginePort, outputs);
              const snapBefore = engineSnapshot(live, model);

              const names = sheetNames(main);
              // Only moved rules that bind are kept, so each extra rule really runs (round 2,
              // should fix 6).
              const moved = others
                .map((o) => moveSpec(o.spec, sheetNames(o), names))
                .filter((s) => validateBinding(s, index).ok);
              const rules: Rule[] = [
                { id: 1, revision: 1, spec },
                ...moved.map((s, i): Rule => ({ id: i + 2, revision: 1, spec: s })),
              ];

              const runOnce = async (cut: { kind: Ending['kind']; at: number }): Promise<CheckCounts> => {
                const counts: CheckCounts = {
                  runs: 0,
                  reads: 0,
                  wrapperRejections: 0,
                  engineRejections: 0,
                  staleReads: 0,
                  readsAtFirstRun: 0,
                  laterRuleRuns: 0,
                };
                let running = 0;
                const port: ScenarioPort = {
                  run: async (request): Promise<PortResult> => {
                    if (counts.runs === 0) counts.readsAtFirstRun = counts.reads;
                    if (running > 1) counts.laterRuleRuns += 1;
                    counts.runs += 1;
                    if (cut.kind === 'reject' && counts.runs >= cut.at) {
                      counts.wrapperRejections += 1;
                      return { kind: 'rejected', rejection: { code: 'no_workbook' } };
                    }
                    if (cut.kind === 'engineReject' && counts.runs >= cut.at) {
                      // The real engine sees this request and rejects it for the unknown sheet.
                      const answer = await enginePort.port.run({
                        ...request,
                        inputs: [...request.inputs, { sheet: 'No Such Sheet', address: 'A1', value: 1 }],
                      });
                      if (answer.kind === 'rejected') counts.engineRejections += 1;
                      return answer;
                    }
                    return enginePort.port.run(request);
                  },
                };
                const deps: CheckDeps = {
                  port,
                  index,
                  config: { ...defaultCheckConfig, probeBudget: budget, narrowingCap: cap },
                  clock: () => 0,
                  yieldToPage: () => Promise.resolve(),
                  untilNotLoading: () => Promise.resolve(),
                  isLoading: () => false,
                  isCurrent: () => {
                    counts.reads += 1;
                    const current = cut.kind !== 'stale' || counts.reads <= cut.at;
                    if (!current) counts.staleReads += 1;
                    return current;
                  },
                  isCheckCurrent: () => true,
                  report: (event) => {
                    if (event.type === 'ruleStarted') running = event.id;
                  },
                  checkId: 1,
                };
                await runCheck(deps, rules);
                return counts;
              };

              // The pilot: the whole Check, which must leave the workbook as it was.
              const pilot = await runOnce({ kind: 'full', at: 0 });
              expect(await readAll(enginePort, outputs)).toEqual(before);
              expect(engineSnapshot(live, model)).toEqual(snapBefore);
              // A rule after the first really sent a run, not only stood in the list (round 2,
              // should fix 6). Every extra rule binds, so in the pilot it sends its Baseline_Run.
              if (rules.length > 1) {
                expect(pilot.laterRuleRuns).toBeGreaterThan(0);
                reached.multiRule += 1;
              }

              if (ending.kind !== 'full') {
                // The cut lies inside the pilot's count, so it is reached (blocking 4).
                const total = ending.kind === 'stale' ? pilot.reads : pilot.runs;
                expect(total).toBeGreaterThan(0);
                // A stale cut at or after the reads made before the first run, so the cut Check
                // sends a request before it goes stale, when the pilot read again after its first
                // run (PR #64 review round 2, should fix 6).
                const from = pilot.readsAtFirstRun;
                const staleAt = total - 1 >= from && pilot.runs > 0 ? from + (ending.pick % (total - from)) : ending.pick % total;
                const at = ending.kind === 'stale' ? staleAt : 1 + (ending.pick % total);
                const cut = await runOnce({ kind: ending.kind, at });
                if (ending.kind === 'stale') {
                  expect(cut.staleReads).toBeGreaterThan(0);
                  if (staleAt >= from && pilot.runs > 0) {
                    expect(cut.runs).toBeGreaterThan(0);
                    reached.stale += 1;
                  }
                } else if (ending.kind === 'reject') {
                  expect(cut.wrapperRejections).toBeGreaterThan(0);
                  reached.reject += 1;
                } else {
                  expect(cut.engineRejections).toBeGreaterThan(0);
                  reached.engineReject += 1;
                }
              }

              const after = await readAll(enginePort, outputs);
              expect(after).toEqual(before);
              expect(engineSnapshot(live, model)).toEqual(snapBefore);
            } finally {
              enginePort.close();
            }
          },
        ),
        { numRuns: RUNS },
      );
      expect(loaded).toBeGreaterThan(0);
      // Every run loaded a workbook and was exercised (PR #64 review round 1, should fix 5).
      expect(loaded).toBeGreaterThanOrEqual(RUNS);
      // Each way of cutting a Check short was reached, and Checks of several rules ran. Each ending
      // is one of four equal choices, so one is never drawn in 100 runs with chance (3/4)^100,
      // about 3e-13; the measured miss rates are in the PR #64 round 2 notes (should fix 6).
      expect(reached.stale).toBeGreaterThan(0);
      expect(reached.reject).toBeGreaterThan(0);
      expect(reached.engineReject).toBeGreaterThan(0);
      expect(reached.multiRule).toBeGreaterThan(0);
    },
    300_000,
  );
});
