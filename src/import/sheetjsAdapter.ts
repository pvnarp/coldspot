import { CFB } from 'xlsx';

// The only src/ file that imports xlsx (eslint.config.js). Task 13.2 adds only the container writer
// that test helpers need; task 13.5 completes the adapter (read, CFB.read for entry names, toModel input).

export interface ContainerEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

interface CfbApi {
  utils: {
    cfb_new(): object;
    cfb_add(container: object, path: string, content: Uint8Array): void;
  };
  write(container: object, options: { type: 'array'; fileType: 'zip' | 'cfb' }): ArrayLike<number>;
}

const cfb: CfbApi = CFB as CfbApi;

// Writes a zip ('zip') or an OLE container ('cfb') holding the given entries with SheetJS CFB.write.
export function writeContainer(entries: readonly ContainerEntry[], fileType: 'zip' | 'cfb'): Uint8Array {
  const container = cfb.utils.cfb_new();
  for (const entry of entries) cfb.utils.cfb_add(container, entry.path, entry.bytes);
  return Uint8Array.from(cfb.write(container, { type: 'array', fileType }));
}
