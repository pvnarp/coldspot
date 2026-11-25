import type { EngineInstance, EngineNode } from '../hyperformulaAdapter';

// The cells and ranges a cell reads, with every named-expression node (sheet -1) followed through
// to what its definition reads. Each node is followed once, so a name that uses itself ends. The
// result holds cell nodes of real sheets and range nodes only.
export function resolvedPrecedents(engine: EngineInstance, origin: EngineNode): EngineNode[] {
  const found: EngineNode[] = [];
  const seen = new Set<string>();
  const pending: EngineNode[] = [origin];
  while (pending.length > 0) {
    const node = pending.pop() as EngineNode;
    for (const next of engine.precedents(node)) {
      if (next.kind === 'range' || next.sheet >= 0) {
        found.push(next);
        continue;
      }
      const id = `n${next.sheet}:${next.row}:${next.col}`;
      if (seen.has(id)) continue;
      seen.add(id);
      pending.push(next);
    }
  }
  return found;
}
