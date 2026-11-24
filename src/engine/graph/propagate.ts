import type { CellKey } from './cycles';

// Mark propagation (design, "Cycles and propagation (pure)", analysis step 5).
//
// `dependentsOf(cell)` returns the cells that read `cell`, with ranges and names already
// resolved to cells by the caller. The result maps each dependent cell to the nearest marked
// cell it was reached from. Found by breadth first search that starts from every root at once,
// so the first root to reach a cell in the fewest steps wins; ties go to the root that comes
// first in `roots` (the caller lists roots in sheet order, then row-major order).
//
// A root that depends on another root gets an entry too (9.3 does not exempt it). A cell is
// never its own upstream: a cell that is reached only from itself gets no entry.
export function propagateMarks(
  roots: readonly CellKey[],
  dependentsOf: (cell: CellKey) => readonly CellKey[],
): Map<CellKey, CellKey> {
  const upstream = new Map<CellKey, CellKey>();
  const expanded = new Set<CellKey>();
  let queue: { cell: CellKey; origin: CellKey }[] = [];
  for (const root of roots) {
    if (expanded.has(root)) continue;
    expanded.add(root);
    queue.push({ cell: root, origin: root });
  }
  while (queue.length > 0) {
    const nextLevel: { cell: CellKey; origin: CellKey }[] = [];
    for (const { cell, origin } of queue) {
      for (const dependent of dependentsOf(cell)) {
        if (dependent === origin || upstream.has(dependent)) continue;
        upstream.set(dependent, origin);
        if (!expanded.has(dependent)) {
          expanded.add(dependent);
          nextLevel.push({ cell: dependent, origin });
        }
      }
    }
    queue = nextLevel;
  }
  return upstream;
}
