// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkbookEvent } from '../../client/workbookState';
import { HERO_SAMPLE_ID } from '../../samples/manifest';
import type { RuleResult } from '../../rules/types';
import { arbSheetFunction } from '../../testing/arbRules';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { FakeSource, GuidedHost, heroModel } from '../../testing/guidedRunRig';
import type { Snapshot } from '../../testing/guidedRunRig';

// Feature: guided-check-ui, Property 21: A Guided_Run gives the Check you would start by hand
// Validates: Requirements 5.1, 5.2, 5.5, 5.10
// Limits: jsdom, the real useRules, a fake workbook source and a fake scenario port over a generated
// sheet function. The oracle is a Check started by hand on a fresh host with the same loaded
// workbook. It says nothing about real workers or the real sample files.

afterEach(cleanup);

function mount(fn: SheetFunction): { source: FakeSource; port: FakeScenarioPort; snap: { current: Snapshot | null } } {
  const source = new FakeSource();
  const port = new FakeScenarioPort({ fn });
  const snap: { current: Snapshot | null } = { current: null };
  render(<GuidedHost source={source} port={port} snapshot={snap} />);
  return { source, port, snap };
}

function state(snap: { current: Snapshot | null }): Snapshot {
  if (snap.current === null) throw new Error('not rendered');
  return snap.current;
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

type Outcome = 'loads' | 'rejection' | 'partial' | 'engine';
const OUTCOMES: Record<Exclude<Outcome, 'loads'>, WorkbookEvent> = {
  rejection: { type: 'importRejected', rejection: { code: 'fetch_failed', step: 'fetching the sample' } },
  partial: {
    type: 'partial',
    partialLoad: { kind: 'partialLoad', fileName: 'x.xlsx', failedSheets: [{ name: 'S', reason: 'too_large' }], text: 'x' },
  },
  engine: { type: 'engineFailed', failure: { kind: 'worker_error' } },
};

function resultsOf(snap: { current: Snapshot | null }): (RuleResult | null)[] {
  return state(snap).rules.rules.rules.map((e) => e.result);
}

describe('Property 21: A Guided_Run gives the Check you would start by hand', () => {
  it('a Guided_Run gives the Rule_Results of a hand-started Check and starts one Check', async () => {
    await fc.assert(
      fc.asyncProperty(arbSheetFunction, async (fn) => {
        cleanup();
        const guided = mount(fn);
        act(() => screen.getByRole('button', { name: 'Run the sample' }).click());
        act(() => guided.source.load(heroModel('a.xlsx')));
        await waitFor(() => {
          expect(state(guided.snap).starts).toHaveLength(1);
          expect(state(guided.snap).rules.rules.check).toBeNull();
          expect(resultsOf(guided.snap).every((r) => r !== null)).toBe(true);
        });
        const guidedResults = resultsOf(guided.snap);
        const guidedRuns = guided.port.log.length;
        cleanup();

        const hand = mount(fn);
        act(() => {
          hand.source.openSample(HERO_SAMPLE_ID);
          hand.source.load(heroModel('a.xlsx'));
        });
        // The hand Check asks for the whole budget, as the Guided_Run does (J1), so both are the same Check.
        act(() => state(hand.snap).rules.startWith({ exhaustBudget: true }));
        await waitFor(() => {
          expect(state(hand.snap).rules.rules.check).toBeNull();
          expect(resultsOf(hand.snap).every((r) => r !== null)).toBe(true);
        });
        expect(state(hand.snap).starts).toHaveLength(0);
        expect(resultsOf(hand.snap)).toEqual(guidedResults);
        expect(guidedRuns).toBe(hand.port.log.length);
        expect(state(guided.snap).starts).toHaveLength(1);
        cleanup();
      }),
      { numRuns: 100 },
    );
  });

  it('a failed open starts no Check and makes no scenario request', async () => {
    await fc.assert(
      fc.asyncProperty(arbSheetFunction, fc.constantFrom<Exclude<Outcome, 'loads'>>('rejection', 'partial', 'engine'), async (fn, how) => {
        cleanup();
        const run = mount(fn);
        act(() => screen.getByRole('button', { name: 'Run the sample' }).click());
        act(() => run.source.dispatch(OUTCOMES[how]));
        await settle();
        expect(state(run.snap).starts).toHaveLength(0);
        expect(run.port.log).toHaveLength(0);
        expect(run.source.requests).toEqual([HERO_SAMPLE_ID]);
        cleanup();
      }),
      { numRuns: 100 },
    );
  });

  it('sanity: the rig loads the Hero_Sample rule', () => {
    const run = mount({ rows: [], otherwise: [{ kind: 'value', value: 0 }] });
    act(() => {
      run.source.openSample(HERO_SAMPLE_ID);
      run.source.load(heroModel());
    });
    expect(state(run.snap).rules.rules.rules).toHaveLength(1);
  });
});
