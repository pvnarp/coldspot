/**
 * Feature: rules-check, Property 13: Resort arrangements are permutations of rows
 * Validates: Requirements 7.8, 8.6
 *
 * The oracles are written here and do not import the code under test: a row multiset comparison,
 * and a separately written stable sort (numbers before text before booleans, text compared
 * without letter case, ties keep load order). Limit: the generated text values are plain ASCII
 * letters, so the oracle's lower-case code point comparison agrees with the engine's text order.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ResolvedBinding, Scenario, Slot } from '../types';
import { probeStream, toRequest } from './plan';

type Cell = number | string | boolean;

const arbCell: fc.Arbitrary<Cell> = fc.constantFrom<Cell>(0, 1, 2, 'a', 'A', 'b', true, false);

interface Block {
  rows: number;
  cols: number;
  loads: Cell[];
}

// Few distinct rows, so many rows are equal. Both the column count and the row pool are small.
const arbBlock: fc.Arbitrary<Block> = fc
  .record({ rows: fc.integer({ min: 2, max: 8 }), cols: fc.integer({ min: 1, max: 3 }) })
  .chain(({ rows, cols }) =>
    fc
      .array(fc.array(arbCell, { minLength: cols, maxLength: cols }), { minLength: 1, maxLength: 3 })
      .chain((pool) =>
        fc.array(fc.nat({ max: pool.length - 1 }), { minLength: rows, maxLength: rows }).map((picks) => ({
          rows,
          cols,
          loads: picks.flatMap((p) => pool[p] as Cell[]),
        })),
      ),
  );

function typedBinding(block: Block): ResolvedBinding {
  const cells = block.loads.map((_v, i) => ({
    sheet: 'Sheet1',
    address: `${String.fromCharCode(65 + (i % block.cols))}${Math.floor(i / block.cols) + 1}`,
  }));
  return {
    kind: 'resort',
    watched: { sheet: 'Sheet1', address: 'H1' },
    block: {
      sheet: 'Sheet1',
      topLeft: 'A1',
      bottomRight: cells[cells.length - 1]?.address ?? 'A1',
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

function rowKeys(rows: readonly Cell[][]): string[] {
  return rows.map((r) => JSON.stringify(r)).sort();
}

function flatKey(flat: readonly Slot[]): string {
  return JSON.stringify(flat);
}

describe('Property 13: Resort arrangements are permutations of rows', () => {
  it('every probe is a row permutation, assigns only block constants, and never repeats or equals the load', () => {
    fc.assert(
      fc.property(arbBlock, (block) => {
        const binding = typedBinding(block);
        if (binding.kind !== 'resort') throw new Error('expected a resort binding');
        const loadRows = rowKeys(rowsOf(block.loads, block.cols));
        const blockAddresses = new Set(binding.block.cells.map((c) => `${c.sheet}!${c.address}`));
        const seen = new Set<string>([flatKey(block.loads)]);
        const probes = Array.from(probeStream(binding, 300));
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
          const keys = request.inputs.map((a) => `${a.sheet}!${a.address}`);
          expect(new Set(keys).size).toBe(keys.length);
          const applied = block.loads.slice();
          for (const a of request.inputs) {
            expect(blockAddresses.has(`${a.sheet}!${a.address}`)).toBe(true);
            const i = binding.block.cells.findIndex((c) => c.sheet === a.sheet && c.address === a.address);
            applied[i] = a.value as Cell;
          }
          expect(applied).toEqual(flat);
        }
        // The watched cell is a formula cell outside the block and is never assigned.
        for (const probe of probes) {
          const request = toRequest(binding, probe, [binding.watched]);
          expect(request.inputs.some((a) => a.address === binding.watched.address)).toBe(false);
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
