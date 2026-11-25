import { EngineFaultError } from '../engine/engineFault';
import { FormulaEngine } from '../engine/FormulaEngine';
import { ScenarioRejectedError } from '../engine/validateRequest';
import type { Finding } from '../model/findings';
import type { ScenarioRequest } from '../model/results';
import type { WorkbookModel } from '../model/workbook';
import { isNetworkDisabledError } from './lockdown';
import type { EngineResponse, Fault, FaultCode } from './protocol';

// Message handler of the Engine_Worker (design, Protocol and Decision 2). It holds one
// FormulaEngine. A ScenarioRejection is a normal `rejected` answer. Any other exception becomes a
// Fault with a category and a code and nothing else, so library error text never leaves the worker.
// A failed run answers `fault` and never `ran` (7.9).

export interface EnginePort {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: EngineResponse): void;
}

// Reading of the design: the design names `out_of_memory` for an allocation failure but not how it
// is recognized. V8 raises a RangeError for a failed array, string or buffer allocation. The
// message is read here only to tell those from other RangeErrors (a stack overflow is one). It is
// matched, never copied, and never reaches a Fault.
const ALLOCATION_FAILURE = /invalid (array|string|typed array) length|allocation failed|out of memory/i;

function isAllocationFailure(error: unknown): boolean {
  return error instanceof RangeError && ALLOCATION_FAILURE.test(error.message);
}

function faultFor(error: unknown, whileDoing: 'load_exception' | 'run_exception'): Fault {
  let code: FaultCode;
  if (error instanceof EngineFaultError) code = error.code;
  else if (isNetworkDisabledError(error)) code = 'network_disabled';
  else if (isAllocationFailure(error)) code = 'out_of_memory';
  else code = whileDoing;
  return { category: 'engine', code };
}

function isLoadRequest(
  data: Record<string, unknown>,
): data is Record<string, unknown> & { model: WorkbookModel; notices: Finding[] } {
  return (
    data['type'] === 'load' &&
    typeof data['model'] === 'object' &&
    data['model'] !== null &&
    Array.isArray(data['notices'])
  );
}

function isRunRequest(data: Record<string, unknown>): data is Record<string, unknown> & { request: ScenarioRequest } {
  return data['type'] === 'run' && typeof data['request'] === 'object' && data['request'] !== null;
}

function readId(data: unknown): number {
  if (typeof data !== 'object' || data === null) return 0;
  const id = (data as Record<string, unknown>)['id'];
  return typeof id === 'number' && Number.isFinite(id) ? id : 0;
}

function hasId(data: unknown): data is Record<string, unknown> & { id: number } {
  return typeof data === 'object' && data !== null && readId(data) === (data as { id?: unknown }).id;
}

export function handleEngineRequest(engine: FormulaEngine, data: unknown): EngineResponse {
  if (!hasId(data) || !(isLoadRequest(data) || isRunRequest(data))) {
    return { id: readId(data), type: 'fault', fault: { category: 'engine', code: 'unexpected_message' } };
  }
  const id = data.id;
  if (isLoadRequest(data)) {
    try {
      const outcome = engine.load(data.model, data.notices);
      if (outcome.status === 'partial') return { id, type: 'partial', partialLoad: outcome.partialLoad };
      return { id, type: 'loaded', summary: outcome.summary, findings: outcome.findings };
    } catch (error) {
      return { id, type: 'fault', fault: faultFor(error, 'load_exception') };
    }
  }
  try {
    return { id, type: 'ran', outcome: engine.run((data as { request: ScenarioRequest }).request) };
  } catch (error) {
    if (error instanceof ScenarioRejectedError) return { id, type: 'rejected', rejection: error.rejection };
    return { id, type: 'fault', fault: faultFor(error, 'run_exception') };
  }
}

export function attachEngineHost(port: EnginePort, engine: FormulaEngine = new FormulaEngine()): void {
  port.onmessage = (event): void => {
    port.postMessage(handleEngineRequest(engine, event.data));
  };
}
