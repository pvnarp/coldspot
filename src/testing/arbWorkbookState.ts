import fc from 'fast-check';
import type { LoadedWorkbook, WorkbookState } from '../client/workbookState';
import type { EngineFailure, ImportRejection } from '../model/rejections';
import type { PartialLoadMessage } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';

// Generators and plain builders of `WorkbookState` for the guided page tests (spec 3, tasks 4.2
// and 4.5). A loaded workbook here holds a summary with chosen formula cell counts and an empty
// model, because the navigation code reads only `summary.sheets[].formulaCellCount`.

export function emptyModel(fileName = 'generated.xlsx'): WorkbookModel {
  return { fileName, date1904: false, sheets: [], names: [], externalLinks: [] };
}

export function loadedWith(formulaCounts: readonly number[], fileName = 'generated.xlsx'): LoadedWorkbook {
  return {
    summary: {
      fileName,
      sheets: formulaCounts.map((formulaCellCount, i) => ({
        name: `Sheet${i + 1}`,
        visibility: 'visible' as const,
        formulaCellCount,
      })),
    },
    findings: [],
    model: emptyModel(fileName),
  };
}

export const REJECTION: ImportRejection = { code: 'not_workbook' };
export const ENGINE_FAILURE: EngineFailure = { kind: 'worker_error' };
export const PARTIAL_LOAD: PartialLoadMessage = {
  kind: 'partialLoad',
  fileName: 'generated.xlsx',
  failedSheets: [{ name: 'Big', reason: 'too_large' }],
  text: 'One sheet was too large.',
};

export const EMPTY_WORK: WorkbookState = {
  phase: 'empty',
  current: null,
  partialLoad: null,
  rejection: null,
  engineFailure: null,
};

export function workWith(patch: Partial<WorkbookState>): WorkbookState {
  return { ...EMPTY_WORK, ...patch };
}

const arbCounts: fc.Arbitrary<number[]> = fc.array(fc.nat({ max: 5 }), { minLength: 0, maxLength: 3 });

const arbLoaded: fc.Arbitrary<LoadedWorkbook> = arbCounts.map((counts) => loadedWith(counts));

const arbRejection: fc.Arbitrary<ImportRejection> = fc.constantFrom<ImportRejection>(
  { code: 'not_workbook' },
  { code: 'empty' },
  { code: 'unreadable' },
  { code: 'password_protected' },
  { code: 'multiple_files', count: 2 },
);

const arbFailure: fc.Arbitrary<EngineFailure> = fc.constantFrom<EngineFailure>(
  { kind: 'worker_error' },
  { kind: 'timeout', afterMs: 10000 },
  { kind: 'unsupported_browser', missing: 'Web Workers' },
);

// Every kind of state the page can hold: empty, loading (with and without an earlier workbook),
// ready with and without Formula_Cells, a rejection (with and without a loaded workbook), an
// engine failure (which clears the workbook), and a partial load. Some states are not reachable
// through `workbookReducer`; the function under test is total, so they are kept on purpose.
export const arbWorkbookState: fc.Arbitrary<WorkbookState> = fc.oneof(
  fc.constant(EMPTY_WORK),
  fc.option(arbLoaded, { nil: null }).map((current) => workWith({ phase: 'loading', current })),
  arbLoaded.map((current) => workWith({ phase: 'ready', current })),
  fc.tuple(fc.option(arbLoaded, { nil: null }), arbRejection).map(([current, rejection]) =>
    workWith({ phase: current ? 'ready' : 'empty', current, rejection }),
  ),
  fc.tuple(arbFailure, fc.constantFrom<'empty' | 'loading' | 'ready'>('empty', 'loading', 'ready'), fc.option(arbLoaded, { nil: null })).map(
    ([engineFailure, phase, current]) => workWith({ phase, current, engineFailure }),
  ),
  fc.tuple(fc.option(arbLoaded, { nil: null })).map(([current]) =>
    workWith({ phase: current ? 'ready' : 'empty', current, partialLoad: PARTIAL_LOAD }),
  ),
);
