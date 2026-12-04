// @vitest-environment jsdom
// Cold Read task 5.2: a Screen shows at most one heat button. Limit: it renders the Screens that can be
// mounted from literal props (the Landing with its band, the File_Problem, the All_Clear_State, the
// Checking_Screen). The others are covered by the browser tests, which count `.heat` per Screen.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SITE_CONFIG } from '../guided/siteConfig';
import { AllClear } from '../screens/AllClear';
import { CheckingScreen } from '../screens/CheckingScreen';
import { Landing } from '../screens/Landing';
import { TopBand } from '../screens/TopBand';
import { WhatNext } from '../screens/WhatNext';

afterEach(cleanup);

const heat = (c: HTMLElement): number => c.querySelectorAll('.heat').length;

describe('one heat button for each Screen', () => {
  it('the Landing and its band', () => {
    const { container } = render(
      <>
        <TopBand steps={[]} onStep={vi.fn()} runSample={{ onRun: vi.fn(), disabled: false }} />
        <Landing problem={null} busy={null} config={SITE_CONFIG} onOpenFiles={vi.fn()} onOpenSample={vi.fn()} />
      </>,
    );
    expect(heat(container)).toBe(1);
  });

  it('the Landing with a File_Problem, the band holding a plain Run the sample', () => {
    const problem = { text: 'Problem.', fix: 'Fix it.' };
    const { container } = render(
      <>
        <TopBand steps={[]} onStep={vi.fn()} runSample={{ onRun: vi.fn(), disabled: false, heat: false }} />
        <Landing problem={problem as never} busy={null} config={SITE_CONFIG} onOpenFiles={vi.fn()} onOpenSample={vi.fn()} />
      </>,
    );
    expect(heat(container)).toBe(1);
  });

  it('the All_Clear_State', () => {
    const { container } = render(<><AllClear scenarios={10} rules={1} unreachable={0} /><WhatNext onAddRule={vi.fn()} onTryAnother={vi.fn()} /></>);
    expect(heat(container)).toBe(1);
  });

  it('the Checking_Screen', () => {
    const { container } = render(<CheckingScreen finished={0} total={1} runningSentence={null} budget={2000} planned={78} reduced={false} />);
    expect(heat(container)).toBe(0);
  });
});
