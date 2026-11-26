/**
 * Feature: rules-check, Property 14: Every run is a well-formed Scenario_Run
 * Validates: Requirements 8.1, 8.2, 8.3
 *
 * The oracle is the request log of a port written in this file. The port answers each run from a
 * generated list of results (numbers, error values, text, cannot-test), cycling by run number, and
 * rejects one generated run in about a third of the cases, so the checks cover rules that hold,
 * rules that break and go on to narrowing, rules that cannot be tested and rules that end on a
 * rejection. The watched cells are read here from the rule spec itself, not from the binding the
 * code under test resolves: the Watched_Cell, or the Total_Cell then every cell of each Row_Cell
 * range in rule order, row by row and left to right (Rule_Cell_Order). The Sort_Block's load
 * values are read from the workbook model (PR #60 review round 1, should fix 7).
 *
 * Checks, for every request of one rule:
 * - the first request has an empty assignment list and the watched cells as outputs;
 * - every request has the watched cells, in that order, as outputs;
 * - every request has at most one assignment per cell, compared by sheet name without letter case
 *   and by address without `$` and letter case, so A1 and $A$1 are one cell;
 * - every number assigned is finite, and for every kind except the Resort_Pattern every assigned
 *   value is a number;
 * - for the Resort_Pattern, every assignment is to a cell of the Sort_Block, and the block's rows,
 *   with the assignments applied, are the block's own rows of load constants in some order
 *   (Requirement 8, criteria 2 and 6), so no value from outside the block can appear;
 * - the controller reaches the engine through `ScenarioPort.run` only (`CheckDeps` offers nothing
 *   else, and the test gives it nothing else).
 *
 * Limits: the test runs `checkRule` through a double port, not the real engine. "Uses
 * ScenarioPort.run only" is held by the shape of `CheckDeps`, not by a scan of the source. The
 * range reader here handles the plain `A1` and `A1:B2` forms that the generators write.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ErrorCode } from '../../model/findings';
import type { CellResult, ScalarValue, ScenarioRequest } from '../../model/results';
import type { WorkbookModel } from '../../model/workbook';
import { arbRule } from '../../testing/arbRules';
import { validateBinding } from '../binding/validate';
import type { CellIndex } from '../cellIndex';
import type { CheckConfig, Rule, RuleSpec } from '../types';
import { checkRule } from './checkRule';
import type { CheckDeps, PortResult, ScenarioPort } from './context';

const RUNS = 200;

/** A port that logs every request, answers from a list cycling by run number, and may reject one run. */
class ListPort implements ScenarioPort {
  readonly log: ScenarioRequest[] = [];
  private readonly answers: readonly CellResult[];
  /** The run (counted from 1) that is rejected; 0 means none. */
  private readonly rejectAt: number;

  constructor(answers: readonly CellResult[], rejectAt: number) {
    this.answers = answers;
    this.rejectAt = rejectAt;
  }

  run(request: ScenarioRequest): Promise<PortResult> {
    this.log.push(structuredClone(request));
    if (this.log.length === this.rejectAt) {
      return Promise.resolve({ kind: 'rejected', rejection: { code: 'no_workbook' } });
    }
    const run = this.log.length - 1;
    const results = request.outputs.map((_o, i): CellResult => {
      const answer = this.answers[(run + i) % this.answers.length];
      return answer === undefined ? { kind: 'value', value: 0 } : structuredClone(answer);
    });
    return Promise.resolve({ kind: 'outcome', outcome: { results, runDurationMs: 0 } });
  }
}

function depsFor(port: ScenarioPort, index: CellIndex, config: CheckConfig): CheckDeps {
  return {
    port,
    index,
    config,
    clock: () => 0,
    yieldToPage: () => Promise.resolve(),
    untilNotLoading: () => Promise.resolve(),
    isLoading: () => false,
    isCurrent: () => true,
    isCheckCurrent: () => true,
    report: () => undefined,
    checkId: 1,
  };
}

const ruleOf = (spec: RuleSpec): Rule => ({ id: 1, revision: 1, spec });

/** One cell, keyed without letter case in the sheet name and without `$` or letter case in the address. */
function cellKey(sheet: string, address: string): string {
  return `${sheet.toLowerCase()}\u0000${address.replace(/\$/g, '').toUpperCase()}`;
}

