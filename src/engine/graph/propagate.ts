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
  // A root that sits in a loop can be claimed by itself first (its own search reaches the loop
  // and comes back), which hides a path from another root. For each root still without an
  // entry, look for the nearest other root that reaches it (fewest steps, ties to the root
  // listed first).
  for (const root of roots) {
    if (upstream.has(root)) continue;
    let best: { origin: CellKey; steps: number } | undefined;
    for (const other of roots) {
      if (other === root) continue;
      const steps = stepsBetween(other, root, dependentsOf);
      if (steps !== undefined && (best === undefined || steps < best.steps)) {
        best = { origin: other, steps };
      }
    }
    if (best !== undefined) upstream.set(root, best.origin);
  }
  return upstream;
}

// Fewest edges from `from` to `to` (at least one), or undefined when `to` is not reachable.
function stepsBetween(
  from: CellKey,
  to: CellKey,
  dependentsOf: (cell: CellKey) => readonly CellKey[],
): number | undefined {
  const seen = new Set<CellKey>([from]);
  let level: CellKey[] = [from];
  let steps = 0;
  while (level.length > 0) {
    steps += 1;
    const next: CellKey[] = [];
    for (const cell of level) {
      for (const dependent of dependentsOf(cell)) {
        if (dependent === to) return steps;
        if (!seen.has(dependent)) {
          seen.add(dependent);
          next.push(dependent);
        }
      }
    }
    level = next;
  }
  return undefined;
}
