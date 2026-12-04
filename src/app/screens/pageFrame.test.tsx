// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StepInfo } from '../guided/stepTrack';
import type { Screen } from '../guided/screenTypes';

vi.mock('../../log/safeLog', () => ({ logFault: vi.fn() }));
vi.mock('../parts/reloadPage', () => ({ reloadPage: vi.fn() }));

import { logFault } from '../../log/safeLog';
import { MarkIcon } from '../parts/MarkIcon';
import { reloadPage } from '../parts/reloadPage';
import { BOUNDARY_TEXT, SCREEN_TITLES, ScreenFrame } from '../parts/ScreenFrame';
import { FOOTER_CREDIT_TEXT, FooterCredit } from './FooterCredit';
import { StepTrack } from './StepTrack';
import { TOAST_TEXT } from './Toast';
import { TopBand } from './TopBand';

// Task 5.2. Limit: jsdom component tests from literal props. Nothing is mounted in App yet, and the
// MarkIcon path is not compared with public/favicon.svg here (task 20.1, once the owner's file exists).

afterEach(cleanup);

const LABELS = ['1 Open a sheet', '2 Say what should hold', '3 See what breaks'] as const;

function steps(patch: Partial<StepInfo>[] = [{}, {}, {}]): [StepInfo, StepInfo, StepInfo] {
  const base = (i: 0 | 1 | 2): StepInfo => ({
    step: (i + 1) as 1 | 2 | 3,
    label: LABELS[i],
    available: i === 0,
    current: i === 0,
    done: false,
    ...patch[i],
  });
  return [base(0), base(1), base(2)];
}

function noStyle(container: HTMLElement): void {
  expect(container.querySelectorAll('[style]')).toHaveLength(0);
}

