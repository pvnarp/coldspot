// Cycle groups (design, "Cycles and propagation (pure)"). A node is an opaque cell key such as
// "Sheet1!A1". The caller builds `edges` from the engine; this file only does the graph work.

export type CellKey = string;

// For each node, the nodes it has an edge to. Nodes missing from the map have no edges.
// Edge targets that are not in `nodes` are ignored.
export type CellEdges = ReadonlyMap<CellKey, readonly CellKey[]>;

// Returns every group of cells that reach themselves: strongly connected groups of more than
// one node, and single nodes with an edge to themselves (Tarjan, written with an explicit stack
// so a long chain cannot overflow the call stack). Members of a group, and the groups, are
// listed in the order of `nodes`.
export function findCycles(nodes: readonly CellKey[], edges: CellEdges): CellKey[][] {
  const order = new Map<CellKey, number>();
  nodes.forEach((node, index) => {
    if (!order.has(node)) order.set(node, index);
  });

  const indexOf = new Map<CellKey, number>();
  const lowLink = new Map<CellKey, number>();
  const onStack = new Set<CellKey>();
  const stack: CellKey[] = [];
  const groups: CellKey[][] = [];
  let counter = 0;

  interface Frame {
    node: CellKey;
    targets: readonly CellKey[];
    next: number;
  }

  const visit = (start: CellKey): void => {
    const frames: Frame[] = [];
    const open = (node: CellKey): void => {
      indexOf.set(node, counter);
      lowLink.set(node, counter);
      counter += 1;
      stack.push(node);
      onStack.add(node);
      frames.push({ node, targets: edges.get(node) ?? [], next: 0 });
    };
    open(start);
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (frame === undefined) break;
      if (frame.next < frame.targets.length) {
        const target = frame.targets[frame.next];
        frame.next += 1;
        if (target === undefined || !order.has(target)) continue;
        if (!indexOf.has(target)) {
          open(target);
        } else if (onStack.has(target)) {
          lowLink.set(
            frame.node,
            Math.min(lowLink.get(frame.node) ?? 0, indexOf.get(target) ?? 0),
          );
        }
        continue;
      }
      frames.pop();
      const low = lowLink.get(frame.node) ?? 0;
      const parent = frames[frames.length - 1];
      if (parent !== undefined) {
        lowLink.set(parent.node, Math.min(lowLink.get(parent.node) ?? 0, low));
      }
      if (low === indexOf.get(frame.node)) {
        const group: CellKey[] = [];
        for (;;) {
          const member = stack.pop();
          if (member === undefined) break;
          onStack.delete(member);
          group.push(member);
          if (member === frame.node) break;
        }
        const selfEdge = (edges.get(frame.node) ?? []).includes(frame.node);
        if (group.length > 1 || selfEdge) groups.push(group);
      }
    }
  };

  for (const node of order.keys()) {
    if (!indexOf.has(node)) visit(node);
  }

  const rank = (key: CellKey): number => order.get(key) ?? 0;
  for (const group of groups) group.sort((a, b) => rank(a) - rank(b));
  groups.sort((a, b) => rank(a[0] ?? '') - rank(b[0] ?? ''));
  return groups;
}
