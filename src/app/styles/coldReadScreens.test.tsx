// @vitest-environment jsdom
// Cold Read task 2.3: no Style_Attribute on the Screens that mount from literal props. Limit: jsdom,
// not the built page; the Say_Screen, Overview, Results_View and Finding_Detail are checked in the
// browser by e2e-guided/coldread.styles.spec.ts, which counts [style] on every Screen of the build.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { styleAttributes } from '../../testing/styleAttributes';
import { SITE_CONFIG } from '../guided/siteConfig';
import { AllClear } from '../screens/AllClear';
import { CheckingScreen } from '../screens/CheckingScreen';
import { FileProblem } from '../screens/FileProblem';
import { Landing } from '../screens/Landing';
import { StepTrack } from '../screens/StepTrack';
import { TopBand } from '../screens/TopBand';

afterEach(cleanup);

const noop = vi.fn();
const PROBLEMS = [
  { text: 'That file is not a workbook.', fix: 'Choose an .xlsx file.' },
  { text: 'That file is too large.', fix: 'Choose a smaller file.' },
  { text: 'That file could not be read.', fix: 'Choose another file.' },
  { text: 'That workbook has no formulas.', fix: 'Choose a workbook with formulas.' },
];

describe('no Style_Attribute on the Screens', () => {
  it('the Landing, with and without a File_Problem, and its band', () => {
    const { container } = render(
      <>
        <TopBand steps={[]} onStep={noop} runSample={{ onRun: noop, disabled: false }} />
        <Landing problem={null} busy={null} config={SITE_CONFIG} onOpenFiles={noop} onOpenSample={noop} />
      </>,
    );
    expect(styleAttributes(container)).toEqual([]);
  });

  it.each(PROBLEMS)('the File_Problem: $text', (problem) => {
    const { container } = render(<FileProblem problem={problem as never} onChoose={noop} />);
    expect(styleAttributes(container)).toEqual([]);
  });

  it('the Checking_Screen and the All_Clear_State', () => {
    const a = render(<CheckingScreen finished={1} total={2} runningSentence="A1 holds" budget={2000} reduced={false} />);
    expect(styleAttributes(a.container)).toEqual([]);
    const b = render(<AllClear scenarios={5} rules={1} unreachable={2} onAddRule={noop} />);
    expect(styleAttributes(b.container)).toEqual([]);
  });

  it('the Step_Track', () => {
    const { container } = render(
      <StepTrack
        steps={[
          { step: 1, label: '1 Open a sheet', available: true, current: false, done: true },
          { step: 2, label: '2 Say what should hold', available: true, current: true, done: false },
          { step: 3, label: '3 See what breaks', available: false, current: false, done: false },
        ]}
        onStep={noop}
        lines={{ 1: 'a.xlsx', 2: '1 rule' }}
      />,
    );
    expect(styleAttributes(container)).toEqual([]);
  });

  it('a planted element with a style attribute is caught by the same check', () => {
    const { container } = render(<p style={{ color: 'red' }} className="x">planted</p>);
    expect(styleAttributes(container)).toEqual([{ tag: 'p', className: 'x', style: 'color: red;' }]);
  });
});
