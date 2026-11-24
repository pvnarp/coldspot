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

  it('terminates on a cycle and never names a cell as its own upstream', () => {
    const edges: [CellKey, CellKey][] = [
      ['S!A1', 'S!B1'],
      ['S!B1', 'S!A1'],
      ['S!A1', 'S!A1'],
    ];
    const result = propagateMarks(['S!A1'], dependents(edges));
    expect([...result]).toEqual([['S!B1', 'S!A1']]);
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
