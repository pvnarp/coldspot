import fc from 'fast-check';
import type { FixDraft, NavEvent, NavState, View } from '../app/guided/navState';

// Generators of `NavState` and `NavEvent` for the guided page tests (spec 3, tasks 4.2, 4.3 and
// 4.5). Rule ids are small so that a detail view often names a rule the rules state holds.

export const arbFixDraft: fc.Arbitrary<FixDraft> = fc.record({
  templateId: fc.constantFrom('offsetting_pair', 'direction', 'bounds'),
  slots: fc.dictionary(fc.constantFrom('a', 'b', 'c'), fc.string({ maxLength: 6 })),
  editing: fc.option(fc.integer({ min: 1, max: 6 }), { nil: null }),
});

export const arbView: fc.Arbitrary<View> = fc.oneof(
  fc.constant<View>({ step: 1 }),
  fc.option(arbFixDraft, { nil: null }).map((fix): View => ({ step: 2, fix })),
  fc.constantFrom<'overview' | 'findings'>('overview', 'findings').map((view): View => ({ step: 3, view })),
  fc.integer({ min: 1, max: 6 }).map((id): View => ({ step: 3, view: { detail: id } })),
);

export const arbPendingOpen: fc.Arbitrary<NavState['pendingOpen']> = fc.constantFrom<NavState['pendingOpen']>(
  null,
  'file',
  'sample',
  'guided',
  'recheck',
);

export const arbNavState: fc.Arbitrary<NavState> = fc.record({
  view: arbView,
  seenCheckEnd: fc.option(fc.integer({ min: 1, max: 4 }), { nil: null }),
  pendingOpen: arbPendingOpen,
});

// Check ids come from a small range so that the same id repeats often. `workbookReplaced` is not a
// `NavEvent`: it stands for a Check dropped because its workbook changed, which raises no event.
export const arbNavEvent: fc.Arbitrary<NavEvent> = fc.oneof(
  fc.constantFrom<1 | 2 | 3>(1, 2, 3).map((step): NavEvent => ({ type: 'stepChosen', step })),
  fc.constantFrom<'overview' | 'findings'>('overview', 'findings').map((view): NavEvent => ({ type: 'viewChosen', view })),
  fc.integer({ min: 1, max: 6 }).map((id): NavEvent => ({ type: 'detailOpened', id })),
  arbFixDraft.map((draft): NavEvent => ({ type: 'fixNeeded', draft, issues: [] })),
  fc.constant<NavEvent>({ type: 'fixCleared' }),
  fc.constantFrom<'file' | 'sample' | 'guided' | 'recheck'>('file', 'sample', 'guided', 'recheck').map(
    (kind): NavEvent => ({ type: 'openStarted', kind }),
  ),
  fc.constantFrom<'loaded' | 'rejected' | 'no_formulas'>('loaded', 'rejected', 'no_formulas').map(
    (result): NavEvent => ({ type: 'openEnded', result }),
  ),
  fc.integer({ min: 1, max: 4 }).map((id): NavEvent => ({ type: 'checkEnded', id })),
);
