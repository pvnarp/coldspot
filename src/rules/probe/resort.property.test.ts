/**
 * Feature: rules-check, Property 13: Resort arrangements are permutations of rows
 * Validates: Requirements 7.8, 8.6
 *
 * The oracles are written here and do not import the code under test: a row multiset comparison,
 * and a separately written stable sort (numbers before text before booleans, text compared
 * without letter case by toLowerCase and UTF-16 code units, ties keep load order), and an
 * independent multinomial count of distinct arrangements.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ResolvedBinding, Scenario, Slot } from '../types';
import { probeStream, toRequest } from './plan';

type Cell = number | string | boolean;

// Numbers that sort differently as text, and text that differs in letter case beyond ASCII (PR #58
// review round 1, should fix 4).
const arbCell: fc.Arbitrary<Cell> = fc.constantFrom<Cell>(0, 1, 2, 10, -1, 2.5, 'a', 'A', 'b', '\u00e9', '\u00c9', 'Z', true, false);

interface Block {
  rows: number;
  cols: number;
  loads: Cell[];
  /** Where the block is: its sheet and its top-left column and row (0 based). */
  sheet: string;
  left: number;
  top: number;
}

// Mostly few distinct rows, so many rows are equal; sometimes up to eight, so the space can pass
// ENUM_LIMIT and be drawn (PR #58 review round 1, blocking 4). The block sits on 'Data' or
// 'Sheet1' at an offset, so a wrong sheet or address shows (should fix 5).
const arbPooledBlock: fc.Arbitrary<Block> = fc
  .record({
    rows: fc.integer({ min: 2, max: 8 }),
    cols: fc.integer({ min: 1, max: 3 }),
    pool: fc.oneof(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 4, max: 8 })),
    sheet: fc.constantFrom('Data', 'Sheet1'),
    left: fc.integer({ min: 0, max: 3 }),
    top: fc.integer({ min: 0, max: 5 }),
  })
  .chain(({ rows, cols, pool: poolSize, sheet, left, top }) =>
    fc
      .array(fc.array(arbCell, { minLength: cols, maxLength: cols }), { minLength: 1, maxLength: poolSize })
      .chain((pool) =>
        fc.array(fc.nat({ max: pool.length - 1 }), { minLength: rows, maxLength: rows }).map((picks) => ({
          rows,
          cols,
          loads: picks.flatMap((p) => pool[p] as Cell[]),
          sheet,
          left,
          top,
        })),
      ),
  );

const address = (column: number, row: number): string => `${String.fromCharCode(65 + column)}${String(row + 1)}`;

// The watched formula cell is on Sheet1 at the block's top-left address when the block is on
// 'Data', so only the sheet tells them apart; otherwise it is at H1.
// Seven or eight distinct rows: 5,040 or more arrangements, past ENUM_LIMIT, so the stream draws
// (PR #58 review round 1, blocking 4).
const arbWideBlock: fc.Arbitrary<Block> = fc
  .record({
    rows: fc.integer({ min: 7, max: 8 }),
    sheet: fc.constantFrom('Data', 'Sheet1'),
    left: fc.integer({ min: 0, max: 3 }),
    top: fc.integer({ min: 0, max: 5 }),
  })
  .chain(({ rows, sheet, left, top }) =>
    fc
      .uniqueArray(fc.oneof(fc.integer({ min: -50, max: 50 }), fc.constantFrom<Cell>('a', 'b', '\u00e9', true)), {
        minLength: rows,
        maxLength: rows,
      })
      .map((loads): Block => ({ rows, cols: 1, loads, sheet, left, top })),
  );

const arbBlock: fc.Arbitrary<Block> = fc.oneof(arbPooledBlock, arbPooledBlock, arbWideBlock);

function typedBinding(block: Block): ResolvedBinding {
  const cells = block.loads.map((_v, i) => ({
    sheet: block.sheet,
    address: address(block.left + (i % block.cols), block.top + Math.floor(i / block.cols)),
  }));
  return {
    kind: 'resort',
    watched: { sheet: 'Sheet1', address: block.sheet === 'Data' ? address(block.left, block.top) : 'H1' },
    block: {
      sheet: block.sheet,
      topLeft: address(block.left, block.top),
      bottomRight: cells[cells.length - 1]?.address ?? address(block.left, block.top),
      rows: block.rows,
      cols: block.cols,
      cells,
      loads: block.loads.map((value) =>
        typeof value === 'number'
          ? { type: 'number' as const, value }
          : typeof value === 'string'
            ? { type: 'text' as const, value }
            : { type: 'boolean' as const, value },
      ),
    },
  };
}

function rank(v: Cell): number {
  return typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
}

function oracleCompare(a: Cell, b: Cell): number {
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'string' && typeof b === 'string') {
    const x = a.toLowerCase();
    const y = b.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return Number(a) - Number(b);
}

function rowsOf(flat: readonly Cell[], cols: number): Cell[][] {
  const out: Cell[][] = [];
  for (let i = 0; i < flat.length; i += cols) out.push(flat.slice(i, i + cols));
  return out;
}

