import type { Finding } from '../model/findings';
import type { EngineFailure, ImportRejection } from '../model/rejections';
import type { PartialLoadMessage, WorkbookSummary } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';
import type { SampleId } from '../samples/manifest';

// What the page holds for a loaded workbook: its summary and its Findings (import notices plus
// engine Findings) and the Workbook_Model the service handed to the engine. Replacing it replaces
// all three (1.5, 14.1; rules-check CR-1).
export interface LoadedWorkbook {
  summary: WorkbookSummary;
  findings: Finding[];
  model: WorkbookModel;
  // The bundled sample this workbook came from. Set from the open source only, never from a
  // file's bytes or name, and absent for a file (rules-check CR-2).
  sampleId?: SampleId;
}

export interface WorkbookState {
  phase: 'empty' | 'loading' | 'ready';
  /** Kept while loading and after a rejection or partial load. */
  current: LoadedWorkbook | null;
  partialLoad: PartialLoadMessage | null;
  rejection: ImportRejection | null;
  engineFailure: EngineFailure | null;
}

export type WorkbookEvent =
  | { type: 'openStarted' }
  | { type: 'importRejected'; rejection: ImportRejection }
  | { type: 'loaded'; workbook: LoadedWorkbook }
  | { type: 'partial'; partialLoad: PartialLoadMessage }
  | { type: 'engineFailed'; failure: EngineFailure };

export const initialWorkbookState: WorkbookState = {
  phase: 'empty',
  current: null,
  partialLoad: null,
  rejection: null,
  engineFailure: null,
};

// The reducer of the design table "Workbook state (pure reducer)", with the Error Handling rule
// that a worker failure ends with one message (13.6). An engine failure clears an earlier import
// rejection, and the outcome of an open clears an engine failure that arrived while it was in
// flight (a run on the previous workbook can fail then), so the state never holds two messages
// (PR #34 review round 1, blocking 3; owner decision 2026-11-25, "Fix the group 20 review, models
// included").
export function workbookReducer(state: WorkbookState, event: WorkbookEvent): WorkbookState {
  switch (event.type) {
    case 'openStarted':
      return { ...state, phase: 'loading', partialLoad: null, rejection: null, engineFailure: null };
    case 'importRejected':
      return { ...state, rejection: event.rejection, engineFailure: null, phase: state.current ? 'ready' : 'empty' };
    case 'loaded':
      return { ...state, current: event.workbook, engineFailure: null, phase: 'ready' };
    case 'partial':
      return { ...state, partialLoad: event.partialLoad, engineFailure: null, phase: state.current ? 'ready' : 'empty' };
    case 'engineFailed':
      return { ...state, current: null, partialLoad: null, rejection: null, engineFailure: event.failure, phase: 'empty' };
  }
}
