import { isNetworkDisabledError } from '../../worker/lockdown';
import { EngineFaultError } from '../cellResult';
import { isAllocationFailure } from '../engineFault';

// The per-cell isolation rule of the analyses (task 16.4): an ordinary throw while reading one
// cell, spill or edge leaves that item without a result and the analysis goes on. An
// `EngineFaultError`, a `NetworkDisabledError` and an allocation failure are not ordinary: they
// reach the worker host as the same object, which answers the fault (`out_of_memory` for an
// allocation failure, PR #31 review round 2, blocking 1). Call this first in a `catch`; it returns
// only for an ordinary throw.
export function rethrowFault(error: unknown): void {
  if (error instanceof EngineFaultError || isNetworkDisabledError(error) || isAllocationFailure(error)) throw error;
}
