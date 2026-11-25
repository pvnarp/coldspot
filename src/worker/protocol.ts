import type { Finding } from '../model/findings';
import type { FaultCode } from '../model/rejections';
import type { ImportRejection, ScenarioRejection } from '../model/rejections';
import type { ScenarioOutcome, ScenarioRequest } from '../model/results';
import type { PartialLoadMessage, WorkbookSummary } from '../model/summary';
import type { WorkbookModel } from '../model/workbook';

// Messages between the page and the two workers. Every member is structured-clone safe. Only
// ImportRequest.bytes is not plain data (an ArrayBuffer posted as a transfer); every other member
// of every valid message passes isPlainData. Library error text never crosses: a fault carries
// only a category and a code.

// FaultCode is defined next to EngineFailure, which also carries it. It is re-exported here so the
// protocol is the one place a worker host imports it from.
export type { FaultCode };

// The codes a worker can send. The worker clients read only these from a worker reply, so the
// worker protocol stays as spec 1 built it (rules-check design, "Worker protocol ... None. As is";
// PR #42 review round 1, blocking).
export const WORKER_FAULT_CODES: readonly FaultCode[] = Object.freeze([
  'load_exception',
  'run_exception',
  'restore_exception',
  'out_of_memory',
  'license',
  'unexpected_message',
  'network_disabled',
] as const satisfies readonly FaultCode[]);

// Every Fault code: the worker codes and rules_exception, which only the page's rules code logs
// (rules-check CR-5).
export const FAULT_CODES: readonly FaultCode[] = Object.freeze([
  ...WORKER_FAULT_CODES,
  'rules_exception',
] as const satisfies readonly FaultCode[]);

export type FaultCategory = 'engine' | 'import' | 'protocol' | 'rules';

export const FAULT_CATEGORIES: readonly FaultCategory[] = Object.freeze([
  'engine',
  'import',
  'protocol',
  'rules',
] as const satisfies readonly FaultCategory[]);

// A fault response carries no Cell_Results and no Run_Duration.
export interface Fault {
  category: FaultCategory;
  code: FaultCode;
}

export type EngineRequest =
  | { id: number; type: 'load'; model: WorkbookModel; notices: Finding[] }
  | { id: number; type: 'run'; request: ScenarioRequest };

// A branch that carries no run result. The three fields are declared as optional never, so a value
// that already has them (a spread from a successful reply, or a variable) does not fit the branch.
type NoRunResult = { outcome?: never; results?: never; runDurationMs?: never };

export type EngineResponse =
  | ({ id: number; type: 'loaded'; summary: WorkbookSummary; findings: Finding[] } & NoRunResult)
  | ({ id: number; type: 'partial'; partialLoad: PartialLoadMessage } & NoRunResult)
  | { id: number; type: 'ran'; outcome: ScenarioOutcome }
  | ({ id: number; type: 'rejected'; rejection: ScenarioRejection } & NoRunResult)
  | ({ id: number; type: 'fault'; fault: Fault } & NoRunResult);

export type ImportRequest = { id: number; type: 'import'; bytes: ArrayBuffer; fileName: string };

// The rejections the Import_Worker can answer with. Five codes are produced only on the page: the
// three timeout codes (the ImportClient timer for import_timeout, boundedBytes for read_timeout and
// fetch_timeout), multiple_files (detected before any file is read) and fetch_failed (no import
// starts). A worker answer cannot carry them. ImportRejection itself is unchanged.
export type WorkerImportRejection = Exclude<
  ImportRejection,
  { code: 'import_timeout' | 'read_timeout' | 'fetch_timeout' | 'multiple_files' | 'fetch_failed' }
>;

// No timeout variant: import_timeout is produced only by the ImportClient timer.
export type ImportResponse =
  | ({ id: number; type: 'imported'; model: WorkbookModel; notices: Finding[] } & NoRunResult)
  | ({ id: number; type: 'import_rejected'; rejection: WorkerImportRejection } & NoRunResult)
  | ({ id: number; type: 'fault'; fault: Fault } & NoRunResult);
