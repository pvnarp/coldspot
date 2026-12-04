// The runs a whole-budget check of one rule plans to send (spec cold-read-design, Requirement 33, J1):
// the Baseline_Run, every probe of the rule's stream within the Probe_Budget, and, for an Offsetting
// rule, one Reference run for each base value, with the probe and Reference runs together capped at
// the budget. The sample run uses it only to spread its real runs over the Checking screen's least
// time; no count shown on screen comes from it. Pure: no React, no engine.

import type { ResolvedBinding } from '../types';
import { probeStream } from './plan';

export function plannedRuns(binding: ResolvedBinding, budget: number): number {
  let probes = 0;
  const bases = new Set<number>();
  for (const probe of probeStream(binding, budget)) {
    probes += 1;
    if (!('slots' in probe)) bases.add(probe.x);
  }
  return 1 + Math.min(budget, probes + bases.size);
}
