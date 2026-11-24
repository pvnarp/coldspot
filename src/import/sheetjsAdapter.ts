import { CFB, read } from 'xlsx';
import type { SheetJsWorkbook } from './toModel';

// The only src/ file that imports xlsx (eslint.config.js). It parses bytes, lists container entries
// and writes small containers for test helpers. No SheetJS error text leaves this file.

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

// Parses a workbook. Any exception becomes a code; a message holding "password-protected" gives
// password_protected. The message text itself is dropped.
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
    });
    return { ok: true, workbook: workbook as unknown as SheetJsWorkbook };
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return { ok: false, code: message.includes('password-protected') ? 'password_protected' : 'unreadable' };
  }
}

export interface ContainerEntries {
  readonly names: string[];
  readonly readText: (entryName: string) => string | undefined;
}

const ROOT_PREFIX = 'Root Entry/';
const PSEUDO_ENTRY = '\u0001Sh33tJ5';

// Lists the entries of a zip or OLE container with CFB.read: `Root Entry/` prefix removed, the
// pseudo entry and folders left out. Returns undefined when the container cannot be read.
export function readContainerEntries(bytes: Uint8Array): ContainerEntries | undefined {
  try {
    const container = cfb.read(bytes, { type: 'array' });
    const contents = new Map<string, ArrayLike<number> | undefined>();
    container.FullPaths.forEach((fullPath, index) => {
      const name = fullPath.startsWith(ROOT_PREFIX) ? fullPath.slice(ROOT_PREFIX.length) : fullPath;
      if (name === '' || name === PSEUDO_ENTRY || name.endsWith('/') || fullPath === ROOT_PREFIX.slice(0, -1)) return;
      contents.set(name, container.FileIndex[index]?.content);
    });
    return {
      names: [...contents.keys()],
      readText: (entryName: string): string | undefined => {
        const content = contents.get(entryName);
        return content === undefined ? undefined : new TextDecoder().decode(Uint8Array.from(content));
      },
    };
  } catch {
    return undefined;
  }
}
