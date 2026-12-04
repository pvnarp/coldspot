// A slot's text may name its sheet: "Tracker!B20" or "'My sheet'!B20" (spec cold-read-design,
// Requirement 34, criterion 24). The text before the "!" is the sheet and the text after it is the cell
// or range. A text with no sheet part (no "!", or nothing before it) is returned as typed with no sheet,
// so the slot's own sheet choice applies. The split does not judge either part: a sheet the workbook
// lacks, or an address that is not one, is found later by `validateBinding`. Pure: no DOM or React.

export interface SheetSplit {
  /** The sheet named in the text, or null when the text names none. */
  sheet: string | null;
  /** The text after the sheet, or the whole text when none is named. */
  rest: string;
}

export function splitSheetText(text: string): SheetSplit {
  if (text.startsWith("'")) {
    let name = '';
    let i = 1;
    while (i < text.length) {
      const ch = text.charAt(i);
      if (ch === "'") {
        if (text.charAt(i + 1) === "'") {
          name += "'";
          i += 2;
          continue;
        }
        if (text.charAt(i + 1) === '!' && name !== '') return { sheet: name, rest: text.slice(i + 2) };
        return { sheet: null, rest: text };
      }
      name += ch;
      i += 1;
    }
    return { sheet: null, rest: text };
  }
  const bang = text.indexOf('!');
  if (bang <= 0) return { sheet: null, rest: text };
  return { sheet: text.slice(0, bang), rest: text.slice(bang + 1) };
}
