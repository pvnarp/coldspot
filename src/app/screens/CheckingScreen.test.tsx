// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CheckingScreen } from './CheckingScreen';
import type { CheckingScreenProps } from './CheckingScreen';

// Task 12.1 (Requirements 8.1 to 8.4, 8.8, 16.3, 16.9). Limit: jsdom, literal props. Nothing here
// shows how the screen is painted or read by a screen reader.

afterEach(cleanup);

const BASE: CheckingScreenProps = {
  finished: 1,
  total: 3,
  runningSentence: 'B1 never goes down when A1 goes up',
  budget: 2000,
  planned: 2000,
  reduced: false,
};

function show(over: Partial<CheckingScreenProps> = {}): ReturnType<typeof render> {
  return render(<CheckingScreen {...BASE} {...over} />);
}

describe('CheckingScreen text (Requirement 8, criteria 1 and 2)', () => {
  it('shows the heading "Checking your rules"', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Checking your rules');
  });

  it('shows "{finished} of {total} rules"', () => {
    show({ finished: 2, total: 5 });
    expect(screen.getByText('2 of 5 rules')).toBeTruthy();
  });

  it('shows "Checking: {sentence}" for the running rule', () => {
    show();
    // The prefix is fixed copy and the sentence its own marked span, so the text is read from the line.
    expect(document.querySelector('.checking-running')?.textContent).toBe('Checking: B1 never goes down when A1 goes up');
  });

  it('shows no "Checking:" line when no rule is running', () => {
    show({ runningSentence: null });
    expect(screen.queryByText(/^Checking:/)).toBeNull();
  });

  it('writes the Probe_Budget with thousands separators', () => {
    show({ budget: 2000 });
    expect(screen.getByText('Coldspot tries up to 2,000 scenarios for each rule.')).toBeTruthy();
    cleanup();
    show({ budget: 1234567 });
    expect(screen.getByText('Coldspot tries up to 1,234,567 scenarios for each rule.')).toBeTruthy();
    cleanup();
    show({ budget: 999 });
    expect(screen.getByText('Coldspot tries up to 999 scenarios for each rule.')).toBeTruthy();
  });
});

describe('CheckingScreen progress element (Requirement 8, criterion 1)', () => {
  it('has exactly one progress element with value and max', () => {
    const { container } = show({ finished: 2, total: 5 });
    const bars = container.querySelectorAll('progress');
    expect(bars.length).toBe(1);
    const bar = bars[0] as HTMLProgressElement;
    expect(bar.getAttribute('value')).toBe('2');
    expect(bar.getAttribute('max')).toBe('5');
  });

  it('keeps max at least 1 so the bar is valid with no rule left', () => {
    const { container } = show({ finished: 0, total: 0 });
    const bar = container.querySelector('progress') as HTMLProgressElement;
    expect(bar.getAttribute('value')).toBe('0');
    expect(Number(bar.getAttribute('max'))).toBeGreaterThanOrEqual(1);
  });
});

describe('CheckingScreen controls (Requirement 8, criterion 3; Requirement 16, criteria 3 and 9)', () => {
  it('has no button at all, so no Heat_Button and no way to stop', () => {
    const { container } = show();
    expect(screen.queryAllByRole('button').length).toBe(0);
    expect(container.querySelector('[data-heat]')).toBeNull();
    expect(container.querySelector('a, [role="button"]')).toBeNull();
    expect(container.textContent ?? '').not.toMatch(/stop|cancel/i);
  });

  it('holds no style attribute', () => {
    const { container } = show();
    expect(container.querySelector('[style]')).toBeNull();
  });
});

describe('CheckingScreen live region (Requirement 8, criterion 4)', () => {
  it('has one polite live region that holds the progress text only', () => {
    const { container } = show({ finished: 1, total: 3 });
    const regions = container.querySelectorAll('[aria-live], [role="status"], [role="alert"]');
    expect(regions.length).toBe(1);
    const region = regions[0] as HTMLElement;
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('1 of 3 rules');
  });

  it('changes its text once for each rule finished, and not for a change of the running rule or the budget', () => {
    const { container, rerender } = show({ finished: 0, total: 3, runningSentence: 'First rule' });
    const region = container.querySelector('[aria-live]') as HTMLElement;
    const seen: string[] = [];
    const watcher = new MutationObserver(() => seen.push(region.textContent ?? ''));
    watcher.observe(region, { childList: true, characterData: true, subtree: true });
    rerender(<CheckingScreen {...BASE} finished={0} total={3} runningSentence="Second rule" />);
    rerender(<CheckingScreen {...BASE} finished={0} total={3} runningSentence="Second rule" budget={3000} />);
    expect(region.textContent).toBe('0 of 3 rules');
    rerender(<CheckingScreen {...BASE} finished={1} total={3} runningSentence="Second rule" />);
    expect(region.textContent).toBe('1 of 3 rules');
    return Promise.resolve().then(() => {
      expect(seen.length).toBeLessThanOrEqual(1);
      watcher.disconnect();
    });
  });
});

describe('CheckingScreen reduced motion (Requirement 8, criterion 8; Requirement 16, criterion 9)', () => {
  it('shows one spinner element, hidden from assistive technology, when motion is allowed', () => {
    const { container } = show({ reduced: false });
    const spinners = container.querySelectorAll('.checking-spinner');
    expect(spinners.length).toBe(1);
    expect((spinners[0] as HTMLElement).getAttribute('aria-hidden')).toBe('true');
  });

  it('shows no spinner element when reduced motion is set, and the text and progress stay', () => {
    const { container } = show({ reduced: true, finished: 2, total: 4 });
    expect(container.querySelector('.checking-spinner')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByText('2 of 4 rules')).toBeTruthy();
    expect(container.querySelector('progress')?.getAttribute('value')).toBe('2');
  });
});
