import type { FaultCode } from '../model/rejections';
import { isNetworkDisabledError } from '../worker/lockdown';
import { EngineFaultError } from './cellResult';

// The engine fault is the one class `EngineFaultError` (it carries a `FaultCode` and no library
// message text). It lives in `cellResult.ts` because the adapter's license check already throws it,
// and a second class would make `instanceof` checks disagree. This module is where the run path
// reads and raises it.
export { EngineFaultError };

// Reading of the design (task 18.1): the design names `out_of_memory` for an allocation failure but
// not how it is recognized. V8 raises a RangeError for a failed array, string or buffer allocation.
// The message is read only to tell those from other RangeErrors (a stack overflow is one). It is
// matched, never copied, and never reaches a Fault.
const ALLOCATION_FAILURE = /invalid (array|string|typed array) length|allocation failed|out of memory/i;

export function isAllocationFailure(error: unknown): boolean {
  return error instanceof RangeError && ALLOCATION_FAILURE.test(error.message);
}

// The fault code that a throw keeps when a run fails but the restore succeeded (design, `run`
// step 7): an error that already carries a code (`EngineFaultError`), a disabled network call or
// an allocation failure keeps its cause (PR #31 review round 1, blocking 1), and any other throw is
// `run_exception`. The error's message is never copied.
export function faultCodeOf(error: unknown): FaultCode {
  if (error instanceof EngineFaultError) return error.code;
  if (isNetworkDisabledError(error)) return 'network_disabled';
  if (isAllocationFailure(error)) return 'out_of_memory';
  return 'run_exception';
}
