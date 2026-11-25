import type { WorkerHandlers, WorkerLike } from '../client/channel';
import type { EngineInstance } from '../engine/hyperformulaAdapter';
import { buildEngine } from '../engine/hyperformulaAdapter';
import { FormulaEngine } from '../engine/FormulaEngine';
import { attachEngineHost } from '../worker/host';
import type { EnginePort } from '../worker/host';
import type { EngineResponse } from '../worker/protocol';

// A fake Worker for the client tests. It runs the engine host (`host.ts`) in process through a fake
// port, so the client talks to the real handler. Each request gets an action, chosen by
// `onRequest` (the default is `host`). Answers arrive in a microtask, like a real worker's; fake
// timers do not fake microtasks, so `await` settles them.
//
// Limit: it proves the client's control flow against the real host. It does not prove how a
// browser's Worker, structured clone or termination behave.

export type FakeAction =
  | 'host' // the host handles the request and answers
  | 'drop' // the host handles the request, the answer is discarded
  | 'hold' // the host handles the request, the answer is kept until `release`
  | 'silent' // the host never sees the request
  | 'throw' // postMessage throws
  | 'error' // the worker emits an `error` event
  | 'messageerror' // the worker emits a `messageerror` event
  | { respond: unknown }; // the worker answers with exactly this message

export interface FakeWorkerOptions {
  engine?: FormulaEngine;
  onRequest?: (message: unknown, index: number) => FakeAction;
}

export class FakeWorker implements WorkerLike {
  // Every message posted, as the worker received it (after a structured clone).
  readonly received: unknown[] = [];
  terminated = false;
  terminateCalls = 0;
  readonly held: unknown[] = [];
  private handlers: WorkerHandlers | undefined;
  private readonly port: EnginePort;
  private readonly sent: EngineResponse[] = [];
  private readonly options: FakeWorkerOptions;

  constructor(options: FakeWorkerOptions = {}) {
    this.options = options;
    this.port = {
      onmessage: null,
      postMessage: (message): void => {
        this.sent.push(message);
      },
    };
    attachEngineHost(this.port, options.engine ?? new FormulaEngine());
  }

  connect(handlers: WorkerHandlers): void {
    this.handlers = handlers;
  }

  postMessage(message: unknown): void {
    const cloned = structuredClone(message);
    const index = this.received.length;
    this.received.push(cloned);
    const action = this.options.onRequest?.(cloned, index) ?? 'host';
    if (action === 'throw') throw new Error('FAKE-POST-FAILURE');
    if (action === 'silent') return;
    if (action === 'error') {
      queueMicrotask(() => this.handlers?.error());
      return;
    }
    if (action === 'messageerror') {
      queueMicrotask(() => this.handlers?.messageerror());
      return;
    }
    if (typeof action === 'object') {
      this.later(action.respond);
      return;
    }
    for (const answer of this.runHost(cloned)) {
      if (action === 'host') this.later(answer);
      else if (action === 'hold') this.held.push(answer);
    }
  }

  terminate(): void {
    this.terminated = true;
    this.terminateCalls += 1;
  }

  // Feeds a message straight to the host, as if the page had posted it, and answers like the host
  // does. A terminated worker answers nothing, like a real one.
  feedHost(message: unknown): void {
    if (this.terminated) return;
    for (const answer of this.runHost(message)) this.later(answer);
  }

  // Delivers an answer from outside the request flow, even after terminate: a late answer.
  deliver(data: unknown): void {
    this.handlers?.message(data);
  }

  release(): void {
    for (const answer of this.held.splice(0)) this.deliver(answer);
  }

  emitError(): void {
    this.handlers?.error();
  }

  emitMessageError(): void {
    this.handlers?.messageerror();
  }

  private runHost(message: unknown): EngineResponse[] {
    const before = this.sent.length;
    this.port.onmessage?.({ data: message });
    return this.sent.splice(before);
  }

  private later(answer: unknown): void {
    queueMicrotask(() => {
      if (!this.terminated) this.handlers?.message(answer);
    });
  }
}

// An engine whose restore after a run fails (7.9). `throws`: the restore batch throws. `differs`:
// the restore runs, then one cell is left at a different value, so the read-back differs. The
// restore is the second `setCells` call of a run; the count restarts after each load.
export function restoreFailingEngine(mode: 'throws' | 'differs'): FormulaEngine {
  const state = { calls: 0 };
  const engine = new FormulaEngine({
    build: (sheets, config, names) => {
      const real = buildEngine(sheets, config, names);
      const wrapped: EngineInstance = {
        ...real,
        setCells: (writes) => {
          state.calls += 1;
          if (state.calls === 2 && mode === 'throws') throw new Error('FAKE-RESTORE-FAILURE');
          real.setCells(writes);
          const first = writes[0];
          if (state.calls === 2 && first !== undefined) real.setCells([{ address: first.address, content: 999 }]);
        },
      };
      return wrapped;
    },
  });
  const originalLoad = engine.load.bind(engine);
  engine.load = (model, notices): ReturnType<FormulaEngine['load']> => {
    const outcome = originalLoad(model, notices);
    state.calls = 0;
    return outcome;
  };
  return engine;
}
