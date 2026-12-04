// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { forwardRef, useImperativeHandle, useReducer } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkbookState } from '../../client/workbookState';
import type { RuleSpec } from '../../rules/types';
import { arbNavEvent } from '../../testing/arbNav';
import { EMPTY_WORK, workWith } from '../../testing/arbWorkbookState';
import { installFakeStorage } from '../../testing/fakeStorage';
import type { NavEvent } from './navState';
import { INITIAL_NAV, navReducer, screenFor } from './navState';
import { useRules } from '../useRules';

// Feature: guided-check-ui, Property 11: Rules last for the visit only
// Validates: Requirements 1.10, 6.12
//
// Limit: jsdom. A host component holds `useRules` and `navReducer`, as `App` does, over a fixed
// loaded workbook. The generated visit is a list of rule adds, changes, removes, Check starts and
// navigation events. The fakes see writes through the page's globals only. The location hash is
// seen through `hashchange` events and a compare of the hash after. A fresh mount of the host is
// checked to start on the Landing with no workbook and no Rule. No real browser storage is used.

afterEach(cleanup);

const MODEL = {
  fileName: 'visit.xlsx',
  date1904: false,
  sheets: [
    {
      name: 'Sheet1',
      visibility: 'visible' as const,
      cells: [
        { address: 'A1', kind: 'constant' as const, value: { type: 'number' as const, value: 1 } },
        { address: 'B1', kind: 'formula' as const, formula: 'A1*2' },
      ],
    },
  ],
  names: [],
  externalLinks: [],
};

const LOADED: WorkbookState = workWith({
  phase: 'ready',
  current: {
    summary: { fileName: 'visit.xlsx', sheets: [{ name: 'Sheet1', visibility: 'visible', formulaCellCount: 1 }] },
    findings: [],
    model: MODEL,
  },
});

const SPECS: RuleSpec[] = [
  {
    kind: 'direction',
    input: { cell: { sheet: 'Sheet1', address: 'A1' }, probe: { min: 0, max: 3, resolution: 1 } },
    watched: { sheet: 'Sheet1', address: 'B1' },
  },
  { kind: 'direction', input: { cell: { sheet: 'Nope', address: 'A1' } }, watched: { sheet: 'Sheet1', address: 'B1' } },
];

type VisitEvent =
  | { kind: 'add'; spec: number }
  | { kind: 'change'; id: number; spec: number }
  | { kind: 'remove'; id: number }
  | { kind: 'start' }
  | { kind: 'nav'; event: NavEvent };

// The generator of a visit: `useRules` calls and `navReducer` events, in any order.
const arbVisit: fc.Arbitrary<VisitEvent[]> = fc.array(
  fc.oneof(
    fc.integer({ min: 0, max: SPECS.length - 1 }).map((spec): VisitEvent => ({ kind: 'add', spec })),
    fc.record({ id: fc.integer({ min: 1, max: 5 }), spec: fc.integer({ min: 0, max: SPECS.length - 1 }) }).map(
      ({ id, spec }): VisitEvent => ({ kind: 'change', id, spec }),
    ),
    fc.integer({ min: 1, max: 5 }).map((id): VisitEvent => ({ kind: 'remove', id })),
    fc.constant<VisitEvent>({ kind: 'start' }),
    arbNavEvent.map((event): VisitEvent => ({ kind: 'nav', event })),
  ),
  { maxLength: 12 },
);

interface Driver {
  apply(event: VisitEvent): void;
  screen(): string;
  ruleCount(): number;
  hasWorkbook(): boolean;
}

const Host = forwardRef<Driver, { work: WorkbookState }>(function Host({ work }, ref) {
  const rules = useRules({
    state: work,
    runScenario: () => Promise.resolve({ results: [], runDurationMs: 0 }),
    readState: () => work,
    watchState: () => () => undefined,
  });
  const [nav, dispatch] = useReducer(navReducer, INITIAL_NAV);
  useImperativeHandle(ref, () => ({
    apply(event: VisitEvent): void {
      const spec = (i: number): RuleSpec => SPECS[i] ?? (SPECS[0] as RuleSpec);
      switch (event.kind) {
        case 'add':
          rules.add(spec(event.spec));
          return;
        case 'change':
          rules.change(event.id, spec(event.spec));
          return;
        case 'remove':
          rules.remove(event.id);
          return;
        case 'start':
          rules.start();
          return;
        case 'nav':
          dispatch(event.event);
          return;
      }
    },
    screen: () => screenFor(work, rules.rules, nav),
    ruleCount: () => rules.rules.rules.length,
    hasWorkbook: () => work.current !== null,
  }));
  return null;
});

async function visit(events: VisitEvent[]): Promise<void> {
  const driver: { current: Driver | null } = { current: null };
  const view = render(
    <Host
      ref={(d) => {
        driver.current = d;
      }}
      work={LOADED}
    />,
  );
  for (const event of events) {
    await act(async () => {
      driver.current?.apply(event);
      await Promise.resolve();
    });
  }
  // Let a running Check settle before the host goes.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  view.unmount();
}

describe('Property 11: Rules last for the visit only', () => {
  it('writes nothing to storage, a cookie, history or the hash, and a fresh mount starts empty', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await fc.assert(
        fc.asyncProperty(arbVisit, async (events) => {
          const fake = installFakeStorage();
          try {
            await visit(events);
            expect(fake.writes).toEqual([]);
            expect(window.location.hash).toBe(fake.hashAtStart);
            const fresh: { current: Driver | null } = { current: null };
            render(
              <Host
                ref={(d) => {
                  fresh.current = d;
                }}
                work={EMPTY_WORK}
              />,
            );
            expect(fresh.current?.screen()).toBe('landing');
            expect(fresh.current?.ruleCount()).toBe(0);
            expect(fresh.current?.hasWorkbook()).toBe(false);
            cleanup();
          } finally {
            fake.restore();
          }
        }),
        { numRuns: 100 },
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('is not vacuous: the fakes record each kind of write', () => {
    const fake = installFakeStorage();
    try {
      window.localStorage.setItem('k', 'v');
      window.sessionStorage.setItem('k', 'v');
      document.cookie = 'k=v';
      window.history.pushState(null, '', '/x');
      window.history.replaceState(null, '', '/y');
      expect(() => window.indexedDB.open('db')).toThrow();
      expect(fake.writes).toEqual([
        'storage.setItem',
        'storage.setItem',
        'document.cookie',
        'history.pushState',
        'history.replaceState',
        'indexedDB.open',
      ]);
    } finally {
      fake.restore();
    }
  });
});
