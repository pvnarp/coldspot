// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CheckingScreen, meterPercent, meterStep } from './CheckingScreen';
import type { CheckingScreenProps } from './CheckingScreen';

// Requirement 30.8 to 30.10. Limit: jsdom and literal props; no painting is measured.

afterEach(cleanup);

const BASE: CheckingScreenProps = {
  finished: 0,
  total: 1,
  runningSentence: 'B1 never goes down when A1 goes up',
  budget: 2000,
  planned: 2000,
  reduced: false,
};

function meter(over: Partial<CheckingScreenProps>): { now: number; fill: string; count: string; of: string; box: HTMLElement } {
  const { container } = render(<CheckingScreen {...BASE} {...over} />);
  const box = container.querySelector('[role="progressbar"]') as HTMLElement;
  return {
    now: Number(box.getAttribute('aria-valuenow')),
    fill: (box.querySelector('i') as HTMLElement).className,
    count: container.querySelector('.bignum .n')?.textContent ?? '',
    of: container.querySelector('.bignum .of')?.textContent ?? '',
    box,
  };
}

describe('CheckingScreen meter follows the progress (Requirement 30.8, 30.9)', () => {
  it('is a progressbar with min, max and now, and no style attribute', () => {
    const m = meter({ ruleTried: 1240 });
    expect(m.box.getAttribute('aria-valuemin')).toBe('0');
    expect(m.box.getAttribute('aria-valuemax')).toBe('100');
    expect(m.box.getAttribute('aria-valuenow')).toBe('60');
    expect(m.box.closest('.screen-checking')?.querySelector('[style]')).toBeNull();
  });

  it('starts empty, grows with the scenarios tried and ends full', () => {
    const steps = [0, 500, 1240, 1999].map((n) => meter({ ruleTried: n }).now);
    expect(steps).toEqual([0, 25, 60, 95]);
    cleanup();
    expect(meter({ finished: 1, ruleTried: 0 }).now).toBe(100);
  });

  it('picks the width class from the same step', () => {
    expect(meter({ ruleTried: 1240 }).fill).toBe('meter-w-60');
    cleanup();
    expect(meter({ ruleTried: 0 }).fill).toBe('meter-w-0');
  });

  it('counts the finished rules and the running rule, in mono at the left, with the total at the right', () => {
    const m = meter({ finished: 1, total: 2, triedDone: 300, ruleTried: 1240, planned: 4000 });
    expect(m.count).toBe('1,540');
    expect(m.of).toBe('of 4,000 scenarios run');
    expect(m.now).toBe(40);
  });

  it('keeps the per-rule text, one live region, and the native progress with its per-rule value', () => {
    const { container } = render(<CheckingScreen {...BASE} finished={0} total={3} ruleTried={800} />);
    expect(container.querySelectorAll('[aria-live]')).toHaveLength(1);
    expect(container.querySelector('[aria-live]')?.textContent).toBe('0 of 3 rules');
    const bar = container.querySelector('progress');
    expect(bar?.getAttribute('value')).toBe('0');
    expect(bar?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('[role="progressbar"]')).toHaveLength(1);
  });

  it('never shows more than the total, and the text avoids the earlier-result words', () => {
    const m = meter({ triedDone: 0, ruleTried: 99999 });
    expect(m.count).toBe('2,000');
    expect(m.of).not.toMatch(/scenarios tried/);
  });
});

describe('meter scale (Requirement 30.8)', () => {
  it('rounds to 5 points, shows at least 5 above 0 and at most 95 below 100', () => {
    expect(meterStep(0)).toBe(0);
    expect(meterStep(0.2)).toBe(5);
    expect(meterStep(62)).toBe(60);
    expect(meterStep(99.9)).toBe(95);
    expect(meterStep(100)).toBe(100);
  });

  it('counts the runs answered by their share of the planned runs', () => {
    expect(meterPercent(0, 1, 1000, 2000)).toBe(50);
    expect(meterPercent(1, 2, 1000, 2000)).toBe(50);
    expect(meterPercent(2, 2, 0, 2000)).toBe(100);
    expect(meterPercent(0, 0, 10, 2000)).toBe(0);
  });
});
