// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeScenarioPort } from '../../testing/fakeScenarioPort';
import { FakeSource, GuidedHost, heroModel } from '../../testing/guidedRunRig';
import type { Snapshot } from '../../testing/guidedRunRig';
import { GUIDED_CHECKING_MIN_MS, GUIDED_STEP_TWO_MS } from './useGuidedRun';

// Spec cold-read-design, Requirement 33, J1: the sample run holds Step 2 with the filled rule, then
// starts a whole-budget Check that stays on the Checking screen for a least time; with
// Reduced_Motion it goes straight to Step 3 and holds nothing. Limit: jsdom, the real useRules, a
// fake workbook source and a fake scenario port. Real timers with short holds, not the 2.2 s default.

afterEach(cleanup);

function setup(extra: { reduced?: boolean; holdMs?: number; checkingMinMs?: number }): {
  source: FakeSource;
  snap: { current: Snapshot | null };
} {
  const source = new FakeSource();
  const port = new FakeScenarioPort({ fn: { rows: [], otherwise: [{ kind: 'value', value: 1 }] } });
  const snap: { current: Snapshot | null } = { current: null };
  render(<GuidedHost source={source} port={port} snapshot={snap} {...extra} />);
  return { source, snap };
}

const now = (snap: { current: Snapshot | null }): Snapshot => {
  if (snap.current === null) throw new Error('not rendered');
  return snap.current;
};

describe('the sample run holds Step 2, then checks (J1)', () => {
  it('uses the mock timings by default', () => {
    expect(GUIDED_STEP_TWO_MS).toBe(2200);
    expect(GUIDED_CHECKING_MIN_MS).toBe(2400);
  });

  it('shows Step 2 while filling, is disabled, and starts the whole-budget Check after the hold', async () => {
    const { source, snap } = setup({ holdMs: 150, checkingMinMs: 200 });
    act(() => screen.getByRole('button', { name: 'Run the sample' }).click());
    act(() => source.load(heroModel()));
    await waitFor(() => expect(now(snap).guided.filling).toBe(true));
    // The rig has no App, so no `openEnded` moves the view; App.problems.test.tsx checks Step 2 itself.
    expect(now(snap).starts).toHaveLength(0);
    expect(now(snap).guided.disabled).toBe(true);
    await waitFor(() => expect(now(snap).starts).toHaveLength(1));
    expect(now(snap).guided.filling).toBe(false);
    expect(now(snap).starts[0]?.options).toEqual({ exhaustBudget: true, minDurationMs: 200 });
    expect(now(snap).nav.view).toEqual({ step: 3, view: 'overview' });
  });

  it('keeps the Check running for the least Checking time, its real runs spread over it', async () => {
    const { source, snap } = setup({ holdMs: 0, checkingMinMs: 300 });
    act(() => screen.getByRole('button', { name: 'Run the sample' }).click());
    const started = Date.now();
    act(() => source.load(heroModel()));
    await waitFor(() => expect(now(snap).rules.rules.check).not.toBeNull());
    await waitFor(() => expect(now(snap).rules.rules.check).toBeNull(), { timeout: 3000 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(250);
    expect(now(snap).rules.rules.rules[0]?.result).not.toBeNull();
  });

  it('with Reduced_Motion goes to Step 3 at the press and holds nothing', async () => {
    const { source, snap } = setup({ reduced: true, holdMs: 5000, checkingMinMs: 5000 });
    act(() => screen.getByRole('button', { name: 'Run the sample' }).click());
    expect(now(snap).navEvents).toEqual([
      { type: 'openStarted', kind: 'guided' },
      { type: 'stepChosen', step: 3 },
    ]);
    act(() => source.load(heroModel()));
    await waitFor(() => expect(now(snap).starts).toHaveLength(1));
    expect(now(snap).guided.filling).toBe(false);
    expect(now(snap).starts[0]?.options).toEqual({ exhaustBudget: true });
    await waitFor(() => expect(now(snap).rules.rules.check).toBeNull());
  });

  it('starts no Check when another workbook replaces the sample during the hold', async () => {
    const { source, snap } = setup({ holdMs: 150 });
    act(() => screen.getByRole('button', { name: 'Run the sample' }).click());
    act(() => source.load(heroModel()));
    await waitFor(() => expect(now(snap).guided.filling).toBe(true));
    act(() => source.load(heroModel('other.xlsx'), 'commission-basic'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });
    expect(now(snap).starts).toHaveLength(0);
    expect(now(snap).guided.filling).toBe(false);
  });
});
