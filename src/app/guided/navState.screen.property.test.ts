/**
 * Feature: guided-check-ui, Property 8: Every state shows exactly one Screen
 * Validates: Requirements 1.11, 1.12, 5.5, 8.5
 *
 * Generator: `arbWorkbookState` (empty, loading, ready with and without Formula_Cells, a rejection,
 * an engine failure, a partial load), `arbRulesState` (no check, a running check, results of every
 * status) and `arbNavState` (every View, every `pendingOpen`). Oracle: membership in the Screen
 * list, equality of two calls with the same arguments, and the ten rows of the design table
 * "Three inputs, one Screen" rewritten below as an ordered list of tests. No DOM is mounted.
 *
 * Limits: the state values are generated, so some combinations (a running check with no workbook)
 * cannot be reached through the real reducers. `screenFor` is total, so they are kept.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { WorkbookState } from '../../client/workbookState';
import type { RulesState } from '../../rules/state/rulesState';
import { arbNavState } from '../../testing/arbNav';
import { arbRulesState } from '../../testing/arbRulesState';
import { arbWorkbookState } from '../../testing/arbWorkbookState';
import { screenFor } from './navState';
import type { NavState } from './navState';

const SCREENS: readonly string[] = [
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

function formulas(work: WorkbookState): number {
  let total = 0;
  for (const sheet of work.current?.summary.sheets ?? []) total += sheet.formulaCellCount;
  return total;
}

function brokenIds(rules: RulesState): number[] {
  return rules.rules.filter((e) => e.result?.status === 'broken').map((e) => e.rule.id);
}

interface Row {
  when: (w: WorkbookState, r: RulesState, n: NavState) => boolean;
  screen: string;
}

// The design table, one entry per row, first match wins.
const ROWS: readonly Row[] = [
  { when: (w) => w.engineFailure !== null, screen: 'file_problem' },
  { when: (w, _r, n) => w.phase === 'loading' && n.pendingOpen !== 'recheck', screen: 'loading' },
  { when: (_w, r, n) => r.check !== null && n.view.step === 3, screen: 'checking' },
  {
    when: (w, _r, n) => (n.view.step === 1 || w.current === null) && (w.rejection !== null || (w.current !== null && formulas(w) === 0)),
    screen: 'file_problem',
  },
  { when: (w, _r, n) => n.view.step === 1 || w.current === null, screen: 'landing' },
  { when: (_w, _r, n) => n.view.step === 2 && n.view.fix !== null, screen: 'fix' },
  { when: (_w, _r, n) => n.view.step === 2, screen: 'say' },
  {
    when: (_w, r, n) => n.view.step === 3 && typeof n.view.view === 'object' && brokenIds(r).includes(n.view.view.detail),
    screen: 'detail',
  },
  { when: (_w, _r, n) => n.view.step === 3 && (n.view.view === 'findings' || typeof n.view.view === 'object'), screen: 'findings' },
  {
    when: (_w, r) => r.rules.length > 0 && r.rules.every((e) => e.result?.status === 'holds'),
    screen: 'all_clear',
  },
  { when: () => true, screen: 'overview' },
];

function expected(w: WorkbookState, r: RulesState, n: NavState): string {
  const row = ROWS.find((candidate) => candidate.when(w, r, n));
  if (row === undefined) throw new Error('the last row always matches');
  return row.screen;
}

describe('Feature: guided-check-ui, Property 8: Every state shows exactly one Screen', () => {
  it('returns one Screen name, the same one twice, and the one the design table gives', () => {
    fc.assert(
      fc.property(arbWorkbookState, arbRulesState, arbNavState, (work, rules, nav) => {
        const first = screenFor(work, rules, nav);
        expect(SCREENS).toContain(first);
        expect(screenFor(work, rules, nav)).toBe(first);
        expect(first).toBe(expected(work, rules, nav));
      }),
      { numRuns: 500 },
    );
  });

  it('shows the File_Problem for an engine failure whatever the other two states are', () => {
    fc.assert(
      fc.property(arbWorkbookState, arbRulesState, arbNavState, (work, rules, nav) => {
        fc.pre(work.engineFailure !== null);
        expect(screenFor(work, rules, nav)).toBe('file_problem');
      }),
      { numRuns: 200 },
    );
  });
});
