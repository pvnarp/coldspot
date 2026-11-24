import type { Finding } from '../model/findings';
import type { WorkerImportRejection } from '../worker/protocol';
import { isNetworkDisabledError } from '../worker/lockdown';
import type { WorkbookModel } from '../model/workbook';
import { crc32 } from './crc32';
import { restoreDataTables } from './dataTables';
import { restoreFormulaText } from './formulaText';
import { inspectPackage } from './inspectPackage';
import { checkExtension, checkSize } from './precheck';
import { restoreSharedFormulas } from './sharedFormulas';
import { readContainerEntries, readWorkbook, type ContainerEntries } from './sheetjsAdapter';
import { toModel } from './toModel';
import { scanZipDirectory, withLocalSizes, type ZipEntryDetail } from './zipDirectory';

// Import steps 2 to 9 of the design. It has no timer. Any exception is `unreadable`, except a
// NetworkDisabledError, which is rethrown so the worker host can answer with the fault code
// network_disabled.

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

// SheetJS 0.20.3 does not compare the CRC-32 of an entry (the check is commented out in its source),
// so each file entry that the directory lists is checked here against the content CFB.read returned.
// An entry with no content under its name, or with a different checksum, fails the check.
function entriesMatchTheirChecksums(entries: readonly ZipEntryDetail[], container: ContainerEntries): boolean {
  const seen = new Map<string, number>();
  for (const entry of entries) {
    if (entry.rawName.endsWith('/')) continue;
    const name = entry.rawName.replace(/^\//, '');
    const occurrence = seen.get(name) ?? 0;
    seen.set(name, occurrence + 1);
    const content = container.contentsOf(name)[occurrence];
    if (content === undefined || crc32(content) !== entry.crc32) return false;
  }
  return true;
}

function run(bytes: Uint8Array, fileName: string): ImportOutcome {
  // Steps 2 and 3, repeated here so a caller that skips the service is still checked.
  const badExtension = checkExtension(fileName);
  if (badExtension !== null && badExtension.code === 'bad_extension') return reject(badExtension);
  const tooLarge = checkSize(bytes.length);
  if (tooLarge !== null && tooLarge.code === 'too_large') return reject(tooLarge);

  // Step 4: signature. An OLE directory that CFB.read cannot read is unreadable; a readable one with
  // the encryption streams is password protected, and any other readable one is not a workbook.
  if (startsWith(bytes, OLE_SIGNATURE)) {
    const ole = readContainerEntries(bytes);
    if (ole === undefined) return reject({ code: 'unreadable' });
    if (ole.names.some((name) => ENCRYPTION_STREAMS.includes(name))) return reject({ code: 'password_protected' });
    return reject({ code: 'not_workbook' });
  }
  if (!startsWith(bytes, ZIP_SIGNATURE)) return reject({ code: 'not_workbook' });

  // Step 5: zip directory, with the local headers checked against it before anything is inflated.
  const directory = scanZipDirectory(bytes);
  if (!directory.ok) return reject(directory.rejection);

  // Step 6: the entries, read once with CFB.read, their checksums, and the package features. SheetJS
  // reads from `readable`, the same bytes with the local sizes of streamed stored entries filled in.
  const readable = withLocalSizes(bytes, directory.fixes);
  const container = readContainerEntries(readable);
  if (container === undefined) return reject({ code: 'unreadable' });
  if (!entriesMatchTheirChecksums(directory.entries, container)) return reject({ code: 'unreadable' });
  const inspection = inspectPackage(container.names, container.readText);

  // Step 7: parse.
  const parsed = readWorkbook(readable);
  if (!parsed.ok) return reject({ code: parsed.code });
  const text = restoreFormulaText(parsed.workbook, container.names, container.readText);
  const workbook = restoreSharedFormulas(text, container.names, container.readText);
  if (workbook === undefined) return reject({ code: 'unreadable' });
  const withTables = restoreDataTables(workbook, container.names, container.readText);
  if (withTables === undefined) return reject({ code: 'unreadable' });

  // Step 8: model, then the empty check.
  const model = toModel(withTables, fileName);
  if (!hasNonEmptyCell(model)) return reject({ code: 'empty' });

  // Step 9: the model and the notices.
  return { ok: true, model: { ...model, externalLinks: inspection.externalLinks }, notices: inspection.notices };
}

export function importWorkbook(bytes: Uint8Array, fileName: string): ImportOutcome {
  try {
    return run(bytes, fileName);
  } catch (error) {
    if (isNetworkDisabledError(error)) throw error;
    return reject({ code: 'unreadable' });
  }
}
