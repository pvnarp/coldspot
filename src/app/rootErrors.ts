// Error handlers for the React root (spec 3, Requirement 17, criterion 6). By default React writes
// every caught, uncaught and recoverable error to the console, with the error and its message, and a
// message can hold Workbook_Data. These handlers replace that: they take no argument, so the error,
// its message and its stack are never read, and they write at most one record of an error category
// and a code through `logFault`.
//
// A caught error is one that `ScreenFrame`'s boundary caught. The boundary already writes its one
// record in `componentDidCatch`, so the caught handler writes nothing more and one fault stays one
// record.

import type { RootOptions } from 'react-dom/client';
import { logFault } from '../log/safeLog';

export function onCaughtError(): void {
  // Written by ScreenFrame's boundary. Nothing to add, and the error is not read.
}

export function onUncaughtError(): void {
  logFault({ category: 'rules', code: 'rules_exception' });
}

export function onRecoverableError(): void {
  logFault({ category: 'rules', code: 'rules_exception' });
}

export const ROOT_ERROR_OPTIONS: RootOptions = { onCaughtError, onUncaughtError, onRecoverableError };
