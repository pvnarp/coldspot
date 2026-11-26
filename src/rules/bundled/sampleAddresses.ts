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
  month1: { sheet: 'Tracker', address: 'B19' },
  month2: { sheet: 'Tracker', address: 'B20' },
  month3: { sheet: 'Tracker', address: 'B21' },
  pay: { sheet: 'Tracker', address: 'M21' },
};

export const CORRECT_CELLS: AiBuiltCells = {
  month1: { sheet: 'Tracker', address: 'B19' },
  month2: { sheet: 'Tracker', address: 'B20' },
  month3: { sheet: 'Tracker', address: 'B21' },
  pay: { sheet: 'Tracker', address: 'M21' },
};

/** Used by both planted copies. */
export const PLANTED_CELLS: PlantedCells = {
  deal: { sheet: 'Deals', address: 'B13' },
  pay: { sheet: 'Statement', address: 'C8' },
};