describe('StepTrack', () => {
  it('shows the three Step names in order', () => {
    render(<StepTrack steps={steps()} onStep={() => undefined} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    LABELS.forEach((label, i) => expect(items[i]?.textContent).toContain(label));
  });

  it('marks only the current Step with aria-current="step" and with text', () => {
    const { container } = render(
      <StepTrack steps={steps([{ current: false, done: true }, { available: true, current: true }, {}])} onStep={() => undefined} />,
    );
    const marked = container.querySelectorAll('[aria-current="step"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]?.textContent).toContain('2 Say what should hold');
    expect(marked[0]?.textContent).toContain('current');
    noStyle(container);
  });

  it('shows the text "done" on done Steps only', () => {
    render(<StepTrack steps={steps([{ done: true, current: false }, { available: true, current: true }, {}])} onStep={() => undefined} />);
    const items = screen.getAllByRole('listitem');
    expect(within(items[0] as HTMLElement).getByText('done')).toBeTruthy();
    expect(within(items[1] as HTMLElement).queryByText('done')).toBeNull();
    expect(within(items[2] as HTMLElement).queryByText('done')).toBeNull();
  });

  it('shows an unavailable Step as plain text with no button', () => {
    render(<StepTrack steps={steps()} onStep={() => undefined} />);
    const items = screen.getAllByRole('listitem');
    expect(within(items[1] as HTMLElement).queryByRole('button')).toBeNull();
    expect(within(items[2] as HTMLElement).queryByRole('button')).toBeNull();
    expect(items[1]?.textContent).toContain('2 Say what should hold');
    expect(within(items[0] as HTMLElement).getByRole('button')).toBeTruthy();
  });

  it('calls onStep with the number of an available Step that is chosen', () => {
    const onStep = vi.fn();
    render(<StepTrack steps={steps([{ current: true }, { available: true, current: false }, { available: true }])} onStep={onStep} />);
    fireEvent.click(screen.getByRole('button', { name: /2 Say what should hold/ }));
    fireEvent.click(screen.getByRole('button', { name: /3 See what breaks/ }));
    expect(onStep.mock.calls).toEqual([[2], [3]]);
  });

  it('always holds "Step {n} of 3: {name}" for the current Step, for the phone layout', () => {
    render(<StepTrack steps={steps([{ current: false }, { available: true, current: true }, {}])} onStep={() => undefined} />);
    expect(screen.getByText('Step 2 of 3: Say what should hold')).toBeTruthy();
    expect(screen.queryByText(/Step 1 of 3/)).toBeNull();
    expect(screen.queryByText(/Step 3 of 3/)).toBeNull();
  });
});

describe('MarkIcon', () => {
  it('is an inline svg with no xmlns attribute and no external reference', () => {
    const { container } = render(<MarkIcon />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.hasAttribute('xmlns')).toBe(false);
    expect(container.innerHTML).not.toMatch(/https?:|data:|href=/);
    expect(container.querySelector('path')).not.toBeNull();
    noStyle(container);
  });

  it('is hidden from assistive tech without a title and named with one', () => {
    const { container, rerender } = render(<MarkIcon />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    rerender(<MarkIcon title="Coldspot mark" />);
    expect(screen.getByRole('img', { name: 'Coldspot mark' })).toBeTruthy();
  });
});

describe('FooterCredit', () => {
  // Round 5 (Requirement 37): brand and tagline, two links, then the fine print rows.
  const TEXT =
    'Open source under GPLv3. Built by Pavan Aripakula for Kiroween 2026 with Kiro. Sample sheets are invented test material.';
  const PRIVACY = 'Runs in your browser. Your sheet never leaves your device.';

  it('holds the brand, the tagline, the two links and the fine print rows in order', () => {
    expect(FOOTER_CREDIT_TEXT).toBe(TEXT);
    const { container } = render(<FooterCredit onStart={() => undefined} />);
    expect(container.querySelector('.appfoot-credit')?.textContent).toBe(TEXT);
    expect(container.querySelector('.appfoot-privacy')?.textContent).toBe(PRIVACY);
    expect(container.textContent).toBe(
      `ColdspotAI writes the sheet, Coldspot tests it.Start a checkSource on GitHub${PRIVACY}${TEXT}`,
    );
  });

  it('has one anchor, the source link, and a Start a check button that calls onStart', () => {
    const onStart = vi.fn();
    const { container } = render(<FooterCredit onStart={onStart} />);
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://github.com/pvnarp/coldspot']);
    fireEvent.click(screen.getByRole('button', { name: 'Start a check' }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('names each link as it reads', () => {
    render(<FooterCredit onStart={() => undefined} />);
    for (const label of ['Start a check', 'Source on GitHub']) {
      const link = screen.getByRole(label === 'Start a check' ? 'button' : 'link', { name: label });
      expect(link.textContent).toBe(label);
      expect(link.getAttribute('aria-label')).toBeNull();
    }
  });

  it('holds only the ghost mark as an svg, and no image, script, src or style attribute', () => {
    const { container } = render(<FooterCredit onStart={() => undefined} />);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('img, script, [src]')).toHaveLength(0);
    noStyle(container);
  });
});

describe('TopBand', () => {
  it('holds the mark, the name Coldspot and the Step_Track', () => {
    const { container } = render(<TopBand steps={steps()} onStep={() => undefined} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('Coldspot')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    noStyle(container);
  });

  it('makes the mark and the name one button named "Coldspot, back to start" that chooses Step 1', () => {
    const onStep = vi.fn();
    render(<TopBand steps={steps()} onStep={onStep} />);
    const brand = screen.getByRole('button', { name: 'Coldspot, back to start' });
    expect(brand.textContent).toBe('Coldspot');
    expect(brand.getAttribute('aria-label')).toBe('Coldspot, back to start');
    expect(brand.querySelector('.brand-mark svg')).not.toBeNull();
    fireEvent.click(brand);
    expect(onStep).toHaveBeenCalledWith(1);
  });

  it('has no Run_Sample_Button without the runSample prop', () => {
    const { container } = render(<TopBand steps={steps()} onStep={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Run the sample' })).toBeNull();
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(0);
  });

  it('shows one heat button "Run the sample" that calls onRun and honours disabled', () => {
    const onRun = vi.fn();
    const { container, rerender } = render(
      <TopBand steps={steps()} onStep={() => undefined} runSample={{ onRun, disabled: false }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Run the sample' }));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('[data-heat]')).toHaveLength(1);
    rerender(<TopBand steps={steps()} onStep={() => undefined} runSample={{ onRun, disabled: true }} />);
    expect(screen.getByRole('button', { name: 'Run the sample' })).toHaveProperty('disabled', true);
  });

  it('passes a Step choice through', () => {
    const onStep = vi.fn();
    render(<TopBand steps={steps([{ current: true }, { available: true, current: false }, {}])} onStep={onStep} />);
    fireEvent.click(screen.getByRole('button', { name: /2 Say what should hold/ }));
    expect(onStep).toHaveBeenCalledWith(2);
  });
});

describe('the page frame as one page', () => {
  function Page({ heading }: { heading: string }): React.JSX.Element {
    return (
      <>
        <TopBand steps={steps()} onStep={() => undefined} runSample={{ onRun: () => undefined, disabled: false }} />
        <ScreenFrame screen="landing">
          <h1>{heading}</h1>
        </ScreenFrame>
        <FooterCredit onStart={() => undefined} />
      </>
    );
  }

  it('holds exactly one h1 and one main, whatever the frame parts add (R 1.1, 1.7)', () => {
    const { container } = render(<Page heading="Test a sheet" />);
    expect(container.querySelectorAll('h1')).toHaveLength(1);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('banner')).toHaveLength(1);
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  });

  it('shows at most one heat button (R 16.3)', () => {
    const { container } = render(<Page heading="Test a sheet" />);
    expect(container.querySelectorAll('[data-heat]').length).toBeLessThanOrEqual(1);
  });

  // R 16.14 and 16.15, for the text this group owns: the Top_Band, the Step_Track, the Footer_Credit,
  // the Toast texts, the boundary text and the Screen titles. Limit: a word scan of the rendered
  // text of these parts, not of any Screen, which later tasks scan.
  it('holds none of the banned words and not the phrase "should pay"', () => {
    const { container } = render(<Page heading="Test a sheet" />);
    const texts = [
      container.textContent ?? '',
      ...Object.values(TOAST_TEXT),
      ...Object.values(SCREEN_TITLES),
      BOUNDARY_TEXT,
    ];
    const banned = /\b(proves|proved|proven|verified|passed|guaranteed|safe)\b|should pay/i;
    for (const text of texts) expect(text).not.toMatch(banned);
  });
});

const ALL_SCREENS: Screen[] = [
  'landing',
  'loading',
  'file_problem',
  'say',
  'fix',
  'checking',
  'overview',
  'findings',
  'detail',
  'all_clear',
];

describe('ScreenFrame', () => {
  beforeEach(() => {
    document.title = 'before';
    vi.mocked(logFault).mockClear();
  });

  it('has a fixed title for each of the ten Screens, with no other text in it', () => {
    expect(Object.keys(SCREEN_TITLES).sort()).toEqual([...ALL_SCREENS].sort());
    for (const screenName of ALL_SCREENS) {
      render(
        <ScreenFrame screen={screenName}>
          <h1>Heading</h1>
        </ScreenFrame>,
      );
      expect(document.title).toBe(`Coldspot: ${SCREEN_TITLES[screenName]}`);
      expect(SCREEN_TITLES[screenName].length).toBeGreaterThan(0);
      cleanup();
    }
    expect(new Set(Object.values(SCREEN_TITLES)).size).toBe(10);
  });

  it('wraps the content in one main element', () => {
    const { container } = render(
      <ScreenFrame screen="landing">
        <h1>Heading</h1>
      </ScreenFrame>,
    );
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(within(screen.getByRole('main')).getByRole('heading', { name: 'Heading' })).toBeTruthy();
    noStyle(container);
  });

  it('does not move focus on first render', () => {
    render(
      <ScreenFrame screen="landing">
        <h1>First</h1>
      </ScreenFrame>,
    );
    expect(document.activeElement).toBe(document.body);
  });

  it('moves focus to the heading of the new Screen when the Screen changes', () => {
    const { rerender } = render(
      <ScreenFrame screen="landing">
        <h1>First</h1>
      </ScreenFrame>,
    );
    rerender(
      <ScreenFrame screen="say">
        <h1>Second</h1>
      </ScreenFrame>,
    );
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Second' }));
  });

  it('does not move focus when a re-render keeps the same Screen', () => {
    const { rerender } = render(
      <ScreenFrame screen="say">
        <h1>Same</h1>
      </ScreenFrame>,
    );
    rerender(
      <ScreenFrame screen="say">
        <h1>Same</h1>
        <p>More</p>
      </ScreenFrame>,
    );
    expect(document.activeElement).toBe(document.body);
  });

  describe('error boundary', () => {
    function Boom(): React.JSX.Element {
      throw new Error('SECRET-CELL-VALUE');
    }

    it('shows the fixed text and a "Back to the start" button that reloads, and logs category and code only', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.mocked(reloadPage).mockClear();
      const { container } = render(
        <ScreenFrame screen="overview">
          <Boom />
        </ScreenFrame>,
      );
      expect(container.textContent).toContain('Something went wrong showing this screen. Open the sheet again.');
      expect(container.textContent).not.toContain('SECRET-CELL-VALUE');
      expect(logFault).toHaveBeenCalledTimes(1);
      expect(vi.mocked(logFault).mock.calls[0]?.[0]).toEqual({ category: 'rules', code: 'rules_exception' });
      expect(reloadPage).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'Back to the start' }));
      expect(reloadPage).toHaveBeenCalledTimes(1);
      noStyle(container);
      errorSpy.mockRestore();
    });

    it('shows exactly one h1 when it catches, and the error has the alert role', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { container } = render(
        <ScreenFrame screen="overview">
          <h1>Never shown</h1>
          <Boom />
        </ScreenFrame>,
      );
      expect(container.querySelectorAll('h1')).toHaveLength(1);
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.queryByText('Never shown')).toBeNull();
      errorSpy.mockRestore();
    });

    it('still sets the title and keeps the main element when it catches', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      render(
        <ScreenFrame screen="detail">
          <Boom />
        </ScreenFrame>,
      );
      expect(screen.getAllByRole('main')).toHaveLength(1);
      expect(document.title).toBe(`Coldspot: ${SCREEN_TITLES.detail}`);
      errorSpy.mockRestore();
    });

    it('shows the new Screen again after the Screen changes', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { rerender } = render(
        <ScreenFrame screen="overview">
          <Boom />
        </ScreenFrame>,
      );
      rerender(
        <ScreenFrame screen="landing">
          <h1>Back home</h1>
        </ScreenFrame>,
      );
      expect(screen.getByRole('heading', { name: 'Back home' })).toBeTruthy();
      errorSpy.mockRestore();
    });
  });
});
