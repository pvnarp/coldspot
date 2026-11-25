export type ImportRejection =
  | { code: 'bad_extension'; received: string; accepted: readonly ['.xlsx', '.xlsm'] }
  | { code: 'not_workbook' }
  | { code: 'unreadable' }
  | { code: 'password_protected' }
  | { code: 'too_large'; bytes: number; limitBytes: 10485760 }
  | { code: 'empty' }
  | { code: 'multiple_files'; count: number }
  | { code: 'import_timeout'; limitMs: 30000 }
  | { code: 'read_timeout'; step: 'reading the file'; limitMs: 15000 }
  | { code: 'fetch_timeout'; step: 'fetching the sample'; limitMs: 15000 }
  | { code: 'fetch_failed'; step: 'fetching the sample' };

export type ItemReasonCode =
  | 'unknown_sheet'
  | 'invalid_address'
  | 'formula_cell'
  | 'invalid_value'
  | 'duplicate_assignment'
  | 'empty_cell'
  | 'non_finite_number';

export const ITEM_REASON_ORDER: readonly ItemReasonCode[] = [
  'unknown_sheet',
  'invalid_address',
  'formula_cell',
  'invalid_value',
  'duplicate_assignment',
  'empty_cell',
  'non_finite_number',
];

export interface RejectedItem {
  list: 'inputs' | 'outputs';
  position: number;
  requestPosition: number;
  sheet: string;
  address: string;
  reasons: [ItemReasonCode, ...ItemReasonCode[]];
  firstPosition?: number;
}

export type ScenarioRejection =
  | { code: 'no_workbook' }
  | { code: 'invalid_request'; items: [RejectedItem, ...RejectedItem[]] };

// The code of a worker fault (design, Protocol). The protocol module of a later task reuses it.
export type FaultCode =
  | 'load_exception'
  | 'run_exception'
  | 'restore_exception'
  | 'out_of_memory'
  | 'license'
  | 'unexpected_message'
  | 'network_disabled'
  | 'rules_exception';

export type EngineFailure =
  | { kind: 'worker_error' }
  | { kind: 'worker_terminated' }
  | { kind: 'timeout'; afterMs: 10000 }
  | { kind: 'fault'; code: FaultCode }
  | { kind: 'unsupported_browser'; missing: 'Web Workers' };

// 8.1: "sheet N is a TYPE", "sheet N is null" (no article), "an" before an array and before a
// TYPE word that starts with a vowel.
export function describeSheetValue(value: unknown, requestPosition: number): string {
  if (value === null) return `sheet ${requestPosition} is null`;
  const type = Array.isArray(value) ? 'array' : typeof value;
  const article = /^[aeiou]/.test(type) ? 'an' : 'a';
  return `sheet ${requestPosition} is ${article} ${type}`;
}

const REASON_TEXT: Record<ItemReasonCode, string> = {
  unknown_sheet: 'unknown sheet',
  invalid_address: 'invalid address',
  formula_cell: 'formula cell',
  invalid_value: 'invalid value',
  duplicate_assignment: 'duplicate assignment',
  empty_cell: 'empty cell',
  non_finite_number: 'non-finite number',
};

// Display text only: a line break or another control character in a sheet name or address would
// split the one line of an item, so each is written as an escape. The item keeps its fields as given.
function escapeControls(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (char) => {
    switch (char) {
      case '\n':
        return '\\n';
      case '\r':
        return '\\r';
      case '\t':
        return '\\t';
      default:
        return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
    }
  });
}

function describeItem(item: RejectedItem): string {
  const list = item.list === 'inputs' ? 'Input' : 'Output';
  const reasons = item.reasons
    .map((reason) =>
      reason === 'duplicate_assignment' && item.firstPosition !== undefined
        ? `${REASON_TEXT[reason]} (the first assignment for this cell is input ${item.firstPosition})`
        : REASON_TEXT[reason],
    )
    .join(', ');
  return `${list} ${item.position}, ${escapeControls(item.sheet)}, cell ${escapeControls(item.address)}: ${reasons}.`;
}

// One line per entry. A rejection with no item entries has the one line of `no_workbook`.
export function describeRejection(rejection: ScenarioRejection): string[] {
  if (rejection.code === 'no_workbook') return ['No workbook is loaded.'];
  return rejection.items.map(describeItem);
}

function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export function describeImportRejection(rejection: ImportRejection): string {
  switch (rejection.code) {
    case 'bad_extension': {
      const what = rejection.received === 'no extension' ? 'has no extension' : `is ${rejection.received}`;
      return `Only ${rejection.accepted.join(' and ')} files can be opened. This file ${what}.`;
    }
    case 'not_workbook':
      return 'The content is not a supported workbook.';
    case 'unreadable':
      return 'The file could not be read.';
    case 'password_protected':
      return 'Password-protected files are not supported.';
    case 'too_large':
      return (
        `This file is ${(rejection.bytes / 1048576).toFixed(2)} MiB (${groupThousands(rejection.bytes)} bytes). ` +
        'The limit is 10 MiB (10 485 760 bytes).'
      );
    case 'empty':
      return 'The workbook is empty.';
    case 'multiple_files':
      return 'Only one workbook can be opened at a time.';
    case 'import_timeout':
      return 'The file took too long to read (more than 30 seconds).';
    case 'read_timeout':
      return 'Stopped reading the file: it took longer than 15 seconds. You can open the file again.';
    case 'fetch_timeout':
      return 'Stopped fetching the sample: it took longer than 15 seconds. You can select the sample again.';
    case 'fetch_failed':
      return 'Stopped fetching the sample: the request failed. You can select the sample again.';
  }
}

export function describeEngineFailure(failure: EngineFailure): string {
  switch (failure.kind) {
    case 'unsupported_browser':
      return 'The engine could not start because this browser does not support Web Workers. Open the file again in a browser that supports Web Workers.';
    case 'worker_error':
    case 'fault':
      // One text for every fault and for a top-level worker error (design, lockdown tests; 16.8). It
      // names the failure and no API, call or code. The code goes only to the console record.
      return 'The engine stopped because of an internal fault. Open the file again.';
    case 'worker_terminated':
      return 'The engine stopped because its worker ended unexpectedly. Open the file again.';
    case 'timeout':
      return 'The engine stopped because it did not answer within 10 seconds. Open the file again.';
  }
}
