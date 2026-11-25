import type { FaultCode } from '../model/rejections';
import { isNetworkDisabledError } from '../worker/lockdown';
import { EngineFaultError } from './cellResult';

// The engine fault is the one class `EngineFaultError` (it carries a `FaultCode` and no library
// message text). It lives in `cellResult.ts` because the adapter's license check already throws it,
// and a second class would make `instanceof` checks disagree. This module is where the run path
// reads and raises it.
export { EngineFaultError };

// The fault code that a throw keeps when a run fails but the restore succeeded (design, `run`
// step 7): an error that already carries a code (`EngineFaultError`) or is a disabled network call
// keeps its cause, and any other throw is `run_exception`. The error's message is never read.
export function faultCodeOf(error: unknown): FaultCode {
  if (error instanceof EngineFaultError) return error.code;
  if (isNetworkDisabledError(error)) return 'network_disabled';
  return 'run_exception';
}
