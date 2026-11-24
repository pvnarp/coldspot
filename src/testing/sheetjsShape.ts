import type { SheetJsDefinedName, SheetJsWorkbook } from '../import/toModel';

// Test helper: builds SheetJS-shaped objects so toModel is tested without zip bytes.

export interface ShapeSheet {
  readonly name: string;
  readonly hidden?: 0 | 1 | 2;
  readonly cells: Readonly<Record<string, Record<string, unknown>>>;
}

export interface ShapeOptions {
  readonly date1904?: boolean;
  readonly names?: readonly SheetJsDefinedName[];
}

export function sheetJsShape(sheets: readonly ShapeSheet[], options: ShapeOptions = {}): SheetJsWorkbook {
  const byName: Record<string, Record<string, unknown>> = {};
  for (const sheet of sheets) byName[sheet.name] = { ...sheet.cells, '!ref': 'A1' };
  return {
    SheetNames: sheets.map((sheet) => sheet.name),
    Sheets: byName,
    Workbook: {
      WBProps: { date1904: options.date1904 ?? false },
      Sheets: sheets.map((sheet) => ({ Hidden: sheet.hidden ?? 0 })),
      Names: options.names ?? [],
    },
  };
}
