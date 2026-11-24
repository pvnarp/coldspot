import type { CellKey } from './cycles';

// Mark propagation (design, "Cycles and propagation (pure)", analysis step 5).
//
// `dependentsOf(cell)` returns the cells that read `cell`, with ranges and names already
// resolved to cells by the caller. The result maps each dependent cell to the nearest marked
// cell it can be reached from through at least one edge.
//
// One ordered breadth first traversal, seeded with the outgoing edges of every root (roots in
// the given order, each root's dependents in the order returned). Claims reach a cell in order
// of edges, and among claims with the same number of edges in the order of the roots, because
// the queue keeps seed order level by level. So the first claim is the nearest root, and at equal
// distance the root listed first wins (design.md lines 247 and 856, task 9.5).
//
// A root counts like any other root. A root that reaches itself, directly or through a loop,
// gets an entry (9.3 counts reachability through at least one edge), and it names itself when
// its own way back is the nearest, ties included: a root listed first beats a later root at
// equal distance even when the first root is the cell itself.
//
// A root is never queued: its dependents were already claimed by its seed step at one edge,
// nearer than any path through it. Every cell is queued at most once, so the work is linear in
// cells plus edges.
interface Pending {
  cell: CellKey;
  origin: CellKey;
  edges: number;
}

export function propagateMarks(
  roots: readonly CellKey[],
  dependentsOf: (cell: CellKey) => readonly CellKey[],
): Map<CellKey, CellKey> {
  const upstream = new Map<CellKey, CellKey>();
  const rootSet = new Set<CellKey>(roots);
  const seeded = new Set<CellKey>();
  const queue: Pending[] = [];
  const claim = (cell: CellKey, origin: CellKey, edges: number): void => {
    if (upstream.has(cell)) return;
    upstream.set(cell, origin);
    if (!rootSet.has(cell)) queue.push({ cell, origin, edges });
  };
  for (const root of roots) {
    if (seeded.has(root)) continue;
    seeded.add(root);
    for (const dependent of dependentsOf(root)) claim(dependent, root, 1);
  }
  for (let head = 0; head < queue.length; head++) {
    const { cell, origin, edges } = queue[head] as Pending;
    for (const dependent of dependentsOf(cell)) claim(dependent, origin, edges + 1);
  }
  return upstream;
}
