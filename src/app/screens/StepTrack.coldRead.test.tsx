// @vitest-environment jsdom
// Cold Read task 3.5 (a) and (c) in jsdom: the data attributes, the one DOM copy of each number and
// the unchanged accessible names. Limit: jsdom applies no CSS, so what is painted is left to
// e2e-guided/coldread.steps.spec.ts.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StepInfo } from '../guided/stepTrack';
import { StepTrack } from './StepTrack';

afterEach(cleanup);

const LABELS = ['1 Open a sheet', '2 Say what should hold', '3 See what breaks'] as const;
const NAMES = ['Open a sheet', 'Say what should hold', 'See what breaks'] as const;

function steps(current: 1 | 2 | 3, available: readonly boolean[]): StepInfo[] {
  return ([1, 2, 3] as const).map((n) => ({
    step: n,
    label: LABELS[n - 1] as StepInfo["label"],
    available: available[n - 1] ?? false,
    current: n === current,
    done: n < current,
  }));
}

const COMBOS: readonly (readonly [1 | 2 | 3, readonly boolean[]])[] = [
  [1, [true, false, false]],
  [2, [true, true, false]],
  [3, [true, true, true]],
];

describe('StepTrack, Cold Read attributes', () => {
  it.each(COMBOS)('current %i: data-no and data-name come from the step', (current, available) => {
    const { container } = render(<StepTrack steps={steps(current, available)} onStep={vi.fn()} />);
    const tiles = [...container.querySelectorAll<HTMLElement>('.step-button, .step-plain')];
    expect(tiles.length).toBe(3);
    tiles.forEach((tile, i) => {
      expect(tile.getAttribute('data-no')).toBe(String(i + 1));
      expect(tile.getAttribute('data-name')).toBe(NAMES[i]);
    });
  });

  it.each(COMBOS)('current %i: only the clipped .step-text holds the digit', (current, available) => {
    const { container } = render(<StepTrack steps={steps(current, available)} onStep={vi.fn()} />);
    const withDigit = [...container.querySelectorAll<HTMLElement>('.step-text, .step-label')].filter((e) => /\d/.test(e.textContent ?? ''));
    // .step-label sits inside .step-text, so each tile has those two and no other element with a digit.
    expect(withDigit.length).toBe(6);
    for (const tile of container.querySelectorAll('.step-button, .step-plain')) {
      const own = [...tile.querySelectorAll('*')].filter((e) => e.children.length === 0 && /\d/.test(e.textContent ?? ''));
      expect(own.map((e) => e.className)).toEqual(['step-label']);
    }
  });

  it('keeps the accessible names with their state', () => {
    render(<StepTrack steps={steps(2, [true, true, false])} onStep={vi.fn()} />);
    expect(screen.getByRole('button', { name: '1 Open a sheet, done' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '2 Say what should hold, current' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^3 / })).toBeNull();
  });

  it('adds data-line only when a line is given, and marks done tiles', () => {
    const { container } = render(<StepTrack steps={steps(2, [true, true, false])} onStep={vi.fn()} lines={{ 2: '1 rule' }} />);
    const items = [...container.querySelectorAll('li')];
    expect(items.map((li) => li.getAttribute('data-line'))).toEqual([null, '1 rule', null]);
    expect(items.map((li) => li.classList.contains('step-done'))).toEqual([true, false, false]);
  });
});
