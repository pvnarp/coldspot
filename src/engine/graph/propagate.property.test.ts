import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { CellKey } from './cycles';
import { propagateMarks } from './propagate';

// Run through Vitest in the container (headless session), not in the Kiro IDE.

// Cell keys include spaces, an apostrophe and non-ASCII text on purpose.
const CELL_POOL: readonly CellKey[] = [
  'Sheet1!A1',
  'Sheet1!B2',
  'Sheet1!C3',
  'My Sheet!A1',
  "O'Neil!D4",
  '\u00dcn\u00efcode!E5',
  '\u00c9t\u00e9!F6',
  'Sheet1!G7',
  'Sheet1!H8',
  'Sheet1!I9',
];

interface Structure {
  readonly cells: readonly CellKey[];
  // Edges of the full dependency graph: a node and the nodes that read it. Nodes whose name
  // starts with "range:" or "name:" stand for ranges and defined names, never for cells.
  readonly dependents: ReadonlyMap<string, readonly string[]>;
  readonly roots: readonly CellKey[];
}

function isIntermediate(node: string): boolean {
  return node.startsWith('range:') || node.startsWith('name:');
}

function arbStructure(maxEdges: number): fc.Arbitrary<Structure> {
  return fc
    .record({
      cellCount: fc.integer({ min: 1, max: CELL_POOL.length }),
      middleCount: fc.integer({ min: 0, max: 4 }),
    })
    .chain(({ cellCount, middleCount }) => {
      const cells = CELL_POOL.slice(0, cellCount);
      const middles: string[] = [];
      for (let i = 0; i < middleCount; i++) {
        middles.push(i % 2 === 0 ? `range:${i}` : `name:Nm${i}`);
      }
      const all: readonly string[] = [...cells, ...middles];
      const index = fc.integer({ min: 0, max: all.length - 1 });
      return fc.record({
        edges: fc.array(fc.tuple(index, index), { maxLength: maxEdges }),
        rootFlags: fc.array(fc.boolean(), { minLength: cells.length, maxLength: cells.length }),
        rootOrder: fc.shuffledSubarray([...cells], { minLength: 0 }),
      }).map(({ edges, rootFlags, rootOrder }) => {
        const dependents = new Map<string, string[]>();
        for (const [from, to] of edges) {
          const fromNode = all[from] as string;
          const list = dependents.get(fromNode) ?? [];
          list.push(all[to] as string);
          dependents.set(fromNode, list);
        }
        const flagged = new Set(cells.filter((_, i) => rootFlags[i]));
        // Roots are the flagged cells, listed in the generated shuffled order.
        const roots = rootOrder.filter((c) => flagged.has(c));
        return { cells, dependents, roots };
      });
    });
}

// Reference: plain reachability over the full graph, by repeated edge relaxation to a fixed
// point (no queue, no origin tracking). Returns every node reachable from `start` through at
// least one edge.
function reachableFrom(start: string, dependents: ReadonlyMap<string, readonly string[]>): Set<string> {
  const reached = new Set<string>(dependents.get(start) ?? []);
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of [...reached]) {
      for (const next of dependents.get(node) ?? []) {
        if (!reached.has(next)) {
          reached.add(next);
          changed = true;
        }
      }
    }
  }
  return reached;
}

// The caller's `dependentsOf`: the cells that read `cell`, ranges and names resolved to cells.
function cellDependentsOf(
  cell: CellKey,
  dependents: ReadonlyMap<string, readonly string[]>,
): CellKey[] {
  const out: CellKey[] = [];
  const seen = new Set<string>();
  const stack: string[] = [...(dependents.get(cell) ?? [])];
  while (stack.length > 0) {
    const node = stack.pop() as string;
    if (seen.has(node)) continue;
    seen.add(node);
    if (isIntermediate(node)) stack.push(...(dependents.get(node) ?? []));
    else out.push(node);
  }
  return out;
}

function checkStructure(s: Structure): void {
  const result = propagateMarks(s.roots, (c) => cellDependentsOf(c, s.dependents));
  const rootSet = new Set(s.roots);
  const expected = new Set<CellKey>();
  const reach = new Map<CellKey, Set<string>>();
  for (const r of s.roots) reach.set(r, reachableFrom(r, s.dependents));
  for (const cell of s.cells) {
    for (const r of s.roots) {
      if (r !== cell && reach.get(r)?.has(cell)) expected.add(cell);
    }
  }
  expect(new Set(result.keys())).toEqual(expected);
  for (const [cell, upstream] of result) {
    expect(rootSet.has(upstream)).toBe(true);
    expect(upstream).not.toBe(cell);
    expect(reach.get(upstream)?.has(cell)).toBe(true);
  }
}

describe('mark propagation (labeled regression)', () => {
  // Found while writing Property 17: a root X in a loop with Y, and another root R that
  // reads Y. X is reachable from R (R -> Y -> X), so X needs an upstream even if X is
  // listed before R.
  it('gives a root in a loop an upstream when another root reaches it', () => {
    const dependents = new Map<string, readonly string[]>([
      ['X', ['Y']],
      ['Y', ['X']],
      ['R', ['Y']],
    ]);
    const result = propagateMarks(['X', 'R'], (c) => dependents.get(c) ?? []);
    expect(result.get('X')).toBe('R');
  });
});

describe('mark propagation (property)', () => {
  // Feature: workbook-import-formula-runner, Property 17: Propagation equals reachability
  it('Property 17: Propagation equals reachability', () => {
    // Sparse and dense structures, with ranges and names in the middle of paths. A root that
    // is reached only from itself (a self loop) has no other marked cell upstream, so it is
    // not expected; a root reached from another root is expected.
    fc.assert(fc.property(arbStructure(12), checkStructure), { numRuns: 300 });
    fc.assert(fc.property(arbStructure(40), checkStructure), { numRuns: 300 });
  });
});
