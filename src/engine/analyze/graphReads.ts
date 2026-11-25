import type { EngineInstance, EngineNode } from '../hyperformulaAdapter';
import { rethrowFault } from './faults';

// The cells and ranges a cell reads, with every named-expression node (sheet -1) followed through
// to what its definition reads. Each node is followed once, so a name that uses itself ends. The
// result holds cell nodes of real sheets and range nodes only. A failed read of one name node
// loses only what that name leads to; the cells and ranges already found for the same origin stay
// (PR #29 review round 4, should fix). A failed read of the origin itself throws to the caller.
export function resolvedPrecedents(engine: EngineInstance, origin: EngineNode): EngineNode[] {
  const found: EngineNode[] = [];
  const seen = new Set<string>();
  const pending: EngineNode[] = [origin];
  while (pending.length > 0) {
    const node = pending.pop() as EngineNode;
    let nexts: EngineNode[];
    try {
      nexts = engine.precedents(node);
    } catch (error) {
      if (node === origin) throw error;
      rethrowFault(error);
      continue;
    }
    for (const next of nexts) {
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
