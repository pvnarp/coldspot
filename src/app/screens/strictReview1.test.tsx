// @vitest-environment jsdom
// Cold Read group 17 (strict review round 1, the round 1 review (kept outside the repo)): the markup parts of the
// fixes. Limit: jsdom applies no CSS, so sizes and positions are covered by strictReview1.test.ts (text
// scans) and by the guided browser spec, not here.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DetailView } from '../../rules/view/detailView';
import type { MapSheet } from '../../rules/view/mapTiles';
import { DropZone } from '../DropZone';
import type { StepInfo } from '../guided/stepTrack';
import { FindingEvidence } from '../parts/FindingCard';
import { FileExtrasContext, FileLine, FileNameContext } from '../parts/FileLine';
import { sheetPreview } from '../parts/previewModel';
import { ViewSwitch } from '../parts/ViewSwitch';
import { FooterCredit, FOOTER_CREDIT_TEXT } from './FooterCredit';
import { LANDING_FILE_INPUT_ID } from './Landing';
import { StepTrack } from './StepTrack';
import { TopBand } from './TopBand';
import { WorkbookMap } from './WorkbookMap';

afterEach(cleanup);

const LABELS = ['1 Open a sheet', '2 Say what should hold', '3 See what breaks'] as const;

function info(step: 1 | 2 | 3, current: boolean, done: boolean): StepInfo {
  return { step, label: LABELS[step - 1] as StepInfo['label'], available: true, current, done };
}

describe('17.6 (delta 2.1) the step state', () => {
  it('a current Step that is also done keeps its number and both classes', () => {
    const { container } = render(
      <StepTrack steps={[info(1, false, true), info(2, true, true), info(3, false, false)]} onStep={vi.fn()} />,
    );
    const items = container.querySelectorAll('li');
    const second = items[1];
    expect(second?.classList.contains('step-current')).toBe(true);
    expect(second?.classList.contains('step-done')).toBe(true);
    expect(second?.querySelector('button')?.getAttribute('data-no')).toBe('2');
    // The accessible label still carries the number and both states.
    expect(second?.querySelector('.step-text')?.textContent).toBe('2 Say what should hold, current, done');
  });

  it('a done Step that is not current has the done class and no current class', () => {
    const { container } = render(
      <StepTrack steps={[info(1, false, true), info(2, true, false), info(3, false, false)]} onStep={vi.fn()} />,
    );
    const first = container.querySelectorAll('li')[0];
    expect(first?.classList.contains('step-done')).toBe(true);
    expect(first?.classList.contains('step-current')).toBe(false);
  });
});

