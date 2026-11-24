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

// Reference distance: fewest cell-to-cell edges (through at least one edge) from `start` to
// every cell it reaches, by repeated relaxation (no queue). Ranges and names in the middle of
// a path cost no edge, as in the caller's `dependentsOf`.
function distancesFrom(
  start: CellKey,
  dependents: ReadonlyMap<string, readonly string[]>,
): Map<CellKey, number> {
  const dist = new Map<CellKey, number>();
  for (const d of cellDependentsOf(start, dependents)) dist.set(d, 1);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [cell, steps] of [...dist]) {
      for (const d of cellDependentsOf(cell, dependents)) {
        const known = dist.get(d);
        if (known === undefined || known > steps + 1) {
          dist.set(d, steps + 1);
          changed = true;
        }
      }
    }
  }
  return dist;
}

function checkStructure(s: Structure): void {
  const result = propagateMarks(s.roots, (c) => cellDependentsOf(c, s.dependents));
  const rootSet = new Set(s.roots);
  const expected = new Set<CellKey>();
  const reach = new Map<CellKey, Set<string>>();
  const dist = new Map<CellKey, Map<CellKey, number>>();
  for (const r of s.roots) {
    reach.set(r, reachableFrom(r, s.dependents));
    dist.set(r, distancesFrom(r, s.dependents));
  }
  // PR #22 review round 1, blocking 1: a root that reaches itself is expected too.
  for (const cell of s.cells) {
    for (const r of s.roots) {
      if (reach.get(r)?.has(cell)) expected.add(cell);
    }
  }
  expect(new Set(result.keys())).toEqual(expected);
  for (const [cell, upstream] of result) {
    expect(rootSet.has(upstream)).toBe(true);
    expect(reach.get(upstream)?.has(cell)).toBe(true);
    // PR #22 review round 1, blocking 2: the named root is the nearest. Ties go to the root
    // listed first, and a root counts like any other root, including the cell itself.
    let best: CellKey | undefined;
    let bestSteps = Infinity;
    for (const r of s.roots) {
      const steps = dist.get(r)?.get(cell);
      if (steps !== undefined && steps < bestSteps) {
        best = r;
        bestSteps = steps;
      }
    }
    expect(upstream).toBe(best);
  }
}

describe('mark propagation (labeled regression)', () => {
  // Found while writing Property 17: a root X in a loop with Y, and another root R that
  // reads Y. X is reachable from R (R -> Y -> X), so X needs an upstream even if X is
  // listed before R.
  // Note: the expectation changed in review round 1 because the self-exclusion reading was
  // dropped (a cell is never its own upstream). Old: result.get('X') is 'R'. New: 'X'. Under
  // the spec X reaches itself in 2 edges (X -> Y -> X) and R reaches X in 2 edges (R -> Y -> X),
  // and X is listed first, so X names X.
  it('gives a root in a loop an upstream when another root reaches it', () => {
    const dependents = new Map<string, readonly string[]>([
      ['X', ['Y']],
      ['Y', ['X']],
      ['R', ['Y']],
    ]);
    const result = propagateMarks(['X', 'R'], (c) => dependents.get(c) ?? []);
    expect(result.get('X')).toBe('X');
    expect(result.get('Y')).toBe('X');
  });
});

describe('mark propagation (property)', () => {
  // Feature: workbook-import-formula-runner, Property 17: Propagation equals reachability
  it('Property 17: Propagation equals reachability', () => {
    // Sparse and dense structures, with ranges and names in the middle of paths. A root that
    // reaches itself through at least one edge is expected, and names itself or a nearer root.
    fc.assert(fc.property(arbStructure(12), checkStructure), { numRuns: 300 });
    fc.assert(fc.property(arbStructure(40), checkStructure), { numRuns: 300 });
  });
});
