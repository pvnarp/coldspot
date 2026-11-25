// The page side of one worker connection (design, Client). It numbers requests, keeps one request
// in flight at a time, runs one timer per request and turns every failure into a single failure of
// the channel. It knows nothing about the messages: the client that owns it reads the answers.

// Timer that tests replace. The system timer reads the global at call time, so fake timers apply.
// `now` is a clock in milliseconds. An answer is read against it as well as against the timer,
// because a timer callback can run after its time: a page in a background tab, or a busy one, can
// handle an answer that arrived after the limit before the overdue timer fires (PR #34 review
// round 1, blocking 6). A timer without `now` relies on the callback alone.
export interface Timer {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
  now?(): number;
}

export const systemTimer: Timer = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
  now: () => performance.now(),
};

// The edge of a limit: `failsAtMs` fails at that time (the engine fails at 10 000 ms), and
// `keptUpToMs` keeps a result at that time and fails any time after it, fractions of a millisecond
// included (an import at 30 000 ms is kept, at 30 000.5 ms it is not: PR #34 review round 2,
// blocking 2).
export type LimitEdge = { failsAtMs: number } | { keptUpToMs: number };

// True when `startedAt` is known and the time on the timer's clock is past the edge. A timer with
// no clock is never late here; its own callback is the limit.
export function pastLimit(timer: Timer, startedAt: number | undefined, edge: LimitEdge): boolean {
  if (timer.now === undefined || startedAt === undefined) return false;
  const elapsed = timer.now() - startedAt;
  return 'failsAtMs' in edge ? elapsed >= edge.failsAtMs : elapsed > edge.keptUpToMs;
}

export interface WorkerHandlers {
  message(data: unknown): void;
  error(): void;
  messageerror(): void;
}

// The part of a Worker that the channel uses. A real Worker is adapted by `wrapWorker`; the fake
// worker of the tests implements it directly.
export interface WorkerLike {
  connect(handlers: WorkerHandlers): void;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
}

// Request ids of one client. They start at 1, so id 0 stays the id that both worker hosts give to a
// malformed message (PR #31 review, carried into task 20.1). The counter is not reset when the
// client starts a new worker, so an id is never reused by a later generation.
export class RequestIds {
  private last = 0;
  next(): number {
    this.last += 1;
    return this.last;
  }
}

export function responseId(data: unknown): number | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const id = (data as { id?: unknown }).id;
  return typeof id === 'number' ? id : undefined;
}

export interface ChannelOptions<F> {
  timer: Timer;
  timeoutMs: number;
  // The edge an answer is checked against when it arrives. By default it fails at `timeoutMs`.
  edge?: LimitEdge;
  ids: RequestIds;
  // The failure for each way a connection can break without an answer.
  failures: { error: F; messageerror: F; timeout: F; send: F };
  // An answer whose id is the id in flight, with the request it answers. A failure here (a fault
  // answer, or an answer of the wrong type for the request) fails the channel before the next
  // request is posted (PR #34 review round 1, should fix 5).
  failureOf(response: unknown, request: unknown): F | undefined;
  // An answer that matches nothing in flight. A failure here fails the channel; anything else is
  // dropped.
  unmatchedFailureOf(response: unknown): F | undefined;
  toError(failure: F): Error;
  onFailure(failure: F): void;
}

const NO_HANDLERS: WorkerHandlers = {
  message: (): void => undefined,
  error: (): void => undefined,
  messageerror: (): void => undefined,
};

interface Waiting {
  make: (id: number) => unknown;
  transfer: Transferable[] | undefined;
  resolve: (response: unknown) => void;
  reject: (error: Error) => void;
}

interface InFlight {
  id: number;
  waiting: Waiting;
  handle: unknown;
  // Set once the builder returns.
  request?: unknown;
  startedAt: number | undefined;
}

export class Channel<F> {
  private readonly worker: WorkerLike;
  private readonly options: ChannelOptions<F>;
  private readonly queue: Waiting[] = [];
  private inFlight: InFlight | undefined;
  private closedWith: Error | undefined;

  constructor(worker: WorkerLike, options: ChannelOptions<F>) {
    this.worker = worker;
    this.options = options;
    worker.connect({
      message: (data): void => {
        this.receive(data);
      },
      error: (): void => {
        this.fail(options.failures.error);
      },
      messageerror: (): void => {
        this.fail(options.failures.messageerror);
      },
    });
  }

