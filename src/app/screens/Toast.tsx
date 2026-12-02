// The Toast: one fixed message at a time, cleared after 6 seconds or when the user dismisses it
// (spec 3, Requirement 13, criterion 12, and design "Shared pieces" and "Site config, toast and
// Copy_Text"). It holds fixed text only, never Workbook_Data.

import { useEffect, useRef } from 'react';

export const TOAST_TEXT = {
  ruleAdded: 'Rule added',
  copied: 'Copied the breaking input',
  copyFailed: 'Could not copy. Select the text below and copy it yourself.',
} as const;

export type ToastText = (typeof TOAST_TEXT)[keyof typeof TOAST_TEXT];

export const TOAST_MS = 6000;

/** One at a time. A new toast replaces the old one and has a new id. The owner keeps this state. */
export interface ToastState {
  text: ToastText;
  id: number;
}

/**
 * The design's props are `{ message, onDismiss(): void }`. The `id` is the id of the owner's
 * `ToastState` and is required: the design keys the timer on it, so a repeat of the same text gets
 * its own full 6 seconds. A host with no toast passes any number with a null message.
 */
export interface ToastProps {
  message: ToastText | null;
  id: number;
  onDismiss(): void;
}

export function Toast({ message, onDismiss, id }: ToastProps): React.JSX.Element {
  // The latest callback is read when the timer fires, so a new function each render does not restart it.
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (message === null) return undefined;
    const timer = setTimeout(() => dismiss.current(), TOAST_MS);
    // The effect keys on the id, so an older timer is cleared when a newer toast arrives.
    return () => clearTimeout(timer);
  }, [message, id]);
  return (
    <div className="toast">
      <div className="toast-text" role="status">
        {message}
      </div>
      {message === null ? null : (
        <button type="button" className="toast-dismiss" onClick={() => dismiss.current()}>
          Dismiss
        </button>
      )}
    </div>
  );
}
