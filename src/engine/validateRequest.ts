import { parseCellAddress } from '../model/address';
import { describeSheetValue } from '../model/rejections';
import type { ItemReasonCode, RejectedItem, ScenarioRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';
import type { LoadedWorkbook } from './loadWorkbook';

// What validation reads from a loaded workbook: the sheet keys and the live `cellKind` query.
export type ValidationTarget = Pick<LoadedWorkbook, 'sheetKeys' | 'cellKind'>;

// Thrown by `validateRequest`. It carries the one rejection and nothing else (design, Error
// Handling: `ScenarioRejectedError`).
export class ScenarioRejectedError extends Error {
  readonly rejection: ScenarioRejection;

  constructor(rejection: ScenarioRejection) {
    super(rejection.code);
    this.name = 'ScenarioRejectedError';
    this.rejection = rejection;
  }
}

function isValidValue(value: unknown): boolean {
  return (
    value === null || typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
  );
}

function writtenSheet(sheet: unknown, requestPosition: number): string {
  return typeof sheet === 'string' ? sheet : describeSheetValue(sheet, requestPosition);
}

function writtenAddress(address: unknown): string {
  return typeof address === 'string' ? address : `<${typeof address}>`;
}

// Checks every item of the request against every check that applies to it (design, "Validation",
// 8.1 to 8.10) and throws one rejection that lists each invalid item once, inputs first and then
// outputs, each with every reason in ITEM_REASON_ORDER. It never writes to the engine and never
// reads the request's objects beyond the four fields it names. With no workbook it throws
// `no_workbook` with no entries (8.5).
export function validateRequest(request: ScenarioRequest, loaded: ValidationTarget | undefined): void {
  if (loaded === undefined) throw new ScenarioRejectedError({ code: 'no_workbook' });

  const items: RejectedItem[] = [];
  // Normalized cell (sheet key and canonical address) to the position of the first assignment.
  const firstAssignment = new Map<string, number>();

  const check = (
    list: 'inputs' | 'outputs',
    position: number,
    requestPosition: number,
    sheet: unknown,
    address: unknown,
    input: { value: unknown } | null,
  ): void => {
    const reasons = new Set<ItemReasonCode>();
    const sheetKey = typeof sheet === 'string' ? sheet.toLowerCase() : undefined;
    const sheetKnown = sheetKey !== undefined && loaded.sheetKeys.has(sheetKey);
    const parsed = parseCellAddress(address);
    let firstPosition: number | undefined;

    if (!sheetKnown) reasons.add('unknown_sheet');
    if (!parsed.ok) reasons.add('invalid_address');

    if (input !== null) {
      const kind = sheetKnown && parsed.ok ? loaded.cellKind(sheet as string, parsed.canonical) : undefined;
      if (kind === 'formula') reasons.add('formula_cell');
      if (!isValidValue(input.value)) reasons.add('invalid_value');
      if (sheetKey !== undefined && parsed.ok) {
        const normalized = JSON.stringify([sheetKey, parsed.canonical]);
        const first = firstAssignment.get(normalized);
        if (first === undefined) {
          firstAssignment.set(normalized, position);
        } else {
          reasons.add('duplicate_assignment');
          firstPosition = first;
        }
      }
      if (sheetKnown && parsed.ok && kind === undefined) reasons.add('empty_cell');
      if (typeof input.value === 'number' && !Number.isFinite(input.value)) reasons.add('non_finite_number');
    }

    const ordered = [...reasons];
    const [head, ...tail] = ordered;
    if (head === undefined) return;
    // The checks above run in the order of ITEM_REASON_ORDER, so the set is already in that order.
    const item: RejectedItem = {
      list,
      position,
      requestPosition,
      sheet: writtenSheet(sheet, requestPosition),
      address: writtenAddress(address),
      reasons: [head, ...tail],
    };
    if (firstPosition !== undefined) item.firstPosition = firstPosition;
    items.push(item);
  };

  request.inputs.forEach((input, index) => {
    check('inputs', index + 1, index + 1, input.sheet, input.address, input);
  });
  request.outputs.forEach((output, index) => {
    check('outputs', index + 1, request.inputs.length + index + 1, output.sheet, output.address, null);
  });

  const [head, ...tail] = items;
  if (head !== undefined) throw new ScenarioRejectedError({ code: 'invalid_request', items: [head, ...tail] });
}
