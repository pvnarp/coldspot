import { EngineFaultError, isAllocationFailure } from '../engine/engineFault';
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

// An allocation failure is recognized by `isAllocationFailure` (engineFault.ts), which the run path
// also uses, so a run that the facade wraps keeps `out_of_memory`.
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

// A run is well formed when its request is an object that holds an `inputs` list and an `outputs`
// list whose items are all objects (not null, not lists). What the fields of the items hold is
// checked by `validateRequest`, which answers `rejected` (PR #31 review round 1, should fix 2, and
// round 2, should fix 2: a request without the lists, or with a null item, failed inside the
// facade). Every index is read, so a hole in a sparse list counts as a missing item (round 3,
// should fix 1: `every` skips holes).
function isItemList(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  for (let index = 0; index < value.length; index += 1) {
    const item: unknown = value[index];
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return false;
  }
  return true;
}

function isRunRequest(data: Record<string, unknown>): data is Record<string, unknown> & { request: ScenarioRequest } {
  if (data['type'] !== 'run') return false;
  const request = data['request'];
  if (typeof request !== 'object' || request === null) return false;
  const fields = request as Record<string, unknown>;
  return isItemList(fields['inputs']) && isItemList(fields['outputs']);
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
    const answer = handleEngineRequest(engine, event.data);
    try {
      port.postMessage(answer);
    } catch (error) {
      // The host catches every exception per request (design, Faults), including one thrown while
      // posting the reply (for example a reply too large to copy). It answers a fault with the same
      // id, coded like a failure of the request itself. If that post throws too, the error leaves
      // the handler and reaches the client through the worker `error` event (PR #31 review round 3,
      // should fix 3).
      const data = event.data as { type?: unknown } | null;
      const whileDoing = data?.type === 'run' ? 'run_exception' : 'load_exception';
      port.postMessage({ id: answer.id, type: 'fault', fault: faultFor(error, whileDoing) });
    }
  };
}
