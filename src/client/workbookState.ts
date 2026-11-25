import type { Finding } from '../model/findings';
import type { EngineFailure, ImportRejection } from '../model/rejections';
import type { PartialLoadMessage, WorkbookSummary } from '../model/summary';

// What the page holds for a loaded workbook: its summary and its Findings (import notices plus
// engine Findings). Replacing it replaces both (1.5, 14.1).
export interface LoadedWorkbook {
  summary: WorkbookSummary;
  findings: Finding[];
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

// The reducer of the design table "Workbook state (pure reducer)".
export function workbookReducer(state: WorkbookState, event: WorkbookEvent): WorkbookState {
  switch (event.type) {
    case 'openStarted':
      return { ...state, phase: 'loading', partialLoad: null, rejection: null, engineFailure: null };
    case 'importRejected':
      return { ...state, rejection: event.rejection, phase: state.current ? 'ready' : 'empty' };
    case 'loaded':
      return { ...state, current: event.workbook, phase: 'ready' };
    case 'partial':
      return { ...state, partialLoad: event.partialLoad, phase: state.current ? 'ready' : 'empty' };
    case 'engineFailed':
      return { ...state, current: null, partialLoad: null, engineFailure: event.failure, phase: 'empty' };
  }
}
