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

export const FAULT_CODES: readonly FaultCode[] = [
  'load_exception',
  'run_exception',
  'restore_exception',
  'out_of_memory',
  'license',
  'unexpected_message',
  'network_disabled',
];

export type FaultCategory = 'engine' | 'import' | 'protocol';

export const FAULT_CATEGORIES: readonly FaultCategory[] = ['engine', 'import', 'protocol'];

// A fault response carries no Cell_Results and no Run_Duration.
export interface Fault {
  category: FaultCategory;
  code: FaultCode;
}

export type EngineRequest =
  | { id: number; type: 'load'; model: WorkbookModel }
  | { id: number; type: 'run'; request: ScenarioRequest };

export type EngineResponse =
  | { id: number; type: 'loaded'; summary: WorkbookSummary; findings: Finding[] }
  | { id: number; type: 'partial'; partialLoad: PartialLoadMessage }
  | { id: number; type: 'ran'; outcome: ScenarioOutcome }
  | { id: number; type: 'rejected'; rejection: ScenarioRejection }
  | { id: number; type: 'fault'; fault: Fault };

export type ImportRequest = { id: number; type: 'import'; bytes: ArrayBuffer; fileName: string };

// No timeout variant: import_timeout is produced only by the ImportClient timer.
export type ImportResponse =
  | { id: number; type: 'imported'; model: WorkbookModel; notices: Finding[] }
  | { id: number; type: 'import_rejected'; rejection: ImportRejection }
  | { id: number; type: 'fault'; fault: Fault };
