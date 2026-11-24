import { importWorkbook } from '../import/importWorkbook';
import { isNetworkDisabledError } from './lockdown';
import type { Fault, ImportRequest, ImportResponse } from './protocol';

// Message handler of the Import_Worker (design Decision 2 and Decision 10). It has no timer: the
// import_timeout rejection comes only from the ImportClient on the page. An exception of any kind
// becomes a Fault with a category and a code and nothing else, so library error text never leaves
// the worker.

export interface ImportPort {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: ImportResponse): void;
}

function faultFor(error: unknown): Fault {
  // The error is recognized by its class, never by its message.
  return {
    category: 'import',
    code: isNetworkDisabledError(error) ? 'network_disabled' : 'load_exception',
  };
}

function isImportRequest(data: unknown): data is ImportRequest {
  if (typeof data !== 'object' || data === null) return false;
  const record = data as Record<string, unknown>;
  return (
    record['type'] === 'import' &&
    typeof record['id'] === 'number' &&
    Number.isFinite(record['id']) &&
    typeof record['fileName'] === 'string' &&
    record['bytes'] instanceof ArrayBuffer
  );
}

function readId(data: unknown): number {
  if (typeof data !== 'object' || data === null) return 0;
  const id = (data as Record<string, unknown>)['id'];
  return typeof id === 'number' && Number.isFinite(id) ? id : 0;
}

export function handleImportRequest(request: ImportRequest): ImportResponse {
  try {
    const outcome = importWorkbook(new Uint8Array(request.bytes), request.fileName);
    if (outcome.ok) {
      return { id: request.id, type: 'imported', model: outcome.model, notices: outcome.notices };
    }
    return { id: request.id, type: 'import_rejected', rejection: outcome.rejection };
  } catch (error) {
    return { id: request.id, type: 'fault', fault: faultFor(error) };
  }
}

// Reading of the design: a message that is not a well-formed ImportRequest gets a protocol fault
// with the code unexpected_message, carrying the id when it has a numeric one and 0 otherwise.
export function attachImportHost(port: ImportPort): void {
  port.onmessage = (event): void => {
    const data = event.data;
    if (!isImportRequest(data)) {
      port.postMessage({
        id: readId(data),
        type: 'fault',
        fault: { category: 'protocol', code: 'unexpected_message' },
      });
      return;
    }
    port.postMessage(handleImportRequest(data));
  };
}
