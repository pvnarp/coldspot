// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useReducedMotion } from './reducedMotion';

// Task 12.1 (Requirement 8, criterion 8; design, "Reduced motion"). Limit: a fake matchMedia. This
// does not show what a real browser reports.

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'matchMedia');
});

interface FakeMedia {
  matches: boolean;
  queries: string[];
  listeners: Set<() => void>;
  set(matches: boolean): void;
}

function install(initial: boolean): FakeMedia {
  const fake: FakeMedia = {
    matches: initial,
    queries: [],
    listeners: new Set(),
    set(matches: boolean): void {
      fake.matches = matches;
      for (const listener of [...fake.listeners]) listener();
    },
  };
  window.matchMedia = ((query: string): MediaQueryList => {
    fake.queries.push(query);
    return {
      get matches(): boolean {
        return fake.matches;
      },
      media: query,
      addEventListener: (_type: string, listener: () => void): void => {
        fake.listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: () => void): void => {
        fake.listeners.delete(listener);
      },
    } as unknown as MediaQueryList;
  }) as typeof window.matchMedia;
  return fake;
}

function Probe(): React.JSX.Element {
  return <p>{useReducedMotion() ? 'reduced' : 'motion'}</p>;
}

describe('useReducedMotion', () => {
  it('asks for the prefers-reduced-motion: reduce query', () => {
    const fake = install(false);
    render(<Probe />);
    expect(fake.queries).toContain('(prefers-reduced-motion: reduce)');
  });

  it('is true when the query matches and false when it does not', () => {
    install(true);
    render(<Probe />);
    expect(screen.getByText('reduced')).toBeTruthy();
    cleanup();
    install(false);
    render(<Probe />);
    expect(screen.getByText('motion')).toBeTruthy();
  });

  it('follows a change of the setting and stops listening on unmount', () => {
    const fake = install(false);
    const { unmount } = render(<Probe />);
    expect(screen.getByText('motion')).toBeTruthy();
    act(() => fake.set(true));
    expect(screen.getByText('reduced')).toBeTruthy();
    act(() => fake.set(false));
    expect(screen.getByText('motion')).toBeTruthy();
    unmount();
    expect(fake.listeners.size).toBe(0);
  });

  it('is false when the browser has no matchMedia', () => {
    Reflect.deleteProperty(window, 'matchMedia');
    render(<Probe />);
    expect(screen.getByText('motion')).toBeTruthy();
  });
});
