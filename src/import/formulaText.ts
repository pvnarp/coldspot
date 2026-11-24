import { locateWorksheets, readAttributes, unescapeFormulaXml, type ReadText } from './packageXml';
import { CELL_ELEMENT, FORMULA_ELEMENT } from './sharedFormulas';
import type { SheetJsWorkbook } from './toModel';

// SheetJS 0.20.3 decodes a numeric character reference with String.fromCharCode, so `&#x1F600;`
// becomes U+F600, and it folds a run of line breaks such as CR CR LF into fewer breaks. For each
// ordinary formula whose XML text holds a character reference or a CR, this module replaces the
// formula text SheetJS returned with the text decoded here from the worksheet XML. Line breaks are
// left as written (CR stays CR); toModel then turns each CRLF, lone CR or lone LF into one LF.
//
// Limits: only a cell that SheetJS already gave a formula is changed, and only when its text holds
// `&#` or a CR or a CDATA section, so every other formula keeps the text SheetJS returned. A shared master is decoded
// here too, and its followers are given text by the shared formula module. Data table cells are
// left to their own module. The decoder is a text reader, not an XML parser. It decodes the way SheetJS does for a
// shared master (references and `_xHHHH_` escapes, each in one pass) and keeps CDATA content as written.

function needsDecoding(text: string): boolean {
  return text.includes('&#') || text.includes('\r') || text.includes('<![CDATA[');
}

// A workbook whose formulas with character references or CRs hold the text the XML spells.
export function restoreFormulaText(
  workbook: SheetJsWorkbook,
  names: readonly string[],
  readText: ReadText,
): SheetJsWorkbook {
  const sheets: Record<string, Readonly<Record<string, unknown>> | undefined> = { ...workbook.Sheets };
  for (const located of locateWorksheets(workbook, names, readText)) {
    const xml = readText(located.part);
    if (xml === undefined || !needsDecoding(xml)) continue;
    let fixed: Record<string, unknown> | undefined;
    for (const cell of xml.matchAll(CELL_ELEMENT)) {
      const body = cell[2];
      if (body === undefined) continue;
      const formula = FORMULA_ELEMENT.exec(body);
      const text = formula?.[2] ?? '';
      if (formula === null || text === '' || !needsDecoding(text)) continue;
      if (readAttributes(formula[1] ?? '').get('t') === 'dataTable') continue;
      const address = readAttributes(cell[1] ?? '').get('r');
      const existing = address === undefined ? undefined : located.sheet[address];
      if (address === undefined || typeof existing !== 'object' || existing === null) continue;
      const record = existing as Record<string, unknown>;
      if (typeof record['f'] !== 'string') continue;
      fixed ??= { ...located.sheet };
      fixed[address] = { ...record, f: unescapeFormulaXml(text) };
    }
    if (fixed !== undefined) sheets[located.name] = fixed;
  }
  return { ...workbook, Sheets: sheets };
}
