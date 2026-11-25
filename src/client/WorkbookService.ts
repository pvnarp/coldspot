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
import { EngineClient, EngineFailureError } from './EngineClient';
import { ImportClient } from './ImportClient';
import { initialWorkbookState, workbookReducer } from './workbookState';
import type { WorkbookEvent, WorkbookState } from './workbookState';

// The single entry for a dropped file, a picked file and a bundled sample (design, Data flow in
// code). It runs the drop, name and size checks on the File, gets the bytes through boundedBytes,
// makes the Import_Worker through ImportClient only when the bytes are in hand, and loads the model
// and the import notices into the engine unchanged (owner decision 2026-11-25, "Import notices
// travel in the load message"). The notices are not merged here: FormulaEngine.load orders them.

// Files come from a drop or from a picker as a list. A sample is chosen by manifest id.
export type OpenSource = { kind: 'files'; files: readonly File[] } | { kind: 'sample'; id: SampleId };

export interface WorkbookServiceOptions {
  engine?: EngineClient;
  importer?: ImportClient;
  readBytes?: (source: BytesSource) => Promise<BytesOutcome>;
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
  private readonly listeners = new Set<(state: WorkbookState) => void>();
  private current: WorkbookState = initialWorkbookState;
  private attempt = 0;
  private busy = false;

  constructor(options: WorkbookServiceOptions = {}) {
    this.engine = options.engine ?? new EngineClient();
    this.importer = options.importer ?? new ImportClient();
    this.readBytes = options.readBytes ?? ((source): Promise<BytesOutcome> => boundedBytes(source, { fetchSample }));
    // An Import_Worker failure is an unreadable rejection, and its record is written here (design,
    // Error Handling: `{ category: 'import', code }` for worker failures only).
    this.importer.onWorkerFailure((code) => {
      logFault({ category: 'import', code });
    });
    // One failure event per failure, whatever the phase (load or run): log it and discard.
    this.engine.onFailure((failure) => {
      logEngineFailure(failure);
      this.dispatch({ type: 'engineFailed', failure });
    });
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
    return this.engine.runScenario(request);
  }

  async open(source: OpenSource): Promise<void> {
    // Reading of the design: while one open is loading, further opens are ignored. An empty file
    // list has nothing to open and is ignored too (no rejection code covers it).
    if (this.busy) return;
    if (source.kind === 'files' && source.files.length === 0) return;
    this.busy = true;
    this.attempt += 1;
    const mine = this.attempt;
    this.dispatch({ type: 'openStarted' });
    try {
      await this.run(source, mine);
    } finally {
      if (this.attempt === mine) this.busy = false;
    }
  }

  private async run(source: OpenSource, mine: number): Promise<void> {
    const prepared = this.prepare(source);
    if ('rejection' in prepared) {
      this.reject(prepared.rejection);
      return;
    }
    const bytes = await this.readBytes(prepared.bytesSource);
    if (this.attempt !== mine) return;
    if (bytes.status !== 'bytes') {
      this.reject(bytes.rejection);
      return;
    }
    // From here the path is the same for a file and a sample.
    const imported = await this.importer.importBytes(bytes.bytes, prepared.fileName);
    if (this.attempt !== mine) return;
    if (!imported.ok) {
      this.reject(imported.rejection);
      return;
    }
    try {
      const outcome = await this.engine.load(imported.model, imported.notices);
      if (this.attempt !== mine) return;
      if (outcome.status === 'loaded') {
        this.dispatch({ type: 'loaded', workbook: { summary: outcome.summary, findings: outcome.findings } });
      } else {
        this.dispatch({ type: 'partial', partialLoad: outcome.partialLoad });
      }
    } catch (error) {
      // The failure event has already discarded the workbook. A `rejected` answer to a load does
      // not exist, so any other error is an unexpected one and is treated as a worker error.
      if (error instanceof EngineFailureError) return;
      const failure: EngineFailure = { kind: 'worker_error' };
      logEngineFailure(failure);
      this.dispatch({ type: 'engineFailed', failure });
    }
  }

  // Drop, name and size checks on the File (3.7, 3.1, 3.5), before any byte is read.
  private prepare(
    source: OpenSource,
  ): { bytesSource: BytesSource; fileName: string } | { rejection: ImportRejection } {
    if (source.kind === 'sample') {
      const entry = SAMPLE_WORKBOOKS.find((sample) => sample.id === source.id);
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

  private reject(rejection: ImportRejection): void {
    logImportRejection(rejection);
    this.dispatch({ type: 'importRejected', rejection });
  }

  private dispatch(event: WorkbookEvent): void {
    this.current = workbookReducer(this.current, event);
    for (const listener of [...this.listeners]) listener(this.current);
  }
}
