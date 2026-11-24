import { CFB, read } from 'xlsx';
import { isNetworkDisabledError } from '../worker/lockdown';
import type { SheetJsWorkbook } from './toModel';

// The only src/ file that imports xlsx (eslint.config.js). It parses bytes, lists container entries
// and writes small containers for test helpers. No SheetJS error text leaves this file. A
// NetworkDisabledError (a call to a disabled network API from inside the library) is the one
// exception that is rethrown, so the worker host can answer with its own fault code.

export interface ContainerEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

interface CfbFile {
  content?: ArrayLike<number>;
}

interface CfbContainer {
  FullPaths: string[];
  FileIndex: CfbFile[];
}

interface CfbApi {
  utils: {
    cfb_new(): object;
    cfb_add(container: object, path: string, content: Uint8Array): void;
  };
  write(container: object, options: { type: 'array'; fileType: 'zip' | 'cfb' }): ArrayLike<number>;
  read(bytes: Uint8Array, options: { type: 'array' }): CfbContainer;
}

const cfb: CfbApi = CFB as unknown as CfbApi;

// Writes a zip ('zip') or an OLE container ('cfb') holding the given entries with SheetJS CFB.write.
export function writeContainer(entries: readonly ContainerEntry[], fileType: 'zip' | 'cfb'): Uint8Array {
  const container = cfb.utils.cfb_new();
  for (const entry of entries) cfb.utils.cfb_add(container, entry.path, entry.bytes);
  return Uint8Array.from(cfb.write(container, { type: 'array', fileType }));
}

export type ReadResult =
  | { readonly ok: true; readonly workbook: SheetJsWorkbook }
  | { readonly ok: false; readonly code: 'password_protected' | 'unreadable' };

// A sheet that is listed in SheetNames but has no object in Sheets was dropped by SheetJS, which
// suppresses the read error of a single worksheet. A blank worksheet that SheetJS did return is an
// object, so it is not caught here.
function hasDroppedSheet(workbook: SheetJsWorkbook): boolean {
  return workbook.SheetNames.some((name) => {
    const sheet: unknown = workbook.Sheets[name];
    return typeof sheet !== 'object' || sheet === null;
  });
}

// Parses a workbook. Any exception becomes a code; a message holding "password-protected" gives
// password_protected. The message text itself is dropped. A workbook with a dropped sheet is unreadable.
export function readWorkbook(bytes: Uint8Array): ReadResult {
  try {
    const workbook = read(bytes, {
      type: 'array',
      cellFormula: true,
      xlfn: true,
      sheetStubs: true,
      cellDates: false,
      cellNF: false,
      cellStyles: false,
      cellHTML: false,
      bookVBA: false,
      bookFiles: false,
    }) as unknown as SheetJsWorkbook;
    if (hasDroppedSheet(workbook)) return { ok: false, code: 'unreadable' };
    return { ok: true, workbook };
  } catch (error) {
    if (isNetworkDisabledError(error)) throw error;
    const message = error instanceof Error ? error.message : '';
    return { ok: false, code: message.includes('password-protected') ? 'password_protected' : 'unreadable' };
  }
}

export interface ContainerEntries {
  readonly names: string[];
  readonly readText: (entryName: string) => string | undefined;
  // The content of every entry with this name, in file order (a zip may repeat a name).
  readonly contentsOf: (entryName: string) => readonly ArrayLike<number>[];
}

const ROOT_PREFIX = 'Root Entry/';
const PSEUDO_ENTRY = '\u0001Sh33tJ5';
const NO_CONTENT: ArrayLike<number> = [];

// Text of a part by its byte-order mark: UTF-16 LE (FF FE), UTF-16 BE (FE FF), otherwise UTF-8 (a
// UTF-8 mark is dropped by the decoder). Limit: a UTF-16 part with no mark is read as UTF-8.
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder().decode(bytes);
}

// Lists the entries of a zip or OLE container with CFB.read: `Root Entry/` prefix removed, the
// pseudo entry and folders left out. Returns undefined when the container cannot be read.
export function readContainerEntries(bytes: Uint8Array): ContainerEntries | undefined {
  try {
    const container = cfb.read(bytes, { type: 'array' });
    const contents = new Map<string, ArrayLike<number>[]>();
    container.FullPaths.forEach((fullPath, index) => {
      const name = fullPath.startsWith(ROOT_PREFIX) ? fullPath.slice(ROOT_PREFIX.length) : fullPath;
      if (name === '' || name === PSEUDO_ENTRY || name.endsWith('/') || fullPath === ROOT_PREFIX.slice(0, -1)) return;
      const list = contents.get(name) ?? [];
      list.push(container.FileIndex[index]?.content ?? NO_CONTENT);
      contents.set(name, list);
    });
    return {
      names: [...contents.keys()],
      readText: (entryName: string): string | undefined => {
        const list = contents.get(entryName);
        const content = list?.[list.length - 1];
        return content === undefined ? undefined : decodeText(Uint8Array.from(content));
      },
      contentsOf: (entryName: string): readonly ArrayLike<number>[] => contents.get(entryName) ?? [],
    };
  } catch (error) {
    if (isNetworkDisabledError(error)) throw error;
    return undefined;
  }
}
