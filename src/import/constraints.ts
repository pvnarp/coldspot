// Import limits (design, Import pipeline). Each value is part of a rejection or timeout text, so the
// literal types match the types in src/model/rejections.ts.
export const MAX_FILE_BYTES = 10485760 as const;
export const IMPORT_TIMEOUT_MS = 30000 as const;
export const BYTES_TIMEOUT_MS = 15000 as const;
export const MAX_UNCOMPRESSED_BYTES: number = 200 * 1048576;
export const ACCEPTED_EXTENSIONS = ['.xlsx', '.xlsm'] as const;
