// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_MS, TOAST_TEXT, Toast, type ToastState } from './Toast';

// Task 5.1. Limit: jsdom component tests with fake timers. The Toast is not mounted in App yet.
// Props follow the design's Toast row: `{ message, onDismiss(): void }`, plus the required `id` of
// the owner's ToastState (design, "Site config, toast and Copy_Text": the timer keys on the id).

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const noPush: (text: ToastState['text']) => void = () => undefined;

/** A host that owns the ToastState the way App will: one toast, a new one replaces the old. */
function Host({ push }: { push: { current: (text: ToastState['text']) => void } }): React.JSX.Element {
  const [toast, setToast] = useState<ToastState | null>(null);
  const [nextId, setNextId] = useState(1);
  push.current = (text) => {
    setToast({ text, id: nextId });
    setNextId(nextId + 1);
  };
  return <Toast message={toast === null ? null : toast.text} id={toast === null ? 0 : toast.id} onDismiss={() => setToast(null)} />;
}

describe('TOAST_TEXT', () => {
  it('holds the three fixed texts and a 6 second delay (R 13.12, 6.9, 13.9, 13.10)', () => {
    expect(TOAST_TEXT.ruleAdded).toBe('Rule added');
    expect(TOAST_TEXT.copied).toBe('Copied the breaking input');
    expect(TOAST_TEXT.copyFailed).toBe('Could not copy. Select the text below and copy it yourself.');
    expect(TOAST_MS).toBe(6000);
  });
});

describe('Toast', () => {
  it('keeps an empty status region and no dismiss button when there is no message', () => {
    const { container } = render(<Toast message={null} id={0} onDismiss={() => undefined} />);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('shows one message in a role=status node that holds the message text only', () => {
    const { container } = render(<Toast message={TOAST_TEXT.ruleAdded} id={1} onDismiss={() => undefined} />);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toBe('Rule added');
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('calls onDismiss after 6 seconds and not before', () => {
    const onDismiss = vi.fn();
    render(<Toast message={TOAST_TEXT.copied} id={7} onDismiss={onDismiss} />);
    act(() => {
      vi.advanceTimersByTime(TOAST_MS - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('is dismissed at once by the user, and the timer does not fire a second time (R 13.12)', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<Toast message={TOAST_TEXT.copied} id={1} onDismiss={onDismiss} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    rerender(<Toast message={null} id={0} onDismiss={onDismiss} />);
    act(() => {
      vi.advanceTimersByTime(TOAST_MS * 2);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('clears after 6 seconds when a host owns the state', () => {
    const push = { current: noPush };
    render(<Host push={push} />);
    act(() => push.current(TOAST_TEXT.ruleAdded));
    expect(screen.getByRole('status').textContent).toBe('Rule added');
    act(() => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('a newer message replaces the older one, and only one status node exists', () => {
    const push = { current: noPush };
    render(<Host push={push} />);
    act(() => push.current(TOAST_TEXT.ruleAdded));
    act(() => push.current(TOAST_TEXT.copied));
    expect(screen.getByRole('status').textContent).toBe('Copied the breaking input');
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('an older timer cannot clear a newer toast', () => {
    const push = { current: noPush };
    render(<Host push={push} />);
    act(() => push.current(TOAST_TEXT.ruleAdded));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    act(() => push.current(TOAST_TEXT.copied));
    // 2.5 seconds later the first toast's 6 seconds are over, the second's are not.
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.getByRole('status').textContent).toBe('Copied the breaking input');
    act(() => {
      vi.advanceTimersByTime(3500);
    });
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('the same message shown again 4 seconds later stays up a full 6 seconds from its own start (R 13.12)', () => {
    const push = { current: noPush };
    render(<Host push={push} />);
    act(() => push.current(TOAST_TEXT.copied));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    act(() => push.current(TOAST_TEXT.copied));
    // 2 seconds after the second start the first toast's 6 seconds are over. The second is still up.
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.getByRole('status').textContent).toBe('Copied the breaking input');
    // One millisecond before the second toast's own 6 seconds: still up.
    act(() => {
      vi.advanceTimersByTime(TOAST_MS - 2000 - 1);
    });
    expect(screen.getByRole('status').textContent).toBe('Copied the breaking input');
    // At its own 6 seconds: gone.
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('the timer restarts when only the id changes, for the same message', () => {
    const onDismiss = vi.fn();
    const { rerender } = render(<Toast message={TOAST_TEXT.copied} id={1} onDismiss={onDismiss} />);
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    rerender(<Toast message={TOAST_TEXT.copied} id={2} onDismiss={onDismiss} />);
    act(() => {
      vi.advanceTimersByTime(TOAST_MS - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('shows only text that is one of TOAST_TEXT', () => {
    const allowed: string[] = Object.values(TOAST_TEXT);
    for (const text of Object.values(TOAST_TEXT)) {
      const { unmount } = render(<Toast message={text} id={1} onDismiss={() => undefined} />);
      expect(allowed).toContain(screen.getByRole('status').textContent);
      unmount();
    }
  });
});
