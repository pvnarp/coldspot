// The frame around one Screen (spec 3, Requirement 16, criterion 13, and Requirement 13, criterion
// 15). It sets the document title from a fixed table, wraps the content in <main>, moves focus to
// the Screen heading when the Screen changes (not on first load), and holds the error boundary.

import { Component, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { logFault } from '../../log/safeLog';
import type { Screen } from '../guided/screenTypes';
import { reloadPage } from './reloadPage';

/** Fixed text only: no Workbook_Data reaches the document title. */
export const SCREEN_TITLES: Readonly<Record<Screen, string>> = {
  landing: 'Open a sheet',
  loading: 'Opening your sheet',
  file_problem: 'File problem',
  say: 'Say what should hold',
  fix: 'Rule needs a fix',
  checking: 'Checking',
  overview: 'Overview',
  findings: 'Findings',
  detail: 'Finding detail',
  all_clear: 'All clear',
};

export const BOUNDARY_TEXT = 'Something went wrong showing this screen. Open the sheet again.';

interface BoundaryProps {
  children?: ReactNode;
}

interface BoundaryState {
  failed: boolean;
}

class ScreenBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  // Only a category and a code are logged. The error object, its message and its stack are not read.
  override componentDidCatch(): void {
    logFault({ category: 'rules', code: 'rules_exception' });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="screen-error" role="alert">
        <h1 tabIndex={-1}>{BOUNDARY_TEXT}</h1>
        <button type="button" className="screen-error-button" onClick={reloadPage}>
          Back to the start
        </button>
      </div>
    );
  }
}

// The design's props are `{ screen, children }`.
export interface ScreenFrameProps {
  screen: Screen;
  children?: ReactNode;
  /** Screens that share one key keep their content mounted across a change. Defaults to the Screen, and Loading shares the Landing's key. */
  boundaryKey?: string;
}

export function ScreenFrame({ screen, children, boundaryKey }: ScreenFrameProps): React.JSX.Element {
  const main = useRef<HTMLElement>(null);
  const shown = useRef<Screen | null>(null);

  useEffect(() => {
    document.title = `Coldspot: ${SCREEN_TITLES[screen]}`;
  }, [screen]);

  useEffect(() => {
    const first = shown.current === null;
    const changed = shown.current !== screen;
    shown.current = screen;
    if (first || !changed) return;
    // The Loading screen shows the same page as the Landing with the Drop_Zone disabled, so it has
    // no new heading to announce. Moving focus then would take it from wherever the user is while
    // the load runs. The Screen that ends the load takes the focus.
    if (screen === 'loading') return;
    // The Fix_Screen moves the focus to the first slot at fault itself (Requirement 7, criterion 9).
    if (screen === 'fix') return;
    const heading = main.current?.querySelector<HTMLElement>('h1');
    if (heading === null || heading === undefined) return;
    if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
    heading.focus();
  }, [screen]);

  return (
    <main ref={main} className="screen-frame flow">
      <ScreenBoundary key={boundaryKey ?? (screen === 'loading' ? 'landing' : screen)}>{children}</ScreenBoundary>
    </main>
  );
}
