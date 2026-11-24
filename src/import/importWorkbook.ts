import type { Finding } from '../model/findings';
import type { WorkerImportRejection } from '../worker/protocol';
import type { WorkbookModel } from '../model/workbook';
import { inspectPackage } from './inspectPackage';
import { checkExtension, checkSize } from './precheck';
import { readContainerEntries, readWorkbook } from './sheetjsAdapter';
import { toModel } from './toModel';
import { readZipDirectory } from './zipDirectory';

// Import steps 2 to 9 of the design. It has no timer and never throws: any exception is `unreadable`.

export type ImportOutcome =
  | { readonly ok: true; readonly model: WorkbookModel; readonly notices: Finding[] }
  | { readonly ok: false; readonly rejection: WorkerImportRejection };

const ZIP_SIGNATURE: readonly number[] = [0x50, 0x4b, 0x03, 0x04];
const OLE_SIGNATURE: readonly number[] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ENCRYPTION_STREAMS: readonly string[] = ['EncryptedPackage', 'EncryptionInfo'];

function reject(rejection: WorkerImportRejection): ImportOutcome {
  return { ok: false, rejection };
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length && signature.every((value, index) => bytes[index] === value);
}

function hasNonEmptyCell(model: WorkbookModel): boolean {
  return model.sheets.some((sheet) => sheet.cells.length > 0);
}

function run(bytes: Uint8Array, fileName: string): ImportOutcome {
  // Steps 2 and 3, repeated here so a caller that skips the service is still checked.
  const badExtension = checkExtension(fileName);
  if (badExtension !== null && badExtension.code === 'bad_extension') return reject(badExtension);
  const tooLarge = checkSize(bytes.length);
  if (tooLarge !== null && tooLarge.code === 'too_large') return reject(tooLarge);

  // Step 4: signature.
  if (startsWith(bytes, OLE_SIGNATURE)) {
    const container = readContainerEntries(bytes);
    if (container !== undefined && container.names.some((name) => ENCRYPTION_STREAMS.includes(name))) {
      return reject({ code: 'password_protected' });
    }
    return reject({ code: 'not_workbook' });
  }
  if (!startsWith(bytes, ZIP_SIGNATURE)) return reject({ code: 'not_workbook' });

  // Step 5: zip directory.
  const directory = readZipDirectory(bytes);
  if (!directory.ok) return reject(directory.rejection);

  // Step 6: package features. CFB.read runs only when a feature entry exists.
  const names = directory.entries.map((entry) => entry.name);
  const hasFeature = names.some(
    (name) =>
      name === 'xl/vbaProject.bin' ||
      name.startsWith('xl/macrosheets/') ||
      /^xl\/pivotTables\/pivotTable[^/]*\.xml$/.test(name) ||
      /^xl\/externalLinks\/externalLink[^/]*\.xml$/.test(name),
  );
  let notices: Finding[] = [];
  let externalLinks: WorkbookModel['externalLinks'] = [];
  if (hasFeature) {
    const container = readContainerEntries(bytes);
    if (container === undefined) return reject({ code: 'unreadable' });
    const inspection = inspectPackage(container.names, container.readText);
    notices = inspection.notices;
    externalLinks = inspection.externalLinks;
  }

  // Step 7: parse.
  const parsed = readWorkbook(bytes);
  if (!parsed.ok) return reject({ code: parsed.code });

  // Step 8: model, then the empty check.
  const model = toModel(parsed.workbook, fileName);
  if (!hasNonEmptyCell(model)) return reject({ code: 'empty' });

  // Step 9: the model and the notices.
  return { ok: true, model: { ...model, externalLinks }, notices };
}

export function importWorkbook(bytes: Uint8Array, fileName: string): ImportOutcome {
  try {
    return run(bytes, fileName);
  } catch {
    return reject({ code: 'unreadable' });
  }
}