describe('17.12 (delta 3.2) the onband button', () => {
  it('opens the Landing file input from its own click handler', () => {
    const picked = vi.fn();
    render(
      <>
        <TopBand
          steps={[info(1, true, false), info(2, false, false), info(3, false, false)]}
          onStep={vi.fn()}
          runSample={{ onRun: vi.fn(), disabled: false }}
          ownWorkbook={{ inputId: LANDING_FILE_INPUT_ID, busy: false }}
        />
        <DropZone onOpen={vi.fn()} disabled={false} inputId={LANDING_FILE_INPUT_ID} />
      </>,
    );
    const input = document.getElementById(LANDING_FILE_INPUT_ID);
    expect(input).not.toBeNull();
    input?.addEventListener('click', picked);
    const button = screen.getByRole('button', { name: 'Use my own workbook' });
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.classList.contains('onband')).toBe(true);
    fireEvent.click(button);
    expect(picked).toHaveBeenCalledTimes(1);
  });

  function renderBand(busy: boolean): void {
    render(
      <TopBand
        steps={[info(1, true, false), info(2, false, false), info(3, false, false)]}
        onStep={vi.fn()}
        runSample={{ onRun: vi.fn(), disabled: false }}
        ownWorkbook={{ inputId: LANDING_FILE_INPUT_ID, busy }}
      />,
    );
  }

  it('comes after "Run the sample" in the tab order and takes focus', () => {
    renderBand(false);
    const tabbable = Array.from(document.querySelectorAll<HTMLElement>('button, a[href], input, [tabindex]')).filter(
      (el) => !el.hasAttribute('disabled') && el.tabIndex >= 0,
    );
    const names = tabbable.map((el) => el.textContent);
    const run = names.indexOf('Run the sample');
    expect(run).toBeGreaterThanOrEqual(0);
    expect(names[run + 1]).toBe('Use my own workbook');
    const button = screen.getByRole('button', { name: 'Use my own workbook' });
    button.focus();
    expect(document.activeElement).toBe(button);
  });

  it('opens the picker from the keyboard (Enter and Space click a focused button)', () => {
    // jsdom does not turn a key press into a click, so the test checks the two things it can: the
    // element is a native button, and its click opens the input. The real Enter press is in
    // e2e/band-keyboard.spec.ts.
    const picked = vi.fn();
    render(
      <>
        <TopBand
          steps={[info(1, true, false), info(2, false, false), info(3, false, false)]}
          onStep={vi.fn()}
          runSample={{ onRun: vi.fn(), disabled: false }}
          ownWorkbook={{ inputId: LANDING_FILE_INPUT_ID, busy: false }}
        />
        <DropZone onOpen={vi.fn()} disabled={false} inputId={LANDING_FILE_INPUT_ID} />
      </>,
    );
    document.getElementById(LANDING_FILE_INPUT_ID)?.addEventListener('click', picked);
    const button = screen.getByRole('button', { name: 'Use my own workbook' });
    button.focus();
    fireEvent.click(document.activeElement as HTMLElement);
    expect(picked).toHaveBeenCalledTimes(1);
  });

  it('is truly disabled while the app is busy and does not open the picker', () => {
    const picked = vi.fn();
    render(
      <>
        <TopBand
          steps={[info(1, true, false), info(2, false, false), info(3, false, false)]}
          onStep={vi.fn()}
          runSample={{ onRun: vi.fn(), disabled: true }}
          ownWorkbook={{ inputId: LANDING_FILE_INPUT_ID, busy: true }}
        />
        <DropZone onOpen={vi.fn()} disabled={true} inputId={LANDING_FILE_INPUT_ID} />
      </>,
    );
    document.getElementById(LANDING_FILE_INPUT_ID)?.addEventListener('click', picked);
    const button = screen.getByRole('button', { name: 'Use my own workbook' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(picked).not.toHaveBeenCalled();
  });

  it('is absent when the band does not ask for it', () => {
    render(<TopBand steps={[info(1, true, false), info(2, false, false), info(3, false, false)]} onStep={vi.fn()} runSample={{ onRun: vi.fn(), disabled: false }} />);
    expect(screen.queryByText('Use my own workbook')).toBeNull();
  });
});

const DETAIL: DetailView = {
  heading: 'Tracker!M21 should stay the same',
  brokenAt: 'Broken at Tracker!M21',
  why: 'Tracker!M21 was $6,701.93 before and $10,052.89 after.',
  expectedLabel: 'Expected',
  expected: '$6,701.93',
  actualLabel: 'Actual',
  actual: '$10,052.89',
  offBy: '+$3,350.96',
  inputRows: [],
  compare: {
    before: { title: 'before', rows: [], watched: null },
    after: {
      title: 'after',
      rows: [
        { label: 'Tracker!B19', value: '10,000,000.00' },
        { label: 'Tracker!B20', value: '-5,000,000.00' },
        { label: 'Tracker!B21', value: '5,000,000.00' },
      ],
      watched: { label: 'Tracker!M21', value: '10,052.89' },
    },
  },
  inputs: [],
  narrowingNote: null,
  notAProof: 'Not a proof.',
  tried: { heading: 'Coldspot tried 4 scenarios.', lines: [], note: null, other: 'Other inputs were not tried.' },
  blocks: [],
  copyText: '',
};

describe('17.22 (delta 5.1) the finding card evidence', () => {
  it('has the compare row and a preview grid with exactly one ghost cell at the broken cell', () => {
    const { container } = render(<FindingEvidence detail={DETAIL} />);
    const figures = [...container.querySelectorAll('.finding-figure')].map((f) => f.querySelector('dt')?.textContent);
    expect(figures).toEqual(['Expected', 'Actual', 'Off by']);
    expect(container.querySelector('.finding-figure-actual dd')?.textContent).toBe('$10,052.89');
    const ghosts = container.querySelectorAll('td.ghost');
    expect(ghosts).toHaveLength(1);
    const row = ghosts[0]?.closest('tr');
    expect(row?.querySelector('th')?.textContent).toBe('21');
    expect(ghosts[0]?.textContent).toBe('10,052.89');
    // Columns B and M are not next to each other, so one run column "C to L" sits between them.
    expect([...container.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['', 'B', 'C to L', 'M']);
    expect(container.querySelectorAll('td.in')).toHaveLength(3);
    expect(container.querySelectorAll('[style]')).toHaveLength(0);
  });

  it('leaves Off by out when there is none, and draws nothing without a broken cell address', () => {
    const noOff = render(<FindingEvidence detail={{ ...DETAIL, offBy: null }} />);
    expect(noOff.container.querySelectorAll('.finding-figure')).toHaveLength(2);
    cleanup();
    const odd: DetailView = { ...DETAIL, compare: { ...DETAIL.compare, after: { ...DETAIL.compare.after, watched: { label: 'no address', value: '1' } } } };
    expect(sheetPreview(odd)).toBeNull();
    const { container } = render(<FindingEvidence detail={odd} />);
    expect(container.querySelector('table')).toBeNull();
  });

  it('keeps only the cells on the broken cell sheet', () => {
    const mixed: DetailView = {
      ...DETAIL,
      compare: {
        ...DETAIL.compare,
        after: {
          ...DETAIL.compare.after,
          rows: [...DETAIL.compare.after.rows, { label: 'Other!A1', value: '1' }],
        },
      },
    };
    const model = sheetPreview(mixed);
    expect(model?.sheet).toBe('Tracker');
    expect(model?.rows.map((r) => r.row)).toEqual([19, 20, 21]);
  });
});

const SHEET: MapSheet = {
  name: 'Tracker',
  hidden: false,
  summary: 'Tracker: 2 formula cells',
  mode: 'cells',
  originCol: 1,
  originRow: 1,
  cols: 5,
  rows: 3,
  blockRows: 1,
  blockCols: 1,
  tiles: [{ cls: 'testable', row: 0, col: 0, address: 'A1' }],
};

describe('17.16 (delta 4.1) the compact map (Requirement 32, item 3)', () => {
  it('draws one cell for each place of the crop: 5 columns by 3 rows, with a header row and a row number', () => {
    const { container } = render(<WorkbookMap sheet={SHEET} rules={[]} active={null} allClear={false} onOpen={() => undefined} />);
    const rows = container.querySelectorAll('.map .mr');
    expect(rows).toHaveLength(4);
    expect([...rows].slice(1).map((r) => r.querySelectorAll('i').length)).toEqual([5, 5, 5]);
    expect(container.querySelectorAll('.map .h')).toHaveLength(5);
  });
});

describe('17.5 (delta 1.5) the footer row', () => {
  it('keeps the credit sentence in the fine print, the second child of the footer element (round 5)', () => {
    const { container } = render(<FooterCredit onStart={() => undefined} />);
    const footer = container.querySelector('footer.footer-credit');
    expect(footer?.querySelector('.appfoot-fine .appfoot-credit')?.textContent).toBe(FOOTER_CREDIT_TEXT);
    expect(footer?.children).toHaveLength(2);
  });
});

describe('17.18 and 17.19 (delta 4.3, 4.4) the file row and the view switch', () => {
  it('shows the detail and a Change link beside the exact file name, only when asked', () => {
    const onChange = vi.fn();
    const { container } = render(
      <FileNameContext.Provider value="book.xlsx">
        <FileExtrasContext.Provider value={{ detail: 'Tracker, 189 formula cells', onChange }}>
          <FileLine withChange />
          <FileLine />
        </FileExtrasContext.Provider>
      </FileNameContext.Provider>,
    );
    expect(container.querySelectorAll('.workbook-name')).toHaveLength(2);
    expect(container.querySelector('.file-row .workbook-name')?.textContent).toBe('book.xlsx');
    expect(container.querySelector('.file-detail')?.textContent).toBe('Tracker, 189 formula cells');
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('.file-row')).toHaveLength(1);
  });

  it('keeps the accessible names of the switch and hides the count from them', () => {
    render(<ViewSwitch current="overview" onChoose={vi.fn()} count={3} />);
    expect(screen.getByRole('button', { name: /^Overview/ }).textContent).toBe('Overview (current)');
    expect(screen.getByRole('button', { name: 'Findings' })).toBeTruthy();
    expect(document.querySelector('.view-switch-count')?.textContent).toBe('3');
  });
});