function columnNumber(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function columnLetters(n: number): string {
  let s = '';
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s;
  return s;
}

/** The cells of `A1` or `A1:B2`, row by row and left to right, as canonical addresses. */
function cellsOfRange(range: string): string[][] {
  const corner = (text: string): { column: number; row: number } => {
    const m = /^\$?([A-Za-z]+)\$?(\d+)$/.exec(text);
    if (m === null) throw new Error(`the test reads no range ${range}`);
    return { column: columnNumber((m[1] ?? '').toUpperCase()), row: Number(m[2]) };
  };
  const [first, second] = range.split(':');
  const a = corner(first ?? '');
  const b = second === undefined ? a : corner(second);
  const rows: string[][] = [];
  for (let row = a.row; row <= b.row; row += 1) {
    const line: string[] = [];
    for (let column = a.column; column <= b.column; column += 1) line.push(`${columnLetters(column)}${String(row)}`);
    rows.push(line);
  }
  return rows;
}

/** The watched cells, read here from the rule spec: the Watched_Cell, or the Total_Cell then the Row_Cells. */
function expectedOutputs(spec: RuleSpec): { sheet: string; address: string }[] {
  const canonical = (sheet: string, address: string): { sheet: string; address: string } => ({
    sheet,
    address: address.replace(/\$/g, '').toUpperCase(),
  });
  if (spec.kind !== 'totals') return [canonical(spec.watched.sheet, spec.watched.address)];
  const rows = spec.rows.flatMap((r) => cellsOfRange(r.range).flat().map((address) => canonical(r.sheet, address)));
  return [canonical(spec.total.sheet, spec.total.address), ...rows];
}

/** The load value of a constant cell of the model, or null when the cell is empty. */
function loadOf(model: WorkbookModel, sheet: string, address: string): ScalarValue {
  const s = model.sheets.find((x) => x.name.toLowerCase() === sheet.toLowerCase());
  const cell = s?.cells.find((c) => c.address === address);
  if (cell === undefined) return null;
  if (cell.kind !== 'constant') throw new Error(`the Sort_Block cell ${address} is a formula`);
  if (cell.value.type === 'error') throw new Error(`the Sort_Block cell ${address} is an error`);
  return cell.value.value;
}

/**
 * For a Resort rule, checks that every assignment is to a Sort_Block cell and that the block's rows
 * with the assignments applied are its rows of load constants in some order.
 */
function expectRowsPermuted(model: WorkbookModel, spec: Extract<RuleSpec, { pattern: 'resort' }>, request: ScenarioRequest): void {
  const { sheet, range } = spec.sortBlock;
  const grid = cellsOfRange(range);
  const inBlock = new Set(grid.flat().map((address) => cellKey(sheet, address)));
  for (const a of request.inputs) expect(inBlock.has(cellKey(a.sheet, a.address))).toBe(true);
  const valueAt = (address: string): ScalarValue => {
    const a = request.inputs.find((x) => cellKey(x.sheet, x.address) === cellKey(sheet, address));
    return a === undefined ? loadOf(model, sheet, address) : a.value;
  };
  const rowText = (values: ScalarValue[]): string => JSON.stringify(values.map((v) => [typeof v, v]));
  const loaded = grid.map((line) => rowText(line.map((address) => loadOf(model, sheet, address)))).sort();
  const moved = grid.map((line) => rowText(line.map(valueAt))).sort();
  expect(moved).toEqual(loaded);
}

const arbErrorCode: fc.Arbitrary<ErrorCode> = fc.constantFrom<ErrorCode>('#DIV/0!', '#VALUE!', '#N/A');

const arbAnswer: fc.Arbitrary<CellResult> = fc.oneof(
  { weight: 6, arbitrary: fc.integer({ min: -50, max: 50 }).map((value): CellResult => ({ kind: 'value', value })) },
  { weight: 1, arbitrary: arbErrorCode.map((code): CellResult => ({ kind: 'error', code })) },
  { weight: 1, arbitrary: fc.constant<CellResult>({ kind: 'value', value: 'text' }) },
  { weight: 1, arbitrary: fc.constant<CellResult>({ kind: 'value', value: null }) },
  {
    weight: 1,
    arbitrary: fc.constant<CellResult>({ kind: 'cannotTest', reasons: [{ type: 'unparsable' }] }),
  },
);

const arbAnswers = fc.array(arbAnswer, { minLength: 1, maxLength: 8 });
const arbBudget = fc.integer({ min: 0, max: 30 });
const arbRejectAt = fc.oneof({ weight: 2, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 12 }) });

describe('Property 14: Every run is a well-formed Scenario_Run', () => {
  it('the first run is empty over the watched cells, and every run has one assignment per cell with finite numbers', async () => {
    let rejected = 0;
    await fc.assert(
      fc.asyncProperty(arbRule, arbAnswers, arbBudget, arbBudget, arbRejectAt, async ({ model, index, spec }, answers, budget, cap, rejectAt) => {
        // The binding is validated only to be sure the generator gave a valid rule; nothing below
        // reads it (should fix 7).
        if (!validateBinding(spec, index).ok) throw new Error('arbRule gave a rule that does not validate');
        const port = new ListPort(answers, rejectAt);
        const result = await checkRule(depsFor(port, index, { probeBudget: budget, narrowingCap: cap }), ruleOf(spec));
        if (result === 'stale' || result === 'engineFailed') throw new Error(`unexpected ${result}`);

        const log = port.log;
        expect(log.length).toBeGreaterThanOrEqual(1);

        if (rejectAt !== 0 && log.length >= rejectAt) {
          rejected += 1;
          expect(log).toHaveLength(rejectAt);
          expect(result.notRun?.rejection).toEqual({ code: 'no_workbook' });
        }

        const outputs = expectedOutputs(spec);
        expect(log[0]?.inputs).toEqual([]);
        expect(log[0]?.outputs).toEqual(outputs);

        log.forEach((request) => {
          expect(request.outputs).toEqual(outputs);

          const cells = request.inputs.map((a) => cellKey(a.sheet, a.address));
          expect(new Set(cells).size).toBe(cells.length);

          const resort = spec.kind === 'unchanged' && spec.pattern === 'resort';
          for (const a of request.inputs) {
            if (typeof a.value === 'number') expect(Number.isFinite(a.value)).toBe(true);
            if (!resort) expect(typeof a.value).toBe('number');
          }
          if (spec.kind === 'unchanged' && spec.pattern === 'resort') expectRowsPermuted(model, spec, request);
        });
      }),
      { numRuns: RUNS },
    );
    // Some cases really ended on a rejection, so the header's claim is exercised.
    expect(rejected).toBeGreaterThan(0);
  });
});
