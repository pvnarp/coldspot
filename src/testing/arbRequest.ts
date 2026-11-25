import fc from 'fast-check';
import { formatColumn, parseCellAddress } from '../model/address';
import type { ScenarioRequest } from '../model/results';
import { arbInvalidAddress } from './arbAddress';

// The part of a workbook that a request generator needs: sheet names and the cells that the
// workbook holds, with their kinds. Cells not listed (and not covered by a listed array range) are
// empty.
export interface RequestWorld {
  sheetNames: readonly string[];
  cells: readonly { sheet: string; address: string; kind: 'constant' | 'formula' }[];
}

// Names of sheets that the generated workbooks do not contain, spelled in several cases.
const UNKNOWN_SHEETS: readonly string[] = ['Nope', 'nope', 'NOPE', '\u00c9x', '\u00e9x', 'Sheet 9'];

const NOT_TEXT: readonly unknown[] = [1, 0, undefined, null, {}, [], [1], true, 10n, NaN];

// A cell of the world and some cells that are empty (inside and beyond the used range).
const EMPTY_ADDRESSES: readonly string[] = ['Z99', 'AA1', 'H8', 'XFD1048576', 'B50'];

// The same cell in another spelling: letter case of each letter and each dollar placement.
function respell(canonical: string, lower: readonly boolean[], dollarColumn: boolean, dollarRow: boolean): string {
  const parsed = parseCellAddress(canonical);
  if (!parsed.ok) return canonical;
  const letters = formatColumn(parsed.column);
  const cased = [...letters].map((letter, i) => (lower[i % lower.length] === true ? letter.toLowerCase() : letter)).join('');
  return `${dollarColumn ? '$' : ''}${cased}${dollarRow ? '$' : ''}${parsed.row}`;
}

function arbRespelled(canonical: string): fc.Arbitrary<string> {
  return fc
    .tuple(fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }), fc.boolean(), fc.boolean())
    .map(([lower, dc, dr]) => respell(canonical, lower, dc, dr));
}

function arbSheetSpelling(name: string): fc.Arbitrary<string> {
  return fc.constantFrom(name, name.toLowerCase(), name.toUpperCase());
}

// Sheets and addresses are drawn from small pools so that several items name one cell and
// duplicates are common. `arbInvalidAddress` supplies the invalid addresses, and a sheet that is
// not text appears often enough to show up in most requests with many items.
function arbItemTarget(world: RequestWorld): fc.Arbitrary<{ sheet: unknown; address: unknown }> {
  const sheet = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...world.sheetNames).chain(arbSheetSpelling) },
    { weight: 2, arbitrary: fc.constantFrom(...UNKNOWN_SHEETS) },
    { weight: 1, arbitrary: fc.constantFrom(...NOT_TEXT) },
  );
  const listed = world.cells.length === 0 ? ['A1'] : world.cells.map((cell) => cell.address);
  const address = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom(...listed).chain(arbRespelled) },
    { weight: 2, arbitrary: fc.constantFrom(...EMPTY_ADDRESSES).chain(arbRespelled) },
    { weight: 2, arbitrary: arbInvalidAddress },
  );
  return fc.record({ sheet, address });
}

// Valid values (every type of the scalar value) and the invalid ones the design lists.
const arbValue: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 5, arbitrary: fc.oneof(fc.double({ noNaN: true, noDefaultInfinity: true }), fc.integer()) },
  { weight: 2, arbitrary: fc.string() },
  { weight: 2, arbitrary: fc.boolean() },
  { weight: 2, arbitrary: fc.constant(null) },
  { weight: 1, arbitrary: fc.constantFrom(NaN, Infinity, -Infinity) },
  { weight: 1, arbitrary: fc.constantFrom(undefined, {}, [], [1], 10n) },
);

// Requests with any number of inputs and outputs (none to several), valid and invalid items mixed
// in random positions. The result is typed as a request, although invalid items break its types on
// purpose (the worker receives such values over structured clone).
export function arbRequest(world: RequestWorld): fc.Arbitrary<ScenarioRequest> {
  const target = arbItemTarget(world);
  const input = fc.tuple(target, arbValue).map(([t, value]) => ({ ...t, value }));
  return fc
    .record({
      inputs: fc.array(input, { maxLength: 8 }),
      outputs: fc.array(target, { maxLength: 6 }),
    })
    .map((request) => request as unknown as ScenarioRequest);
}

// A request in which every item is valid for the world: a sheet of the workbook, a listed
// constant cell, a finite value, and no cell assigned twice. Outputs may repeat.
export function arbValidRequest(world: RequestWorld): fc.Arbitrary<ScenarioRequest> {
  const constants = world.cells.filter((cell) => cell.kind === 'constant');
  const anyCell = world.cells;
  const arbConstant = constants.length === 0 ? fc.constant(null) : fc.constantFrom(...constants);
  const arbCell = anyCell.length === 0 ? fc.constant(null) : fc.constantFrom(...anyCell);
  const value = fc.oneof(fc.double({ noNaN: true, noDefaultInfinity: true }), fc.string(), fc.boolean(), fc.constant(null));
  return fc
    .tuple(fc.array(fc.tuple(arbConstant, value), { maxLength: 6 }), fc.array(arbCell, { maxLength: 6 }))
    .map(([inputs, outputs]) => {
      const seen = new Set<string>();
      const request: ScenarioRequest = { inputs: [], outputs: [] };
      for (const [cell, v] of inputs) {
        if (cell === null) continue;
        const key = `${cell.sheet}!${cell.address}`;
        if (seen.has(key)) continue;
        seen.add(key);
        request.inputs.push({ sheet: cell.sheet, address: cell.address, value: v });
      }
      for (const cell of outputs) {
        if (cell !== null) request.outputs.push({ sheet: cell.sheet, address: cell.address });
      }
      return request;
    });
}
