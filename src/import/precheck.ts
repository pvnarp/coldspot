import type { ImportRejection } from '../model/rejections';
import { ACCEPTED_EXTENSIONS, MAX_FILE_BYTES } from './constraints';

// Pre-checks that run on the File object before any bytes are read (3.1, 3.5, 3.7).
// Each returns null when the input passes.

// 3.7: more than one file is rejected. Zero or one file passes this check.
export function checkDrop(files: readonly unknown[]): ImportRejection | null {
  return files.length > 1 ? { code: 'multiple_files', count: files.length } : null;
}

// 3.1: the name must end in .xlsx or .xlsm, in any letter case. The rejection carries the received
// extension (from the last dot, as written), or the words "no extension" when the name has none.
// A name that ends in a dot has no extension.
export function checkExtension(name: string): ImportRejection | null {
  const lower = name.toLowerCase();
  if (ACCEPTED_EXTENSIONS.some((extension) => lower.endsWith(extension))) return null;
  const dot = name.lastIndexOf('.');
  const received = dot < 0 || dot === name.length - 1 ? 'no extension' : name.slice(dot);
  return { code: 'bad_extension', received, accepted: ACCEPTED_EXTENSIONS };
}

// 3.5: at most MAX_FILE_BYTES passes, more gives too_large with the actual size.
export function checkSize(bytes: number): ImportRejection | null {
  return bytes > MAX_FILE_BYTES ? { code: 'too_large', bytes, limitBytes: MAX_FILE_BYTES } : null;
}
