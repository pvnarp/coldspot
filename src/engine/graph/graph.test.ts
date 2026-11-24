import { describe, expect, it } from 'vitest';
import { findCycles, type CellEdges, type CellKey } from './cycles';
import { propagateMarks } from './propagate';

function edgeMap(pairs: readonly [CellKey, CellKey][]): CellEdges {
  const map = new Map<CellKey, CellKey[]>();
  for (const [from, to] of pairs) {
    const list = map.get(from) ?? [];
    list.push(to);
    map.set(from, list);
  }
  return map;
}

describe('findCycles', () => {
  it('finds a two-cell cycle', () => {
    const nodes = ['S!A1', 'S!B1'];
    expect(findCycles(nodes, edgeMap([['S!A1', 'S!B1'], ['S!B1', 'S!A1']]))).toEqual([
      ['S!A1', 'S!B1'],
    ]);
  });

  it('finds a self reference as a group of one', () => {
    expect(findCycles(['S!A1', 'S!A2'], edgeMap([['S!A1', 'S!A1'], ['S!A2', 'S!A1']]))).toEqual([
      ['S!A1'],
    ]);
  });

  it('finds two separate cycles in node order', () => {
    const nodes = ['S!A1', 'S!B1', 'S!C1', 'S!D1'];
    const edges = edgeMap([
      ['S!C1', 'S!D1'],
      ['S!D1', 'S!C1'],
      ['S!A1', 'S!B1'],
      ['S!B1', 'S!A1'],
    ]);
    expect(findCycles(nodes, edges)).toEqual([
      ['S!A1', 'S!B1'],
      ['S!C1', 'S!D1'],
    ]);
  });

  it('leaves out a cell that only depends on a cycle', () => {
    const nodes = ['S!A1', 'S!B1', 'S!C1'];
    const edges = edgeMap([['S!A1', 'S!B1'], ['S!B1', 'S!A1'], ['S!C1', 'S!A1']]);
    expect(findCycles(nodes, edges)).toEqual([['S!A1', 'S!B1']]);
  });

  it('returns one group for a component with several loops', () => {
    const nodes = ['S!A1', 'S!B1'];
    const edges = edgeMap([
      ['S!A1', 'S!A1'],
      ['S!A1', 'S!B1'],
      ['S!B1', 'S!B1'],
      ['S!B1', 'S!A1'],
    ]);
    expect(findCycles(nodes, edges)).toEqual([['S!A1', 'S!B1']]);
  });

  it('returns nothing for an acyclic chain and ignores targets that are not nodes', () => {
    const edges = edgeMap([['S!A1', 'S!B1'], ['S!B1', 'S!Z9']]);
    expect(findCycles(['S!A1', 'S!B1'], edges)).toEqual([]);
  });

  it('handles a long chain closed into a ring without overflowing the stack', () => {
    const size = 20000;
    const nodes = Array.from({ length: size }, (_, i) => `S!A${i + 1}`);
    const edges = new Map<CellKey, CellKey[]>();
    nodes.forEach((node, i) => edges.set(node, [nodes[(i + 1) % size] as CellKey]));
    const groups = findCycles(nodes, edges);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveLength(size);
  });
});

function dependents(pairs: readonly [CellKey, CellKey][]): (cell: CellKey) => CellKey[] {
  const map = edgeMap(pairs);
  return (cell) => [...(map.get(cell) ?? [])];
}

