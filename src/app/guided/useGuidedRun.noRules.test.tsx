// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initialWorkbookState } from '../../client/workbookState';
import type { WorkbookState } from '../../client/workbookState';
import { initialRulesState, rulesReducer } from '../../rules/state/rulesState';
import type { RulesState } from '../../rules/state/rulesState';
import { HERO_SAMPLE_ID } from '../../samples/manifest';
import { heroModel, loadedOf } from '../../testing/guidedRunRig';
import { useGuidedRun } from './useGuidedRun';
import type { GuidedRun } from './useGuidedRun';

// Task 7.3, fix round 1 (Kiro reviewer nit): a Hero_Sample load that leaves the rules store with no
// Rules ends the pending start. The real store always seeds the Hero_Sample's bundled rule, so this
// drives the hook with chosen states instead of the real store. Limit: jsdom, no App, no worker.

afterEach(cleanup);

interface Props {
  state: WorkbookState;
  rules: RulesState;
}

describe('useGuidedRun with a Hero_Sample load that has no Rules', () => {
  it('clears the pending start, so a later load with Rules starts no Check', () => {
    const start = vi.fn();
    const guided: { current: GuidedRun | null } = { current: null };
    function Host({ state, rules }: Props): null {
      guided.current = useGuidedRun({
        workbook: { state, loading: false, openSample: () => undefined },
        rules: { rules, start },
        dispatchNav: () => undefined,
      });
      return null;
    }
    const first = heroModel('first.xlsx');
    const second = heroModel('second.xlsx');
    const idle = initialWorkbookState;
    const { rerender } = render(<Host state={idle} rules={initialRulesState} />);
    act(() => guided.current?.run());
    // The Hero_Sample loads and the store holds the workbook with zero Rules.
    const noRules = rulesReducer(initialRulesState, { type: 'workbookChanged', key: first });
    rerender(<Host state={{ ...idle, phase: 'ready', current: loadedOf(first, HERO_SAMPLE_ID) }} rules={noRules} />);
    expect(start).not.toHaveBeenCalled();
    // A later load of the Hero_Sample by hand arrives with its Rule: no Check may start.
    const withRule = rulesReducer(noRules, { type: 'workbookChanged', key: second, sampleId: HERO_SAMPLE_ID });
    expect(withRule.rules.length).toBeGreaterThan(0);
    rerender(<Host state={{ ...idle, phase: 'ready', current: loadedOf(second, HERO_SAMPLE_ID) }} rules={withRule} />);
    expect(start).not.toHaveBeenCalled();
  });
});
