import type { CellInput } from '../types';

/**
 * Named placeholder for a sample cell that does not exist yet. It fails binding
 * validation on purpose (no sheet is called '@pending'), so a bundled rule cannot
 * pass by accident before the sample sheets are built.
 */
export const PENDING: CellInput = { sheet: '@pending', address: '@pending' };

export interface AiBuiltCells {
  month1: CellInput;
  month2: CellInput;
  month3: CellInput;
  pay: CellInput;
}

/** Rep R07 of the planted pair. */
export interface PlantedCells {
  deal: CellInput;
  pay: CellInput;
}

export const AI_BUILT_CELLS: AiBuiltCells = {
  month1: PENDING,
  month2: PENDING,
  month3: PENDING,
  pay: PENDING,
};

export const CORRECT_CELLS: AiBuiltCells = {
  month1: PENDING,
  month2: PENDING,
  month3: PENDING,
  pay: PENDING,
};

/** Used by both planted copies. */
export const PLANTED_CELLS: PlantedCells = { deal: PENDING, pay: PENDING };
