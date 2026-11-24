import type { Finding } from './findings';
import type { SheetVisibility, WorkbookModel } from './workbook';

// What the app shows once every sheet of a workbook is loaded (1.4).
export interface WorkbookSummary {
  fileName: string;
  sheets: { name: string; visibility: SheetVisibility; formulaCellCount: number }[];
}

export interface FailedSheet {
  name: string;
  reason: 'too_large' | 'duplicate_name' | 'out_of_range';
}

export interface PartialLoadMessage {
  kind: 'partialLoad';
  /** The file that failed to load fully. */
  fileName: string;
  failedSheets: { name: string; reason: FailedSheet['reason'] }[];
  /** Plain-words message. */
  text: string;
}

export type LoadOutcome =
  | { status: 'loaded'; summary: WorkbookSummary; findings: Finding[] }
  | { status: 'partial'; partialLoad: PartialLoadMessage };

// Sheet names in model order, hidden sheets included. An array formula is one formula cell in the
// model (the anchor only), so it counts once however many cells its range covers (1.4).
export function summarize(model: WorkbookModel): WorkbookSummary {
  return {
    fileName: model.fileName,
    sheets: model.sheets.map((sheet) => ({
      name: sheet.name,
      visibility: sheet.visibility,
      formulaCellCount: sheet.cells.filter((cell) => cell.kind === 'formula').length,
    })),
  };
}

function describeFailedReason(reason: FailedSheet['reason']): string {
  switch (reason) {
    case 'too_large':
      return 'the sheet is too large to load';
    case 'duplicate_name':
      return 'its name is the same as another sheet name when letter case is ignored';
    case 'out_of_range':
      return 'a cell is outside columns A to XFD or rows 1 to 1 048 576';
  }
}

// The wording has no template in the spec. It states what 1.6 and 14.6 require: the file was
// loaded only in part, each sheet that did not load is named, and the file is not loaded.
export function describePartialLoad(fileName: string, failedSheets: readonly FailedSheet[]): PartialLoadMessage {
  const list = failedSheets
    .map((sheet) => `"${sheet.name}" (${describeFailedReason(sheet.reason)})`)
    .join('; ');
  const noun = failedSheets.length === 1 ? 'This sheet' : 'These sheets';
  return {
    kind: 'partialLoad',
    fileName,
    failedSheets: failedSheets.map((sheet) => ({ name: sheet.name, reason: sheet.reason })),
    text:
      `The file "${fileName}" was loaded only in part, so it was not opened. ` +
      `${noun} did not load: ${list}.`,
  };
}
