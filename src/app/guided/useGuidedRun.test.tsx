// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HERO_SAMPLE_ID } from '../../samples/manifest';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import type { SheetFunction } from '../../testing/fakeScenarioPort';
import { FakeSource, GuidedHost, heroModel } from '../../testing/guidedRunRig';
import type { Snapshot } from '../../testing/guidedRunRig';

// Task 7.3 (Requirements 2.5, 5.1, 5.2, 5.3, 5.5, 5.6, 5.9; design, Data flow, Run).
// Limit: jsdom, a fake workbook source settled by hand, the real useRules and a fake scenario port.
// No worker, no network and no App.

afterEach(cleanup);

const FN: SheetFunction = { rows: [], otherwise: [{ kind: 'value', value: 1 }] };

function setup(lateAt?: number): { source: FakeSource; port: FakeScenarioPort; snap: { current: Snapshot | null } } {
  const source = new FakeSource();
  const port = new FakeScenarioPort(lateAt === undefined ? { fn: FN } : { fn: FN, lateAt });
  const snap: { current: Snapshot | null } = { current: null };
  render(<GuidedHost source={source} port={port} snapshot={snap} />);
  return { source, port, snap };
}

function now(snap: { current: Snapshot | null }): Snapshot {
  if (snap.current === null) throw new Error('not rendered');
  return snap.current;
}

function press(): void {
  act(() => {
    screen.getByRole('button', { name: 'Run the sample' }).click();
  });
}

describe('useGuidedRun', () => {
  // Edited for J1 (spec cold-read-design, Requirement 33): the sample run now shows Step 2 with the
  // filled rule first, so a press says only `openStarted`; Step 3 follows when the Check starts.
  it('asks only for the Hero_Sample, and moves the view to step 3 when the Check starts (criteria 5.1, 5.9, 2.5; J1)', async () => {
    const { source, snap } = setup();
    press();
    expect(source.requests).toEqual([HERO_SAMPLE_ID]);
    expect(now(snap).navEvents).toEqual([{ type: 'openStarted', kind: 'guided' }]);
    act(() => source.load(heroModel()));
    await waitFor(() => expect(now(snap).starts).toHaveLength(1));
    expect(now(snap).navEvents).toEqual([
      { type: 'openStarted', kind: 'guided' },
      { type: 'stepChosen', step: 3 },
    ]);
    expect(now(snap).nav.view).toEqual({ step: 3, view: 'overview' });
  });

  it('is disabled while a load runs and run() does nothing then (criterion 5.3)', () => {
    const { source, snap } = setup();
    press();
    expect(source.state.phase).toBe('loading');
    expect((screen.getByRole('button', { name: 'Run the sample' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => now(snap).guided.run());
    expect(source.requests).toHaveLength(1);
  });

  it('starts one Check after the rules store holds the new workbook (criteria 5.1, 5.2)', async () => {
    const { source, snap } = setup();
    press();
    const model = heroModel();
    act(() => source.load(model));
    await waitFor(() => expect(now(snap).starts).toHaveLength(1));
    // Edited for J1: the start now asks for the whole scenario budget.
    expect(now(snap).starts[0]).toEqual({ workbookKeyWasModel: true, ruleCount: 1, options: { exhaustBudget: true } });
    // The Check ends on its own; the Overview move on its end is the App's nav effect (a later task).
    await waitFor(() => expect(now(snap).rules.rules.check).toBeNull());
    expect(now(snap).rules.rules.rules[0]?.result).not.toBeNull();
    // More renders do not start another.
    act(() => source.dispatch({ type: 'openStarted' }));
    expect(now(snap).starts).toHaveLength(1);
    expect(now(snap).nav.view).toEqual({ step: 3, view: 'overview' });
  });

  it('is disabled while a Check runs, and run() does nothing then (criterion 5.3)', async () => {
    const { source, port, snap } = setup(1);
    press();
    act(() => source.load(heroModel()));
    await waitFor(() => expect(now(snap).rules.rules.check).not.toBeNull());
    expect((screen.getByRole('button', { name: 'Run the sample' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => now(snap).guided.run());
    expect(source.requests).toHaveLength(1);
    act(() => port.release());
    await waitFor(() => expect(now(snap).rules.rules.check).toBeNull());
    expect((screen.getByRole('button', { name: 'Run the sample' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a rejection starts no Check, and a later load of the sample by hand starts none (criterion 5.5)', async () => {
    const { source, snap } = setup();
    press();
    act(() => source.dispatch({ type: 'importRejected', rejection: { code: 'fetch_failed', step: 'fetching the sample' } }));
    act(() => {
      source.openSample(HERO_SAMPLE_ID);
      source.load(heroModel('again.xlsx'));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(now(snap).starts).toHaveLength(0);
    expect(now(snap).scenarioRuns).toBe(0);
  });

  it('a partial load starts no Check (criterion 5.5)', async () => {
    const { source, snap } = setup();
    press();
    act(() =>
      source.dispatch({
        type: 'partial',
        partialLoad: {
          kind: 'partialLoad',
          fileName: 'hero.xlsx',
          failedSheets: [{ name: 'Tracker', reason: 'too_large' }],
          text: 'One sheet did not load.',
        },
      }),
    );
    act(() => source.load(heroModel('later.xlsx')));
    await act(async () => {
      await Promise.resolve();
    });
    expect(now(snap).starts).toHaveLength(0);
  });

  it('an engine failure starts no Check (criterion 5.5)', async () => {
    const { source, snap } = setup();
    press();
    act(() => source.dispatch({ type: 'engineFailed', failure: { kind: 'worker_error' } }));
    act(() => source.load(heroModel('later.xlsx')));
    await act(async () => {
      await Promise.resolve();
    });
    expect(now(snap).starts).toHaveLength(0);
  });

  it('another open clears the pending start (design, Run, step 5)', async () => {
    const { source, snap } = setup();
    press();
    act(() => source.load(heroModel('other.xlsx'), 'commission-correct'));
    await act(async () => {
      await Promise.resolve();
    });
    act(() => source.load(heroModel('hand.xlsx')));
    await act(async () => {
      await Promise.resolve();
    });
    expect(now(snap).starts).toHaveLength(0);
  });

  it('starts no Check on a load of a sample from the list, or of the Hero_Sample by hand (criterion 5.6)', async () => {
    const { source, snap } = setup();
    act(() => {
      source.openSample('commission-basic');
      source.load(heroModel('basic.xlsx'), 'commission-basic');
    });
    act(() => {
      source.openSample(HERO_SAMPLE_ID);
      source.load(heroModel('hero-by-hand.xlsx'));
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(now(snap).starts).toHaveLength(0);
    expect(now(snap).scenarioRuns).toBe(0);
    expect(now(snap).rules.rules.rules).toHaveLength(1);
  });

  it('an add and a change of a Rule start no Check (criterion 5.2)', async () => {
    const { source, snap } = setup();
    act(() => {
      source.openSample(HERO_SAMPLE_ID);
      source.load(heroModel());
    });
    const spec = now(snap).rules.rules.rules[0]?.rule.spec;
    if (spec === undefined) throw new Error('no bundled rule');
    act(() => now(snap).rules.add(spec));
    act(() => now(snap).rules.change(1, spec));
    await act(async () => {
      await Promise.resolve();
    });
    expect(now(snap).starts).toHaveLength(0);
    expect(now(snap).scenarioRuns).toBe(0);
  });
});
