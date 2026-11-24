import fc from 'fast-check';
import { formatColumn } from '../model/address';
import type {
  CellModel,
  DefinedNameModel,
  ErrorLiteral,
  ExternalLinkModel,
  SheetModel,
  SheetVisibility,
  WorkbookModel,
} from '../model/workbook';

const ERROR_LITERALS: ErrorLiteral[] = [
  '#NULL!',
  '#DIV/0!',
  '#VALUE!',
  '#REF!',
  '#NAME?',
  '#NUM!',
  '#N/A',
  '#GETTING_DATA',
];

const VISIBILITIES: SheetVisibility[] = ['visible', 'hidden', 'veryHidden'];

const columnLetters = formatColumn;

const adversarialText = fc.constantFrom(
  '',
  ' ',
  '=1+1',
  '=SUM(A1:A2)',
  "'quoted",
  '"',
  '__proto__',
  'constructor',
  'toString',
  '<script>alert(1)</script>',
  '\u0000',
  '\n\t',
  '#REF!',
  'TRUE',
  '123',
  '\u00e9\u00c9',
  '\u{1F47B}',
  'a'.repeat(300),
);

const arbText = fc.oneof(adversarialText, fc.string({ maxLength: 40 }));

// -0 is excluded because structuredClone keeps it but a plain deep-equal does not tell it apart from 0.
const arbNumber = fc
  .double({ noNaN: true, noDefaultInfinity: true })
  .map((n) => (Object.is(n, -0) ? 0 : n));

const arbConstant = fc.oneof(
  arbNumber.map((value) => ({ type: 'number', value }) as const),
  arbText.map((value) => ({ type: 'text', value }) as const),
  fc.boolean().map((value) => ({ type: 'boolean', value }) as const),
  fc.constantFrom(...ERROR_LITERALS).map((code) => ({ type: 'error', code }) as const),
);

const SIMPLE_FORMULAS = [
  'A1+1',
  'SUM(A1:A3)',
  'IF(A1>0,1,2)',
  'B2*C3',
  'ROUND(A1/3,2)',
  '"text"&A1',
  'MAX(1,2,3)',
  "'Other Sheet'!A1+1",
];

const arbFormula = fc.constantFrom(...SIMPLE_FORMULAS);

const arbSheetNameBase = fc.oneof(
  fc.constantFrom(
    'Sheet1',
    '2024',
    '123',
    'My Sheet',
    "Bob's Sheet",
    "'",
    'MixedCase',
    'mixedcase',
    'sheet with  spaces',
    '\u00e9t\u00e9',
  ),
  fc.stringMatching(/^[A-Za-z0-9 ']{1,20}$/),
);

// Names are unique when compared by lower case, as the design requires of a loadable workbook.
const arbSheetNames = fc.uniqueArray(arbSheetNameBase, {
  minLength: 1,
  maxLength: 4,
  selector: (name) => name.toLowerCase(),
});

const arbCells = fc
  .uniqueArray(fc.tuple(fc.integer({ min: 1, max: 30 }), fc.integer({ min: 1, max: 30 })), {
    maxLength: 12,
    selector: ([row, column]) => `${row},${column}`,
  })
  .map((positions) => [...positions].sort((a, b) => a[0] - b[0] || a[1] - b[1]))
  .chain((positions) =>
    fc
      .tuple(
        ...positions.map(([row, column]) =>
          fc.oneof(
            arbConstant.map(
              (value): CellModel => ({ address: `${columnLetters(column)}${row}`, kind: 'constant', value }),
            ),
            fc.tuple(arbFormula, fc.boolean()).map(([formula, isArray]): CellModel => {
              const address = `${columnLetters(column)}${row}`;
              const cell: CellModel = { address, kind: 'formula', formula };
              if (isArray) {
                cell.arrayRange = `${address}:${columnLetters(column)}${row + 1}`;
              }
              return cell;
            }),
          ),
        ),
      )
      .map(reserveArrayRanges),
  );

// An array range covers the address below its anchor. The range is kept only when that address is
// free: no other cell sits there and no earlier range covers it. Otherwise the cell stays a formula
// with no array range. Every address a kept range covers is then reserved, so a generated cell is
// never inside another cell's array range (the model keeps only the anchor of an array formula).
export function reserveArrayRanges(cells: CellModel[]): CellModel[] {
  const taken = new Set(cells.map((cell) => cell.address));
  return cells.map((cell) => {
    if (cell.kind !== 'formula' || cell.arrayRange === undefined) return cell;
    const covered = cell.arrayRange.split(':')[1] ?? '';
    if (taken.has(covered)) {
      return { address: cell.address, kind: 'formula', formula: cell.formula };
    }
    taken.add(covered);
    return cell;
  });
}

function arbSheet(name: string): fc.Arbitrary<SheetModel> {
  return fc
    .tuple(fc.constantFrom(...VISIBILITIES), arbCells)
    .map(([visibility, cells]): SheetModel => ({ name, visibility, cells }));
}

function arbDefinedNames(sheetNames: string[]): fc.Arbitrary<DefinedNameModel[]> {
  const arbName = fc.constantFrom('Rate', 'rate', 'Tax_Rate', 'Total', '_xlnm.Print_Area', 'Name1');
  const arbScope = fc.oneof(fc.constant(null), fc.constantFrom(...sheetNames));
  const arbReference = fc.constantFrom('Sheet1!$A$1', '7', '0.5', 'Sheet1!$A$1:$B$2', 'SUM(1,2)', '"text"');
  return fc.uniqueArray(
    fc.record({ name: arbName, scope: arbScope, reference: arbReference }),
    {
      maxLength: 3,
      selector: (n) => `${n.scope === null ? '' : n.scope.toLowerCase()}|${n.name.toLowerCase()}`,
    },
  );
}

const arbExternalLinks: fc.Arbitrary<ExternalLinkModel[]> = fc
  .array(fc.option(fc.constantFrom('Budget.xlsx', 'Other file.xlsx'), { nil: null }), { maxLength: 2 })
  .map((files) => files.map((file, i): ExternalLinkModel => ({ index: i + 1, file })));

export const arbWorkbookModel: fc.Arbitrary<WorkbookModel> = arbSheetNames.chain((names) =>
  fc
    .record({
      fileName: fc.constantFrom('book.xlsx', 'My Book.xlsx', 'sample.xlsm', 'a'),
      date1904: fc.boolean(),
      sheets: fc.tuple(...names.map(arbSheet)),
      names: arbDefinedNames(names),
      externalLinks: arbExternalLinks,
    })
    .map((model): WorkbookModel => ({ ...model, sheets: [...model.sheets] })),
);
