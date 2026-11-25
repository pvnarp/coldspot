import type { ItemReasonCode, RejectedItem, ScenarioRejection } from '../model/rejections';
import type { ScenarioRequest } from '../model/results';

// A separately written reference for `validateRequest`. It does not import the address parser, the
// rejection helpers or the engine code. It reads the requirements 8.1 to 8.10 directly, one
// question at a time, and finds duplicates by looking back over the earlier inputs.

export interface ReferenceWorld {
  // Lower-cased names of the sheets in the workbook.
  sheetKeys: ReadonlySet<string>;
  // The kind at a cell, by lower-cased sheet name and upper case address without dollar signs.
  kindAt(sheetKey: string, address: string): 'constant' | 'formula' | undefined;
}

interface Normal {
  sheetKey: string;
  address: string;
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

// Column letters and row of a one-cell A1 address, or null. Dollar signs may stand before the
// column and before the row. No leading zero in the row. Columns A to XFD, rows 1 to 1 048 576.
function readAddress(text: unknown): { address: string } | null {
  if (typeof text !== 'string') return null;
  let rest = text;
  if (rest.startsWith('$')) rest = rest.slice(1);
  let letters = '';
  while (rest.length > 0 && /^[A-Za-z]$/.test(rest.charAt(0))) {
    letters += rest.charAt(0).toUpperCase();
    rest = rest.slice(1);
  }
  if (rest.startsWith('$')) rest = rest.slice(1);
  if (letters.length < 1 || letters.length > 3) return null;
  if (!/^[1-9][0-9]*$/.test(rest)) return null;
  const row = Number.parseInt(rest, 10);
  if (row > 1048576) return null;
  let column = 0;
  for (const letter of letters) column = column * 26 + LETTERS.indexOf(letter) + 1;
  if (column > 16384) return null;
  return { address: letters + String(row) };
}

function normalOf(sheet: unknown, address: unknown): Normal | null {
  const cell = readAddress(address);
  if (typeof sheet !== 'string' || cell === null) return null;
  return { sheetKey: sheet.toLowerCase(), address: cell.address };
}

function sameNormal(a: Normal | null, b: Normal | null): boolean {
  return a !== null && b !== null && a.sheetKey === b.sheetKey && a.address === b.address;
}

function phraseForSheet(value: unknown, n: number): string {
  if (value === null) return `sheet ${n} is null`;
  const word = Array.isArray(value) ? 'array' : typeof value;
  const article = 'aeiou'.includes(word.charAt(0)) ? 'an' : 'a';
  return `sheet ${n} is ${article} ${word}`;
}

export function referenceValidation(
  request: ScenarioRequest,
  world: ReferenceWorld | null,
): ScenarioRejection | null {
  if (world === null) return { code: 'no_workbook' };
  const inputs: readonly Record<string, unknown>[] = request.inputs as unknown as Record<string, unknown>[];
  const outputs: readonly Record<string, unknown>[] = request.outputs as unknown as Record<string, unknown>[];
  const all = [
    ...inputs.map((item, i) => ({ item, list: 'inputs' as const, position: i + 1, n: i + 1 })),
    ...outputs.map((item, i) => ({ item, list: 'outputs' as const, position: i + 1, n: inputs.length + i + 1 })),
  ];

  const rejected: RejectedItem[] = [];
  all.forEach((entry, index) => {
    const { item, list, position, n } = entry;
    const sheet = item['sheet'];
    const address = item['address'];
    const here = normalOf(sheet, address);
    const sheetExists = typeof sheet === 'string' && world.sheetKeys.has(sheet.toLowerCase());
    const cell = readAddress(address);
    const isInput = list === 'inputs';
    const kind =
      sheetExists && cell !== null && typeof sheet === 'string'
        ? world.kindAt(sheet.toLowerCase(), cell.address)
        : undefined;
    const value = item['value'];
    const validValue =
      value === null || typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean';

    // The first earlier input that names the same cell, if any.
    let firstPosition: number | undefined;
    if (isInput && here !== null) {
      for (let before = 0; before < index; before += 1) {
        const earlier = all[before];
        if (earlier !== undefined && earlier.list === 'inputs' && sameNormal(here, normalOf(earlier.item['sheet'], earlier.item['address']))) {
          firstPosition = earlier.position;
          break;
        }
      }
    }

    const flags: [ItemReasonCode, boolean][] = [
      ['unknown_sheet', !sheetExists],
      ['invalid_address', cell === null],
      ['formula_cell', isInput && kind === 'formula'],
      ['invalid_value', isInput && !validValue],
      ['duplicate_assignment', isInput && firstPosition !== undefined],
      ['empty_cell', isInput && sheetExists && cell !== null && kind === undefined],
      ['non_finite_number', isInput && typeof value === 'number' && !Number.isFinite(value)],
    ];
    const reasons = flags.filter(([, on]) => on).map(([code]) => code);
    const [head, ...tail] = reasons;
    if (head === undefined) return;
    const out: RejectedItem = {
      list,
      position,
      requestPosition: n,
      sheet: typeof sheet === 'string' ? sheet : phraseForSheet(sheet, n),
      address: typeof address === 'string' ? address : `<${typeof address}>`,
      reasons: [head, ...tail],
    };
    if (firstPosition !== undefined) out.firstPosition = firstPosition;
    rejected.push(out);
  });

  const [head, ...tail] = rejected;
  return head === undefined ? null : { code: 'invalid_request', items: [head, ...tail] };
}
