/**
 * Status resolution for one rule (Requirement 12, criteria 1, 6, 12, 13 and 14).
 * Precedence: Not_Run, then Can't_Test, then Broken, then Holds.
 */
import type { RuleStatus } from '../types';

export function resolveStatus(f: {
  bindingFailed: boolean;
  rejected: boolean;
  cantTest: boolean;
  broken: boolean;
}): RuleStatus {
  if (f.bindingFailed || f.rejected) return 'notRun';
  if (f.cantTest) return 'cantTest';
  if (f.broken) return 'broken';
  return 'holds';
}
