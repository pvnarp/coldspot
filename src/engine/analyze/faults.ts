import { isNetworkDisabledError } from '../../worker/lockdown';
import { EngineFaultError } from '../cellResult';

// The per-cell isolation rule of the analyses (task 16.4): an ordinary throw while reading one
// cell, spill or edge leaves that item without a result and the analysis goes on. An
// `EngineFaultError` and a `NetworkDisabledError` are not ordinary: they reach the worker host as
// the same object. Call this first in a `catch`; it returns only for an ordinary throw.
export function rethrowFault(error: unknown): void {
  if (error instanceof EngineFaultError || isNetworkDisabledError(error)) throw error;
}
