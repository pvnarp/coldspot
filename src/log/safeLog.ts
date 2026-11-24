import { FAULT_CATEGORIES, FAULT_CODES } from '../worker/protocol';
import type { FaultCategory, FaultCode } from '../worker/protocol';

// The codes the console record may hold. They are the last column of the design's error table: the
// seven worker fault codes and the codes that the main thread logs itself. This is a separate set
// from FaultCode, which stays the seven codes a worker can send. import_timeout is not here: the
// table logs the import timeout as code 'timeout' with category 'import'.
export type LogCode =
  | FaultCode
  | 'worker_error'
  | 'timeout'
  | 'unsupported_browser'
  | 'read_timeout'
  | 'fetch_timeout'
  | 'fetch_failed';

export const LOG_CODES: readonly LogCode[] = Object.freeze([
  ...FAULT_CODES,
  'worker_error',
  'timeout',
  'unsupported_browser',
  'read_timeout',
  'fetch_timeout',
  'fetch_failed',
] as const satisfies readonly LogCode[]);

export interface LogFault {
  category: FaultCategory;
  code: LogCode;
}

// Reads one field of a caller's object inside a guard, once. A throwing getter, a revoked proxy,
// null or undefined gives undefined, which the allow list turns into 'unknown'.
function readField(read: () => unknown): unknown {
  try {
    return read();
  } catch {
    return undefined;
  }
}

// The only module that writes to the console. One call writes one record made of the category and
// the code and nothing else, so no message text, stack or cell content can reach the console.
//
// Reading of the design: the record is built from allow lists, not copied from the argument. A
// value that is not a known category or code (for example a field that holds library text, or a
// getter) is replaced by 'unknown', so even a bad caller cannot put free text in the record. Each
// field is read once, inside a guard, so the one record is written even when reading throws. The
// allow lists are frozen, so a getter cannot change them before the check.
export function logFault(fault: LogFault): void {
  const rawCategory = readField(() => fault.category);
  const rawCode = readField(() => fault.code);
  const category = FAULT_CATEGORIES.find((known) => known === rawCategory) ?? 'unknown';
  const code = LOG_CODES.find((known) => known === rawCode) ?? 'unknown';
  console.error({ category, code });
}