  get closed(): boolean {
    return this.closedWith !== undefined;
  }

  // Queues a request. `make` receives the id and builds the message when the request is sent.
  send(make: (id: number) => unknown, transfer?: Transferable[]): Promise<unknown> {
    if (this.closedWith !== undefined) return Promise.reject(this.closedWith);
    return new Promise<unknown>((resolve, reject) => {
      this.queue.push({ make, transfer, resolve, reject });
      this.pump();
    });
  }

  // Fails the channel once: terminates the worker, removes its listeners (design, Decision 7),
  // rejects the request in flight and every queued request with one error, and reports the failure
  // once. Later calls and later events do nothing.
  fail(failure: F): void {
    if (this.closedWith !== undefined) return;
    this.shut(this.options.toError(failure));
    this.options.onFailure(failure);
  }

  // Closes the channel on purpose, as `fail` does but with no failure to report: the owner no
  // longer needs the worker (PR #37 review round 1, blocking 2). Requests still waiting are
  // rejected with `error`.
  close(error: Error): void {
    if (this.closedWith !== undefined) return;
    this.shut(error);
  }

  private shut(error: Error): void {
    this.closedWith = error;
    const inFlight = this.inFlight;
    this.inFlight = undefined;
    if (inFlight !== undefined) this.options.timer.clear(inFlight.handle);
    try {
      this.worker.terminate();
    } catch {
      // A worker that cannot be terminated is already unusable; the failure is reported anyway.
    }
    try {
      this.worker.connect(NO_HANDLERS);
    } catch {
      // Nothing more to detach.
    }
    inFlight?.waiting.reject(error);
    for (const waiting of this.queue.splice(0)) waiting.reject(error);
  }

  private pump(): void {
    if (this.closedWith !== undefined || this.inFlight !== undefined) return;
    const waiting = this.queue.shift();
    if (waiting === undefined) return;
    const id = this.options.ids.next();
    const handle = this.options.timer.set(() => {
      if (this.inFlight?.id === id) this.fail(this.options.failures.timeout);
    }, this.options.timeoutMs);
    const inFlight: InFlight = { id, waiting, handle, startedAt: this.options.timer.now?.() };
    this.inFlight = inFlight;
    try {
      // Built inside the try, so a builder that throws fails the request like a failed post (PR
      // #34 review round 2, should fix 2).
      inFlight.request = waiting.make(id);
      this.worker.postMessage(inFlight.request, waiting.transfer);
    } catch {
      // The request could not be built, copied or posted. The error is not read: its text is the
      // library's, and the request is not delivered.
      this.fail(this.options.failures.send);
    }
  }

  private receive(data: unknown): void {
    if (this.closedWith !== undefined) return;
    const inFlight = this.inFlight;
    if (inFlight !== undefined && responseId(data) === inFlight.id) {
      // An answer read after the limit is a timeout, whichever callback runs first.
      if (pastLimit(this.options.timer, inFlight.startedAt, this.options.edge ?? { failsAtMs: this.options.timeoutMs })) {
        this.fail(this.options.failures.timeout);
        return;
      }
      const failure = this.options.failureOf(data, inFlight.request);
      if (failure !== undefined) {
        this.fail(failure);
        return;
      }
      this.options.timer.clear(inFlight.handle);
      this.inFlight = undefined;
      inFlight.waiting.resolve(data);
      this.pump();
      return;
    }
    const failure = this.options.unmatchedFailureOf(data);
    if (failure !== undefined) this.fail(failure);
  }
}

// Adapts a real Worker to WorkerLike.
export function wrapWorker(worker: Worker): WorkerLike {
  return {
    connect: (handlers): void => {
      worker.onmessage = (event: MessageEvent): void => {
        handlers.message(event.data);
      };
      // The error event is cancelled, so the browser does not also report the worker's uncaught
      // error, with its message text, in the page's console (PR #34 review round 1, blocking 4).
      worker.onerror = (event?: ErrorEvent): void => {
        event?.preventDefault();
        handlers.error();
      };
      worker.onmessageerror = (): void => {
        handlers.messageerror();
      };
    },
    postMessage: (message, transfer): void => {
      if (transfer === undefined) worker.postMessage(message);
      else worker.postMessage(message, transfer);
    },
    terminate: (): void => {
      worker.terminate();
    },
  };
}
