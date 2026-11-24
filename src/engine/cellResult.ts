import type { ErrorCode } from '../model/findings';
import type { CellResult } from '../model/results';
import type { FaultCode } from '../model/rejections';
import type { EngineValue } from './hyperformulaAdapter';

// Maps the library's error type to Coldspot's code (design, "Finding", notes). Of these, NAME, NA,
// VALUE, CYCLE, ERROR and REF were observed; the others come from the typings.
export const ERROR_TYPE_TO_CODE: Readonly<Record<string, ErrorCode>> = Object.freeze({
  DIV_BY_ZERO: '#DIV/0!',
  NAME: '#NAME?',
  VALUE: '#VALUE!',
  NUM: '#NUM!',
  NA: '#N/A',
  REF: '#REF!',
  CYCLE: '#CYCLE!',
  SPILL: '#SPILL!',
  ERROR: '#ERROR!',
});

// A license error value means the engine is not usable, so it is a fault and not a cell result.
export class EngineFaultError extends Error {
  readonly code: FaultCode;
  constructor(code: FaultCode) {
    super('engine fault');
    this.name = 'EngineFaultError';
    this.code = code;
  }
}

export function toCellResult(value: EngineValue): CellResult {
  if (typeof value === 'object' && value !== null) {
    if (value.errorType === 'LIC') throw new EngineFaultError('license');
    const code = Object.hasOwn(ERROR_TYPE_TO_CODE, value.errorType)
      ? ERROR_TYPE_TO_CODE[value.errorType]
      : undefined;
    // An error type outside the table is shown as the generic parse-failure code.
    return { kind: 'error', code: code ?? '#ERROR!' };
  }
  // A number that is not finite is the error #NUM!. The adapter already converts these, so this
  // covers an EngineValue built by hand.
  if (typeof value === 'number' && !Number.isFinite(value)) return { kind: 'error', code: '#NUM!' };
  return { kind: 'value', value };
}
