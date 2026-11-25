import { describe, expect, it } from 'vitest';
import type { Finding } from '../model/findings';
import type { EngineFailure, ImportRejection } from '../model/rejections';
import { isPlainData } from '../model/isPlainData';
import { describePartialLoad } from '../model/summary';
import {
  initialWorkbookState,
  workbookReducer,
  type LoadedWorkbook,
  type WorkbookEvent,
  type WorkbookState,
} from './workbookState';

const finding: Finding = {
  kind: 'outOfScope',
  feature: 'macros',
  message: 'm',
};
const first: LoadedWorkbook = {
  summary: { fileName: 'a.xlsx', sheets: [{ name: 'S', visibility: 'visible', formulaCellCount: 1 }] },
  findings: [finding],
  model: {
    fileName: 'a.xlsx',
    date1904: false,
    sheets: [{ name: 'S', visibility: 'visible', cells: [{ address: 'A1', kind: 'formula', formula: '1+1' }] }],
    names: [],
    externalLinks: [],
  },
};
const second: LoadedWorkbook = {
  summary: { fileName: 'b.xlsx', sheets: [] },
  findings: [],
  model: { fileName: 'b.xlsx', date1904: false, sheets: [], names: [], externalLinks: [] },
};
const partialLoad = describePartialLoad('c.xlsx', [{ name: 'S', reason: 'too_large' }]);
const rejection: ImportRejection = { code: 'import_timeout', limitMs: 30000 };
const failure: EngineFailure = { kind: 'worker_error' };

function run(events: WorkbookEvent[], from: WorkbookState = initialWorkbookState): WorkbookState {
  return events.reduce(workbookReducer, from);
}

describe('workbookReducer', () => {
  it('starts empty', () => {
    expect(initialWorkbookState).toEqual({
      phase: 'empty',
      current: null,
      partialLoad: null,
      rejection: null,
      engineFailure: null,
    });
  });

  it('openStarted sets loading, clears the notices and keeps the workbook', () => {
    const before: WorkbookState = {
      phase: 'ready',
      current: first,
      partialLoad,
      rejection,
      engineFailure: failure,
    };
    expect(workbookReducer(before, { type: 'openStarted' })).toEqual({
      phase: 'loading',
      current: first,
      partialLoad: null,
      rejection: null,
      engineFailure: null,
    });
  });

  it('importRejected keeps the workbook and shows ready', () => {
    const state = run([
      { type: 'openStarted' },
      { type: 'loaded', workbook: first },
      { type: 'openStarted' },
      { type: 'importRejected', rejection },
    ]);
    expect(state).toEqual({ phase: 'ready', current: first, partialLoad: null, rejection, engineFailure: null });
  });

  it('importRejected with no workbook shows the empty state with no Findings', () => {
    const state = run([{ type: 'openStarted' }, { type: 'importRejected', rejection }]);
    expect(state).toEqual({ phase: 'empty', current: null, partialLoad: null, rejection, engineFailure: null });
  });

  it('accepts every timeout and fetch rejection', () => {
    const list: ImportRejection[] = [
      { code: 'import_timeout', limitMs: 30000 },
      { code: 'read_timeout', step: 'reading the file', limitMs: 15000 },
      { code: 'fetch_timeout', step: 'fetching the sample', limitMs: 15000 },
      { code: 'fetch_failed', step: 'fetching the sample' },
    ];
    for (const r of list) {
      expect(run([{ type: 'importRejected', rejection: r }]).rejection).toEqual(r);
    }
  });

  it('loaded replaces the workbook and its Findings', () => {
    const state = run([
      { type: 'loaded', workbook: first },
      { type: 'openStarted' },
      { type: 'loaded', workbook: second },
    ]);
    expect(state.current).toBe(second);
    expect(state.current?.findings).toEqual([]);
    expect(state.phase).toBe('ready');
  });

  it('partial keeps the workbook and sets the entry', () => {
    const state = run([
      { type: 'loaded', workbook: first },
      { type: 'openStarted' },
      { type: 'partial', partialLoad },
    ]);
    expect(state).toEqual({ phase: 'ready', current: first, partialLoad, rejection: null, engineFailure: null });
  });

  it('partial with no workbook shows the empty state with no Findings', () => {
    const state = run([{ type: 'openStarted' }, { type: 'partial', partialLoad }]);
    expect(state).toEqual({ phase: 'empty', current: null, partialLoad, rejection: null, engineFailure: null });
  });

  it('the partial entry lasts until the next open starts', () => {
    const state = run([{ type: 'partial', partialLoad }, { type: 'importRejected', rejection }]);
    expect(state.partialLoad).toBe(partialLoad);
    expect(workbookReducer(state, { type: 'openStarted' }).partialLoad).toBeNull();
  });

  it('engineFailed discards the workbook, Findings and partial entry', () => {
    const state = run([
      { type: 'loaded', workbook: first },
      { type: 'partial', partialLoad },
      { type: 'engineFailed', failure },
    ]);
    expect(state).toEqual({ phase: 'empty', current: null, partialLoad: null, rejection: null, engineFailure: failure });
  });

  it('loaded stores the model it is given', () => {
    const state = run([{ type: 'loaded', workbook: first }]);
    expect(state.current?.model).toBe(first.model);
  });

  it('a rejected open and a partial open keep the same object and the same model', () => {
    const loaded = run([{ type: 'loaded', workbook: first }]);
    const rejected = run([{ type: 'openStarted' }, { type: 'importRejected', rejection }], loaded);
    expect(rejected.current).toBe(loaded.current);
    expect(rejected.current?.model).toBe(first.model);
    const partial = run([{ type: 'openStarted' }, { type: 'partial', partialLoad }], loaded);
    expect(partial.current).toBe(loaded.current);
    expect(partial.current?.model).toBe(first.model);
  });

  it('an engine failure drops the model with the workbook', () => {
    const state = run([{ type: 'loaded', workbook: first }, { type: 'engineFailed', failure }]);
    expect(state.current).toBeNull();
  });

  it('the stored model is plain data', () => {
    expect(isPlainData(run([{ type: 'loaded', workbook: first }]).current?.model)).toBe(true);
  });

  it('does not change the state it is given', () => {
    const before = run([{ type: 'loaded', workbook: first }]);
    const copy = structuredClone(before);
    workbookReducer(before, { type: 'engineFailed', failure });
    expect(before).toEqual(copy);
  });
});