/** Stable insertion sort of rows by the first column, written apart from the code under test. */
function stableSort(rows: Cell[][], sign: 1 | -1): Cell[][] {
  const out: Cell[][] = [];
  for (const row of rows) {
    let at = out.length;
    // Walk left past rows that sort strictly after this one, so equal rows keep load order.
    while (at > 0 && sign * oracleCompare((out[at - 1] as Cell[])[0] as Cell, row[0] as Cell) > 0) at -= 1;
    out.splice(at, 0, row);
  }
  return out;
}

// m! / (c1! c2! ...) over classes of equal rows: the number of distinct arrangements.
function arrangements(rows: readonly Cell[][]): bigint {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(JSON.stringify(row), (counts.get(JSON.stringify(row)) ?? 0) + 1);
  const factorial = (n: number): bigint => (n <= 1 ? 1n : BigInt(n) * factorial(n - 1));
  let out = factorial(rows.length);
  for (const c of counts.values()) out /= factorial(c);
  return out;
}

const ENUM_LIMIT = 4000n;
const cellKey = (c: { sheet: string; address: string }): string => `${c.sheet}!${c.address}`;

function rowKeys(rows: readonly Cell[][]): string[] {
  return rows.map((r) => JSON.stringify(r)).sort();
}

function flatKey(flat: readonly Slot[]): string {
  return JSON.stringify(flat);
}

describe('Property 13: Resort arrangements are permutations of rows', () => {
  it('every probe is a row permutation, assigns only block constants, and never repeats or equals the load', () => {
    fc.assert(
      fc.property(arbBlock, fc.integer({ min: 1, max: 700 }), (block, budget) => {
        const binding = typedBinding(block);
        if (binding.kind !== 'resort') throw new Error('expected a resort binding');
        const loadRows = rowKeys(rowsOf(block.loads, block.cols));
        const blockAddresses = new Set(binding.block.cells.map(cellKey));
        const seen = new Set<string>([flatKey(block.loads)]);
        const probes = Array.from(probeStream(binding, budget));
        // Every changed arrangement is tried once while the budget lasts: exactly so for a listed
        // space, and in practice so for a drawn one far larger than the draw cap needs (PR #58
        // review round 1, blocking 4).
        const changed = arrangements(rowsOf(block.loads, block.cols)) - 1n;
        const want = changed < BigInt(budget) ? changed : BigInt(budget);
        if (changed + 1n <= ENUM_LIMIT || changed >= 4n * BigInt(budget)) expect(BigInt(probes.length)).toBe(want);
        else expect(probes.length).toBeLessThanOrEqual(budget);
        for (const probe of probes) {
          const scenario = probe as Scenario;
          const flat = scenario.slots as Cell[];
          // A permutation of rows: the multiset of rows is the load one, and each row stays whole.
          expect(rowKeys(rowsOf(flat, block.cols))).toEqual(loadRows);
          // No repeat and not the load arrangement.
          const key = flatKey(flat);
          expect(seen.has(key)).toBe(false);
          seen.add(key);
          // Assignments touch only block cells, once each, and rebuild exactly this arrangement.
          const request = toRequest(binding, scenario, [binding.watched]);
          const keys = request.inputs.map(cellKey);
          expect(new Set(keys).size).toBe(keys.length);
          const applied = block.loads.slice();
          for (const a of request.inputs) {
            expect(blockAddresses.has(cellKey(a))).toBe(true);
            const i = binding.block.cells.findIndex((c) => c.sheet === a.sheet && c.address === a.address);
            applied[i] = a.value as Cell;
          }
          expect(applied).toEqual(flat);
          // Exactly the cells whose value changed are assigned, by full cell identity (PR #58
          // review round 1, should fix 5).
          const wanted = binding.block.cells
            .map((c, i) => ({ key: cellKey(c), value: flat[i] }))
            .filter((_c, i) => flat[i] !== block.loads[i]);
          expect(request.inputs.map((a) => ({ key: cellKey(a), value: a.value }))).toEqual(wanted);
          // The watched formula cell, on Sheet1, is never assigned.
          expect(keys).not.toContain(cellKey(binding.watched));
        }
      }),
      { numRuns: 200 },
    );
  });

  it('starts with reversed, ascending and descending arrangements, skipping load and repeats', () => {
    fc.assert(
      fc.property(arbBlock, (block) => {
        const binding = typedBinding(block);
        const rows = rowsOf(block.loads, block.cols);
        const expected: string[] = [];
        const seen = new Set<string>([flatKey(block.loads)]);
        for (const arrangement of [rows.slice().reverse(), stableSort(rows, 1), stableSort(rows, -1)]) {
          const key = flatKey(arrangement.flat());
          if (seen.has(key)) continue;
          seen.add(key);
          expected.push(key);
        }
        const got = Array.from(probeStream(binding, 300)).map((p) => flatKey((p as Scenario).slots));
        expect(got.slice(0, expected.length)).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });
});