describe('propagateMarks', () => {
  it('marks a chain of dependents with the root as upstream', () => {
    const result = propagateMarks(['S!A1'], dependents([['S!A1', 'S!B1'], ['S!B1', 'S!C1']]));
    expect([...result]).toEqual([
      ['S!B1', 'S!A1'],
      ['S!C1', 'S!A1'],
    ]);
  });

  it('does not mark the root itself or unrelated cells', () => {
    const result = propagateMarks(['S!A1'], dependents([['S!A1', 'S!B1'], ['S!X1', 'S!Y1']]));
    expect(result.has('S!A1')).toBe(false);
    expect(result.has('S!Y1')).toBe(false);
  });

  it('reaches a dependent through a range or name in the middle of a path', () => {
    // The caller resolves RangeNode and name nodes to cells, so the closure does it here.
    const viaRange: Record<string, string[]> = {
      'S!A1': ['range:A1:A3'],
      'range:A1:A3': ['S!B1'],
      'S!B1': ['name:Total'],
      'name:Total': ['S!C1'],
    };
    const cellsOnly = (cell: CellKey): CellKey[] => {
      const out: CellKey[] = [];
      const seen = new Set<CellKey>();
      const walk = (key: CellKey): void => {
        for (const next of viaRange[key] ?? []) {
          if (seen.has(next)) continue;
          seen.add(next);
          if (next.startsWith('S!')) out.push(next);
          else walk(next);
        }
      };
      walk(cell);
      return out;
    };
    const result = propagateMarks(['S!A1'], cellsOnly);
    expect(result.get('S!B1')).toBe('S!A1');
    expect(result.get('S!C1')).toBe('S!A1');
  });

  it('attributes a dependent to the nearest root', () => {
    const edges: [CellKey, CellKey][] = [
      ['S!A1', 'S!M1'],
      ['S!M1', 'S!M2'],
      ['S!M2', 'S!D1'],
      ['S!B1', 'S!D1'],
    ];
    const result = propagateMarks(['S!A1', 'S!B1'], dependents(edges));
    expect(result.get('S!D1')).toBe('S!B1');
    expect(result.get('S!M2')).toBe('S!A1');
  });

  it('breaks a tie in favor of the root listed first', () => {
    const edges: [CellKey, CellKey][] = [
      ['S!A1', 'S!D1'],
      ['S!B1', 'S!D1'],
    ];
    expect(propagateMarks(['S!A1', 'S!B1'], dependents(edges)).get('S!D1')).toBe('S!A1');
    expect(propagateMarks(['S!B1', 'S!A1'], dependents(edges)).get('S!D1')).toBe('S!B1');
  });

  it('gives a marked cell an upstream when it depends on another marked cell', () => {
    const result = propagateMarks(['S!A1', 'S!B1'], dependents([['S!A1', 'S!B1']]));
    expect(result.get('S!B1')).toBe('S!A1');
    expect(result.has('S!A1')).toBe(false);
  });

  // PR #22 review round 1, blocking 1: CHANGED expectation.
  // Old: a root reachable only from itself gets no entry, so the result was [[B1, A1]].
  // New: Property 17 and 9.3 count reachability through at least one edge, so a root that
  // reaches itself (a self edge or a loop) has an entry naming itself: [[B1, A1], [A1, A1]].
  it('terminates on a cycle and names a root that reaches itself as its own upstream', () => {
    const edges: [CellKey, CellKey][] = [
      ['S!A1', 'S!B1'],
      ['S!B1', 'S!A1'],
      ['S!A1', 'S!A1'],
    ];
    const result = propagateMarks(['S!A1'], dependents(edges));
    expect([...result]).toEqual([
      ['S!B1', 'S!A1'],
      ['S!A1', 'S!A1'],
    ]);
  });

  it('PR #22 review round 1, blocking 1: a self-referencing root such as A1 = A1 + NOW() names itself', () => {
    const result = propagateMarks(['S!A1'], dependents([['S!A1', 'S!A1']]));
    expect([...result]).toEqual([['S!A1', 'S!A1']]);
  });

  it('PR #22 review round 1, blocking 2: a root that is not reachable gets no entry', () => {
    const result = propagateMarks(['S!A1', 'S!B1'], dependents([['S!A1', 'S!C1']]));
    expect(result.has('S!A1')).toBe(false);
    expect(result.has('S!B1')).toBe(false);
  });

  it('PR #22 review round 1, blocking 2: the nearest root wins even for a root in a loop (review example)', () => {
    // Note: the expectations for A in the first and third checks changed in review round 1,
    // because the self-exclusion reading was dropped. Old: A names B in both. New: A names A in
    // both. Spec rule (design.md lines 247 and 856, task 9.5): the nearest root wins, ties go to
    // the root listed first, and a root counts like any other root, including the cell itself.
    //
    // Graph: A -> M -> A, B -> M -> A, C -> N -> A. Roots [A, B, C]:
    //   A reaches A in 2 edges (A -> M -> A), B reaches A in 2 (B -> M -> A), C reaches A in
    //   2 (C -> N -> A). All tie at 2, A is listed first, so A names A.
    //   B and C have no incoming edge, so nobody reaches them and neither has an entry.
    const edges: [CellKey, CellKey][] = [
      ['S!A', 'S!M'],
      ['S!M', 'S!A'],
      ['S!B', 'S!M'],
      ['S!C', 'S!N'],
      ['S!N', 'S!A'],
    ];
    const result = propagateMarks(['S!A', 'S!B', 'S!C'], dependents(edges));
    expect(result.get('S!A')).toBe('S!A');
    expect(result.has('S!B')).toBe(false);
    expect(result.has('S!C')).toBe(false);
    // Roots listed C first: C ties at two edges and now comes first.
    const reordered = propagateMarks(['S!C', 'S!B', 'S!A'], dependents(edges));
    expect(reordered.get('S!A')).toBe('S!C');
    // Roots [A, C, B] with C now three edges from A (C -> N -> P -> A): A reaches A in 2, B in 2,
    // C in 3. A is listed first among the tied, so A names A.
    const farther = dependents([
      ['S!A', 'S!M'],
      ['S!M', 'S!A'],
      ['S!B', 'S!M'],
      ['S!C', 'S!N'],
      ['S!N', 'S!P'],
      ['S!P', 'S!A'],
    ]);
    expect(propagateMarks(['S!A', 'S!C', 'S!B'], farther).get('S!A')).toBe('S!A');
    // Listed B first, then A: B ties with A at 2 edges and is first, so A is attributed to B.
    expect(propagateMarks(['S!B', 'S!A', 'S!C'], farther).get('S!A')).toBe('S!B');
  });

  it('PR #22 review round 1, blocking 2: a root names itself when its own way back is strictly nearer', () => {
    // A reaches itself in one edge, B in two.
    const edges: [CellKey, CellKey][] = [
      ['S!A', 'S!A'],
      ['S!B', 'S!M'],
      ['S!M', 'S!A'],
    ];
    expect(propagateMarks(['S!B', 'S!A'], dependents(edges)).get('S!A')).toBe('S!A');
  });

  it('PR #22 review round 1, blocking 2: a nearer later root beats a farther earlier root', () => {
    // A reaches D in three edges, B in one.
    const edges: [CellKey, CellKey][] = [
      ['S!A', 'S!X'],
      ['S!X', 'S!Y'],
      ['S!Y', 'S!D'],
      ['S!B', 'S!D'],
      ['S!D', 'S!A'],
    ];
    const result = propagateMarks(['S!A', 'S!B'], dependents(edges));
    expect(result.get('S!D')).toBe('S!B');
    // A is reached from D, which B claimed, so A's nearest root is B at two edges.
    expect(result.get('S!A')).toBe('S!B');
  });

  it('PR #22 review round 1, blocking 3: 10,000 independent roots with no dependents do linear work', () => {
    const roots = Array.from({ length: 10000 }, (_, i) => `S!A${i + 1}`);
    let calls = 0;
    const result = propagateMarks(roots, () => {
      calls += 1;
      // The old code made about 100 million calls here; stop it early.
      if (calls > 4 * roots.length) throw new Error('more than linear work');
      return [];
    });
    expect(result.size).toBe(0);
    expect(calls).toBeLessThanOrEqual(2 * roots.length);
  });

  it('gives two marked cells in a cycle each other as upstream', () => {
    const edges: [CellKey, CellKey][] = [
      ['S!A1', 'S!B1'],
      ['S!B1', 'S!A1'],
    ];
    const result = propagateMarks(['S!A1', 'S!B1'], dependents(edges));
    expect(result.get('S!A1')).toBe('S!B1');
    expect(result.get('S!B1')).toBe('S!A1');
  });

  it('returns nothing without roots', () => {
    expect(propagateMarks([], dependents([['S!A1', 'S!B1']])).size).toBe(0);
  });
});
