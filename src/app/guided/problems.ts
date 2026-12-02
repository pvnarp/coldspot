// The File_Problem text and its Suggested_Fix (spec 3, Requirement 4; design, Components, Step 1).
// Pure: no React. The text is spec 1's, unchanged. The fix is a fixed table with one entry per
// code, so it holds no file name, no cell value and no file content (criterion 9).

import { describeEngineFailure, describeImportRejection } from '../../model/rejections';
import type { EngineFailure, ImportRejection } from '../../model/rejections';
import type { Finding } from '../../model/findings';
import type { Problem } from './screenTypes';

export const NO_FORMULAS_TEXT = 'This workbook has no formulas, so there is nothing to check. Coldspot tests formulas.';
export const NO_FORMULAS_FIX = 'Open a sheet that calculates something, or try the sample.';
export const MACROS_SENTENCE = 'Results cover the formulas only.';

const SMALLER_COPY = 'Save a smaller copy, or remove sheets you do not need, and open it again.';
const WRONG_TYPE = 'Save the sheet as an .xlsx file and open that file.';

function rejectionFix(rejection: ImportRejection): string {
  switch (rejection.code) {
    case 'too_large':
      return SMALLER_COPY;
    case 'bad_extension':
    case 'not_workbook':
      return WRONG_TYPE;
    case 'unreadable':
      return 'Check that the file opens in your spreadsheet program, save a fresh copy as .xlsx and open that copy.';
    case 'password_protected':
      return 'Remove the password in your spreadsheet program, save a copy and open the copy.';
    case 'empty':
      return 'Open a workbook that has at least one sheet with cells in it.';
    case 'multiple_files':
      return 'Choose one workbook and open it.';
    case 'import_timeout':
      return SMALLER_COPY;
    case 'read_timeout':
      return 'Choose the file again.';
    case 'fetch_timeout':
      return 'Choose the sample again.';
    case 'fetch_failed':
      return 'Check your connection and choose the sample again.';
  }
}

function failureFix(failure: EngineFailure): string {
  switch (failure.kind) {
    case 'unsupported_browser':
      return 'Use a browser that supports Web Workers.';
    case 'worker_error':
    case 'fault':
    case 'timeout':
      return 'Choose the file again.';
  }
}

export function problemFor(input: ImportRejection | EngineFailure | 'no_formulas'): Problem {
  if (input === 'no_formulas') return { text: NO_FORMULAS_TEXT, fix: NO_FORMULAS_FIX };
  // Not `'code' in input`: the `fault` failure carries a `code` too. Only a failure has `kind`.
  if ('kind' in input) return { text: describeEngineFailure(input), fix: failureFix(input) };
  return { text: describeImportRejection(input), fix: rejectionFix(input) };
}

/** The Macros_Warning text: the spec 1 notice unchanged, then the fixed sentence (criterion 3). */
export function macrosWarningText(notice: string): string {
  return `${notice} ${MACROS_SENTENCE}`;
}

/** The spec 1 macros notice, if the loaded workbook carries one (Requirement 4, criterion 3). */
export function macrosNotice(findings: readonly Finding[]): string | null {
  for (const finding of findings) {
    if (finding.kind === 'outOfScope' && finding.feature === 'macros') return finding.message;
  }
  return null;
}
