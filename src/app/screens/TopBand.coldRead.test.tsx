// @vitest-environment jsdom
// Cold Read task 3.1: the wrappers of the band. Limit: jsdom applies no CSS.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StepInfo } from '../guided/stepTrack';
import { TopBand } from './TopBand';

afterEach(cleanup);

const LABELS = ['1 Open a sheet', '2 Say what should hold', '3 See what breaks'] as const;

function steps(current: 1 | 2 | 3): StepInfo[] {
  return ([1, 2, 3] as const).map((n) => ({
    step: n,
    label: LABELS[n - 1] as StepInfo["label"],
    available: true,
    current: n === current,
    done: n < current,
  }));
}

describe('TopBand, Cold Read markup', () => {
  it('keeps top-band and adds the band wrappers', () => {
    const { container } = render(<TopBand steps={steps(1)} onStep={vi.fn()} runSample={{ onRun: vi.fn(), disabled: false }} />);
    const header = container.querySelector('header');
    expect(header?.classList.contains('top-band')).toBe(true);
    expect(header?.classList.contains('cold-band')).toBe(true);
    expect(container.querySelector('.band-row .brand-mark')).not.toBeNull();
    expect(container.querySelector('.band-cta')).not.toBeNull();
  });

  it('the step line is decoration and follows the current step', () => {
    for (const [step, cls] of [[1, 'at1'], [2, 'at2'], [3, 'at3']] as const) {
      const { container } = render(<TopBand steps={steps(step)} onStep={vi.fn()} />);
      const line = container.querySelector('.step-line');
      expect(line?.getAttribute('aria-hidden')).toBe('true');
      expect(line?.querySelector(`i.${cls}`)).not.toBeNull();
      cleanup();
    }
  });

  it('still finds the Run the sample button by its name, with no style attribute', () => {
    const { container } = render(<TopBand steps={steps(1)} onStep={vi.fn()} runSample={{ onRun: vi.fn(), disabled: false }} />);
    expect(screen.getByRole('button', { name: 'Run the sample' })).toBeTruthy();
    expect(container.querySelectorAll('[style]').length).toBe(0);
  });

  it('has no call to action wrapper on a Screen that passes no runSample', () => {
    const { container } = render(<TopBand steps={steps(2)} onStep={vi.fn()} />);
    expect(container.querySelector('.band-cta')).toBeNull();
  });
});
