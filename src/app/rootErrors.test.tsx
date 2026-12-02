// @vitest-environment jsdom
import { act } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScreenFrame } from './parts/ScreenFrame';
import { ROOT_ERROR_OPTIONS, onCaughtError, onRecoverableError, onUncaughtError } from './rootErrors';

// Requirement 17, criterion 6 (Codex finding 1 on PR #85). The console is NOT silenced here: the
// spies record every call and the real `logFault` runs. A root made with ROOT_ERROR_OPTIONS, the
// same options `main.tsx` passes, renders a throwing child. Limits: jsdom and React's development
// build, one thrown error per case. The production build of React was not run in this test.

const MARKER = 'WORKBOOK-MARKER-9f3a';
const ERROR_TEXT = `original error text for ${MARKER}`;

function Boom(): React.JSX.Element {
  const error = new Error(ERROR_TEXT);
  error.stack = `Error: ${ERROR_TEXT}\n    at ${MARKER}`;
  throw error;
}

type ConsoleMethod = 'error' | 'warn' | 'log';

// Every string that an argument can show: the value, its JSON, and an Error's message and stack.
function texts(arg: unknown): string[] {
  const out: string[] = [];
  try {
    out.push(String(arg));
  } catch {
    // An argument that cannot be turned into text holds none.
  }
  try {
    out.push(JSON.stringify(arg) ?? '');
  } catch {
    // A circular value holds no marker of its own at the top level.
  }
  if (arg instanceof Error) out.push(arg.message, arg.stack ?? '');
  return out;
}

let root: Root | null = null;
let host: HTMLElement | null = null;
const spies: Record<ConsoleMethod, ReturnType<typeof vi.spyOn>> = {} as Record<ConsoleMethod, ReturnType<typeof vi.spyOn>>;

function consoleCalls(): unknown[][] {
  return (['error', 'warn', 'log'] as const).flatMap((m) => spies[m].mock.calls as unknown[][]);
}

function expectNoLeak(): void {
  for (const call of consoleCalls()) {
    for (const arg of call) {
      for (const text of texts(arg)) {
        expect(text).not.toContain(MARKER);
        expect(text).not.toContain('original error text');
      }
    }
  }
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Spies that record and call through nothing: the calls are kept, the test log stays quiet.
  for (const method of ['error', 'warn', 'log'] as const) {
    spies[method] = vi.spyOn(console, method).mockImplementation(() => undefined);
  }
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  if (root !== null) act(() => root?.unmount());
  root = null;
  host?.remove();
  vi.restoreAllMocks();
});

describe('root error handlers', () => {
  it('passes the three handlers in ROOT_ERROR_OPTIONS', () => {
    expect(ROOT_ERROR_OPTIONS.onCaughtError).toBe(onCaughtError);
    expect(ROOT_ERROR_OPTIONS.onUncaughtError).toBe(onUncaughtError);
    expect(ROOT_ERROR_OPTIONS.onRecoverableError).toBe(onRecoverableError);
  });

  it('a throwing child under ScreenFrame writes one safe record and nothing with the error text', () => {
    root = createRoot(host as HTMLElement, ROOT_ERROR_OPTIONS);
    act(() => {
      root?.render(
        <ScreenFrame screen="overview">
          <Boom />
        </ScreenFrame>,
      );
    });
    expect(host?.textContent).toContain('Something went wrong showing this screen.');
    expect(host?.textContent).not.toContain(MARKER);
    // The boundary's one record is the only console write.
    expect(consoleCalls()).toEqual([[{ category: 'rules', code: 'rules_exception' }]]);
    expectNoLeak();
  });

  it('an uncaught error writes one safe record and nothing with the error text', () => {
    root = createRoot(host as HTMLElement, ROOT_ERROR_OPTIONS);
    // `act` rethrows the uncaught error to the test, after React has called onUncaughtError.
    expect(() =>
      act(() => {
        root?.render(<Boom />);
      }),
    ).toThrow(ERROR_TEXT);
    expectNoLeak();
  });

  it('the handlers ignore the error they are given', () => {
    const error = new Error(ERROR_TEXT);
    const call = (handler: (...args: unknown[]) => void): void => handler(error, { componentStack: `at ${MARKER}` });
    call(onCaughtError as (...args: unknown[]) => void);
    call(onUncaughtError as (...args: unknown[]) => void);
    call(onRecoverableError as (...args: unknown[]) => void);
    expect(consoleCalls()).toEqual([
      [{ category: 'rules', code: 'rules_exception' }],
      [{ category: 'rules', code: 'rules_exception' }],
    ]);
    expectNoLeak();
  });

  it('the leak check itself fails on a console write that holds the marker', () => {
    // Calling the spy records the call exactly as a console write would.
    (spies.error as unknown as (...args: unknown[]) => void)(new Error(ERROR_TEXT));
    expect(() => expectNoLeak()).toThrow();
  });

  // Control: a root with React's default handlers does leak the error, so the checks above can fail.
  it('a root without the handlers leaks the error text to the console', () => {
    root = createRoot(host as HTMLElement);
    act(() => {
      root?.render(
        <ScreenFrame screen="overview">
          <Boom />
        </ScreenFrame>,
      );
    });
    expect(() => expectNoLeak()).toThrow();
  });
});
