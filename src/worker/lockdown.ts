// Worker lockdown (design Decision 2, item 5; requirements 5.6, 16.5, 16.8). Imported first by both worker
// entries. It replaces exactly the five Disabled_Network_APIs with a function or constructor that
// throws a NetworkDisabledError. It adds no handler, no logger, no alert and no block of its own.
// The message is fixed text that names only the disabled API and never reads an argument.

export const DISABLED_NETWORK_APIS: readonly string[] = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
];

export class NetworkDisabledError extends Error {
  constructor(api: string) {
    super(`${api} is disabled in this worker.`);
    this.name = 'NetworkDisabledError';
  }
}

// Recognizes the error without reading its message, so a worker host can map it to the fault code
// network_disabled.
export function isNetworkDisabledError(error: unknown): error is NetworkDisabledError {
  return error instanceof NetworkDisabledError;
}

// A plain function (not an arrow) so that it throws the same error with and without new.
function makeDisabled(api: string): () => never {
  return function disabledNetworkApi(): never {
    throw new NetworkDisabledError(api);
  };
}

// Replaces the five names on the given scope. Exported so tests can pass a fake scope. The
// properties are non-writable and non-configurable, so later code cannot reassign or redefine them
// through the same global name. (Enumerable is left as it was for an existing property.)
export function installLockdown(scope: object): void {
  for (const api of DISABLED_NETWORK_APIS) {
    Object.defineProperty(scope, api, {
      value: makeDisabled(api),
      writable: false,
      configurable: false,
    });
  }
}

// Reading of the design ("at import time, in the global scope of the worker that imports it"): the
// install runs on import only when the global scope is a worker scope. A page or a test process
// that imports this module for its helpers keeps its own fetch.
if ('WorkerGlobalScope' in globalThis) {
  installLockdown(globalThis);
}
