/**
 * Where the rules check takes the number format code of a cell from
 * (design, "Supported number formats"; Requirement 2, criterion 14).
 */

export interface NumberFormatSource {
  /** The format code of the cell, or `undefined` when it has none. */
  formatOf(sheet: string, address: string): string | undefined;
}

/**
 * The source used today: the importer keeps no number formats, so every cell
 * has none and every number is written as a Plain_Number (design, S1).
 */
export const noNumberFormats: NumberFormatSource = {
  formatOf: (): string | undefined => undefined,
};
