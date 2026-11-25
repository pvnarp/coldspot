import { checkDrop, checkExtension, checkSize } from '../import/precheck';
import { logFault } from '../log/safeLog';
import type { LogCode } from '../log/safeLog';
import type { EngineFailure, ImportRejection } from '../model/rejections';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import { SAMPLE_WORKBOOKS } from '../samples/manifest';
import type { SampleId } from '../samples/manifest';
import { fetchSample } from '../net/fetchSample';
import { boundedBytes } from './boundedBytes';
import type { BytesOutcome, BytesSource } from './boundedBytes';
import { EngineClient, EngineFailureError, ScenarioRejectedError } from './EngineClient';
import { ImportClient } from './ImportClient';
import { initialWorkbookState, workbookReducer } from './workbookState';
import type { LoadedWorkbook, WorkbookEvent, WorkbookState } from './workbookState';

// The single entry for a dropped file, a picked file and a bundled sample (design, Data flow in
// code). It runs the drop, name and size checks on the File, gets the bytes through boundedBytes,
// makes the Import_Worker through ImportClient only when the bytes are in hand, and loads the model
// and the import notices into the engine unchanged (owner decision 2026-11-25, "Import notices
// travel in the load message"). The notices are not merged here: FormulaEngine.load orders them.

// Files come from a drop or from a picker as a list. A sample is chosen by manifest id.
export type OpenSource = { kind: 'files'; files: readonly File[] } | { kind: 'sample'; id: SampleId };

// A sample's id and the file name its workbook is opened under.
export interface SampleEntry {
  readonly id: SampleId;
  readonly fileName: string;
}

export interface WorkbookServiceOptions {
  engine?: EngineClient;
  importer?: ImportClient;
  readBytes?: (source: BytesSource) => Promise<BytesOutcome>;
  // The sample names, the manifest by default. A test gives generated names to the manifest ids;
  // what is fetched is still chosen by id (PR #34 review round 1, should fix 4).
  samples?: readonly SampleEntry[];
  // True when dispose stops the engine's worker. By default the service owns an engine it made
  // itself and not one it was given, which may be shared with another service (PR #37 review
  // round 1, blocking 2).
  ownsEngine?: boolean;
}

// The console record of each failure (design, Error Handling table). Rejections that the table
// lists with no record write nothing.
function logImportRejection(rejection: ImportRejection): void {
  switch (rejection.code) {
    case 'import_timeout':
      logFault({ category: 'import', code: 'timeout' });
      return;
    case 'read_timeout':
    case 'fetch_timeout':
    case 'fetch_failed':
      logFault({ category: 'import', code: rejection.code });
      return;
    default:
      return;
  }
}

function logEngineFailure(failure: EngineFailure): void {
  const code: LogCode =
    failure.kind === 'fault'
      ? failure.code
      : failure.kind === 'timeout'
        ? 'timeout'
        : failure.kind === 'unsupported_browser'
          ? 'unsupported_browser'
          : 'worker_error';
  logFault({ category: 'engine', code });
}

export class WorkbookService {
  private readonly engine: EngineClient;
  private readonly importer: ImportClient;
  private readonly readBytes: (source: BytesSource) => Promise<BytesOutcome>;
  private readonly samples: readonly SampleEntry[];
  private readonly ownsEngine: boolean;
  private readonly listeners = new Set<(state: WorkbookState) => void>();
  private current: WorkbookState = initialWorkbookState;
  private attempt = 0;
  private busy = false;
  private notifiedWhileBusy = false;
  private disposed = false;
  // Counts the engine's failure events, so a load that answers just before a failure (a queued
  // run that fails as soon as the load answers) does not publish a workbook on a stopped engine
  // (PR #34 review round 2, blocking 1).
  private engineFailures = 0;
  private readonly unsubscribes: (() => void)[] = [];

  constructor(options: WorkbookServiceOptions = {}) {
    this.engine = options.engine ?? new EngineClient();
    this.importer = options.importer ?? new ImportClient();
    this.readBytes = options.readBytes ?? ((source): Promise<BytesOutcome> => boundedBytes(source, { fetchSample }));
    this.samples = options.samples ?? SAMPLE_WORKBOOKS;
    this.ownsEngine = options.ownsEngine ?? options.engine === undefined;
    // An Import_Worker failure is an unreadable rejection, and its record is written here (design,
    // Error Handling: `{ category: 'import', code }` for worker failures only).
    this.unsubscribes.push(
      this.importer.onWorkerFailure((code) => {
        logFault({ category: 'import', code });
      }),
    );
    // One failure event per failure, whatever the phase (load or run): log it and discard.
    this.unsubscribes.push(
      this.engine.onFailure((failure) => {
        this.engineFailures += 1;
        logEngineFailure(failure);
        this.dispatch({ type: 'engineFailed', failure });
      }),
    );
  }

  // Stops listening to the clients, so a client shared with a later service is logged once (PR #34
  // review round 1, should fix 6).
  // An open in flight stops at its next step, so it loads nothing into a shared engine, and later
  // opens are ignored (PR #34 review round 2, should fix 1).
  dispose(): void {
    this.disposed = true;
    this.attempt += 1;
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
    this.listeners.clear();
    // After the listeners are gone, so closing reaches no subscriber (PR #37 review round 1,
    // blocking 2).
    if (this.ownsEngine) this.engine.close();
  }

  get state(): WorkbookState {
    return this.current;
  }

  // True while an open is in flight. The UI disables the drop zone and the sample list.
  get loading(): boolean {
    return this.busy;
  }

  subscribe(listener: (state: WorkbookState) => void): () => void {
    this.listeners.add(listener);
    return (): void => {
      this.listeners.delete(listener);
    };
  }

  // Runs a scenario on the loaded workbook. A failure reaches the failure listener of the
  // constructor, which discards the workbook and its Findings (13.6).
  runScenario(request: ScenarioRequest): Promise<ScenarioOutcome> {
    // With no Web Workers nothing is loaded, and the engine is not tried again: one failure, one
    // record (PR #34 review round 2, blocking 3).
    // A disposed service has no workbook, and it starts no worker (PR #37 review round 2, should
    // fix 1).
    if (this.disposed || this.current.engineFailure?.kind === 'unsupported_browser') {
      return Promise.reject(new ScenarioRejectedError({ code: 'no_workbook' }));
    }
    return this.engine.runScenario(request);
  }

  async open(source: OpenSource): Promise<void> {
    // Reading of the design: while one open is loading, further opens are ignored. An empty file
    // list has nothing to open and is ignored too (no rejection code covers it).
    if (this.busy || this.disposed) return;
    if (source.kind === 'files' && source.files.length === 0) return;
    this.busy = true;
    this.attempt += 1;
    const mine = this.attempt;
    this.dispatch({ type: 'openStarted' });
    let outcome: WorkbookEvent | undefined;
    try {
      outcome = await this.run(source, mine);
    } finally {
      if (this.attempt === mine) this.busy = false;
    }
    // The open is over before its outcome is published, so a subscriber that reads `loading` sees
    // false with the last state. When the last state was published during the open (an engine
    // failure during the load), it is published again with `loading` false (PR #34 review round
    // 1, blocking 7).
    if (this.attempt !== mine) return;
    if (outcome !== undefined) this.dispatch(outcome);
    else if (this.notifiedWhileBusy) this.notify();
  }

  // The outcome of the open, published by `open` once it is over. Undefined when there is nothing
  // more to publish: a stale attempt, or an engine failure already published by the failure event.
  private async run(source: OpenSource, mine: number): Promise<WorkbookEvent | undefined> {
    const prepared = this.prepare(source);
    if ('rejection' in prepared) return this.reject(prepared.rejection);
    const bytes = await this.readBytes(prepared.bytesSource);
    if (this.attempt !== mine) return undefined;
    if (bytes.status !== 'bytes') return this.reject(bytes.rejection);
    // From here the path is the same for a file and a sample.
    const imported = await this.importer.importBytes(bytes.bytes, prepared.fileName);
    if (this.attempt !== mine) return undefined;
    if (!imported.ok) {
      // No Web Workers: the page shows the message that names them (13.5). The import worker is
      // made first, so the engine client never sees this browser (PR #34 review round 1, blocking 1).
      if ('unsupported' in imported) return this.engineFailure({ kind: 'unsupported_browser', missing: imported.unsupported });
      return this.reject(imported.rejection);
    }
    try {
      const failuresBefore = this.engineFailures;
      const outcome = await this.engine.load(imported.model, imported.notices);
      if (this.attempt !== mine) return undefined;
      if (this.engineFailures !== failuresBefore) return undefined;
      if (outcome.status === 'loaded') {
        const workbook: LoadedWorkbook = { summary: outcome.summary, findings: outcome.findings, model: imported.model };
        // Set from the sample whose bytes were fetched, never from the bytes or the name (CR-2). It
        // is read from what prepare captured, so a caller that changes its source object during the
        // open cannot relabel the workbook (PR #42 review round 1, should fix 2).
        if (prepared.bytesSource.kind === 'sample') workbook.sampleId = prepared.bytesSource.id;
        return { type: 'loaded', workbook };
      }
      return { type: 'partial', partialLoad: outcome.partialLoad };
    } catch (error) {
      // The failure event has already discarded the workbook. A `rejected` answer to a load does
      // not exist, so any other error is an unexpected one and is treated as a worker error.
      if (error instanceof EngineFailureError) return undefined;
      return this.engineFailure({ kind: 'worker_error' });
    }
  }

  private engineFailure(failure: EngineFailure): WorkbookEvent {
    logEngineFailure(failure);
    return { type: 'engineFailed', failure };
  }

  // Drop, name and size checks on the File (3.7, 3.1, 3.5), before any byte is read.
  private prepare(
    source: OpenSource,
  ): { bytesSource: BytesSource; fileName: string } | { rejection: ImportRejection } {
    if (source.kind === 'sample') {
      const entry = this.samples.find((sample) => sample.id === source.id);
      // The id is a manifest id by its type. An id outside the manifest is a failed fetch.
      if (entry === undefined) return { rejection: { code: 'fetch_failed', step: 'fetching the sample' } };
      return { bytesSource: { kind: 'sample', id: source.id }, fileName: entry.fileName };
    }
    const dropped = checkDrop(source.files);
    if (dropped !== null) return { rejection: dropped };
    const file = source.files[0];
    if (file === undefined) return { rejection: { code: 'unreadable' } };
    const rejected = checkExtension(file.name) ?? checkSize(file.size);
    if (rejected !== null) return { rejection: rejected };
    return { bytesSource: { kind: 'file', file }, fileName: file.name };
  }

  private reject(rejection: ImportRejection): WorkbookEvent {
    logImportRejection(rejection);
    return { type: 'importRejected', rejection };
  }

  private dispatch(event: WorkbookEvent): void {
    this.current = workbookReducer(this.current, event);
    this.notify();
  }

  private notify(): void {
    this.notifiedWhileBusy = this.busy;
    // Every listener gets this state, even when one of them starts another open (PR #34 review
    // round 2, blocking 4).
    const state = this.current;
    for (const listener of [...this.listeners]) listener(state);
  }
}
