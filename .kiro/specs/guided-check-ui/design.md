# Design Document

## Overview

This feature replaces the single-column page of spec 1 and spec 2 with three guided Steps: open a sheet, say what should hold, see what breaks. It adds the Screens of the requirements (Landing, Loading, File_Problem, Say_Screen, Fix_Screen, Checking_Screen, Overview, Results_View, Finding_Detail, All_Clear_State), a page-side navigation state that picks exactly one Screen, and a few pure view builders the Screens need (Testable_Count, map classes, Why_Line, Off_By, Money_Number, Copy_Text, Fix_Hints).

What it reuses unchanged: `WorkbookService` and `workbookReducer` (`src/client/WorkbookService.ts`, `src/client/workbookState.ts`), the engine and workers, `runCheck` (`src/rules/check/runCheck.ts`), `validateBinding` (`src/rules/binding/validate.ts`), `buildRuleView` (`src/rules/view/ruleView.ts`), the rule sentences, the Plain_Number display (`src/rules/number/plain.ts`), `BUNDLED_RULES` (`src/rules/bundled/bundledRules.ts`), the sample manifest (`src/samples/manifest.ts`), the `FindingsPanel` (`src/app/FindingsPanel.tsx`) and the production policy in `src/security/csp.ts`.

What it changes in spec 2 code, and only these (requirements Introduction):

1. The optional field `money?: boolean` on the `offsettingPair` variant and the `totals` variant of `RuleSpec` in `src/rules/types.ts`, and on no other variant, as spec 2's `RuleSpec` block already declares it (Requirement 11, Linear IAC-627, spec 2 tasks 1.2, 19.1 and 20.4).
2. A guided start: the Run_Sample_Button starts one Check once the Hero_Sample has loaded (Requirement 5, criterion 2).
3. A carry-over on the Recheck_Row: the Rules of this visit move to the new workbook (Requirement 12, criterion 8). This needs one new event in `rulesReducer` (`src/rules/state/rulesState.ts`), described under "Data flow".

### Claim labels

- **[R]** from the requirements of this spec.
- **[S1]**, **[S2]** from spec 1 or spec 2, read in the code on main where a path is named.
- **[D]** a design choice of this document, not run.

### No new dependencies

This design adds no new dependency (Requirement 20, criterion 7). It adds nothing to `dependencies` or `devDependencies` in `package.json`, and it changes no version in `package-lock.json`. Everything it builds uses what the repository already has: React, Vite, Vitest, fast-check, Testing Library and Playwright for tests, and plain CSS. Fonts are files copied into `public/fonts/` by the owner, icons are inline SVG written in JSX, and no accessibility checker, CSS, state, icon or font package is used. If a later part finds that a dependency is needed, that is a question for the owner and not a decision of this design.

### Verification posture

Nothing was run for this design. No command, test or browser was used, and no figure below is a measurement. The paths, exports and field names were read from the files on the working tree when this part was written. The figures that name sample results come from the requirements and are not reproduced.

## Architecture

```mermaid
flowchart LR
  subgraph Page["Page (main thread)"]
    WS["WorkbookService and workbookState (spec 1, unchanged)"]
    UW["useWorkbookService (src/app, unchanged)"]
    UR["useRules (src/app, one new call: carry)"]
    RS["rulesReducer (src/rules/state, one new event)"]
    subgraph Guided["NEW"]
      NAV["navState reducer and screenFor (src/app/guided)"]
      GR["useGuidedRun (src/app/guided)"]
      VB["view builders (src/rules/view, src/rules/number)"]
      SCR["Screens (src/app/screens)"]
    end
    FP["FindingsPanel (spec 1, unchanged, inside Sheet notes)"]
  end
  EW["Engine_Worker (unchanged)"]
  WS --> UW --> UR --> RS
  UW -- "WorkbookState" --> NAV
  RS -- "RulesState" --> NAV
  NAV -- "Screen" --> SCR
  GR -- "openSample, then start" --> UW
  GR --> UR
  RS --> VB --> SCR
  SCR --> FP
  UW -- "runScenario" --> EW
```

The Screen is a pure function of three inputs: the `WorkbookState`, the `RulesState` and a small navigation state (`NavState`). React holds the navigation state with `useReducer`. No Screen is tied to the address of the page or to a history entry [D]; see "Back button" below.

### Module placement

New and changed files, by folder. Every path in the "Exists" column was read on the working tree.

| Folder | File | New or exists | Job |
| --- | --- | --- | --- |
| `src/app` | `App.tsx` | Exists, rewritten | Mounts the Top_Band, the current Screen and the Footer_Credit. Keeps the `createService` prop that the tests use. |
| `src/app` | `useWorkbookService.ts` | Exists, unchanged | One `WorkbookService` per mount, `openFiles`, `openSample`, `runScenario`, `readState`, `watchState`. |
| `src/app` | `useRules.ts` | Exists, one addition | Adds `carryTo` for the Recheck_Row (see "Recheck"). `start` stays the only way a Check begins. |
| `src/app` | `DropZone.tsx` | Exists, rewritten | Drag-over state, "Choose a file" button, loading text, disabled state (Requirement 3). Reused by the Recheck_Row. Still passes `File[]` unchanged to `onOpen`. |
| `src/app` | `SampleList.tsx` | Exists, reused | Lists the other samples inside the "Other sample sheets" disclosure, with the Hero_Sample left out. |
| `src/app` | `FindingsPanel.tsx` | Exists, unchanged | Shown inside the "Sheet notes" disclosure of the Results_View. |
| `src/app` | `MessageBanner.tsx` | Exists, replaced in use | Its text functions stay the source of the File_Problem text. The new `FileProblem` screen part reads `describeImportRejection` and `describeEngineFailure` from `src/model/rejections.ts` directly. |
| `src/app` | `RulesPanel.tsx`, `RuleEditor.tsx`, `RuleResultView.tsx`, `WorkbookSummary.tsx` | Exist, retired from `App` | Their jobs move to the Screens. Their tests are handled as Requirement 20, criterion 5 states. Whether the files are deleted or kept is decided in the components part. |
| `src/app/guided` | `navState.ts` | New | `NavState`, `navReducer` and `screenFor`. No React import, so the Screen choice is testable as a pure function (Requirement 1, criterion 12). |
| `src/app/guided` | `stepTrack.ts` | New | `stepsFor(...)`: availability, current and "done" of each Step, pure. |
| `src/app/guided` | `useGuidedRun.ts` | New | The Guided_Run: open the Hero_Sample, wait for its rules, start one Check. |
| `src/app/guided` | `reducedMotion.ts` | New | Reads `matchMedia('(prefers-reduced-motion: reduce)')` once and on change. Used only to choose a still progress text, never to set a style. |
| `src/app/guided` | `siteConfig.ts` | New | The Site_Config (video and writeup addresses), with an `https://` check. |
| `src/app/screens` | `TopBand.tsx`, `StepTrack.tsx`, `FooterCredit.tsx` | New | The page frame (Requirement 1). |
| `src/app/screens` | `Landing.tsx`, `FileProblem.tsx` | New | Step 1 (Requirements 2 to 5). |
| `src/app/screens` | `SayScreen.tsx`, `RuleTemplate.tsx`, `FixScreen.tsx` | New | Step 2 (Requirements 6, 7). |
| `src/app/screens` | `CheckingScreen.tsx`, `Overview.tsx`, `WorkbookMap.tsx`, `ResultsView.tsx`, `FindingDetail.tsx`, `AllClear.tsx`, `Toast.tsx` | New | Step 3 (Requirements 8, 10, 12 to 14). |
| `src/app/clipboard` | `copyText.ts` | New | The one module that calls `navigator.clipboard.writeText` (Requirement 17, criterion 7). |
| `src/app/styles` | `tokens.css`, `fonts.css`, `layout.css`, `screens.css` | New | Design_Tokens, `@font-face`, phone media queries, Screen classes (Requirements 15, 16). Imported from `src/main.tsx`, so Vite emits them as files under `style-src 'self'`. |
| `src/rules` | `types.ts` | Exists, one field | `money?: boolean` on the `offsettingPair` and `totals` variants of `RuleSpec` only (Requirement 11, criterion 1). |
| `src/rules/state` | `rulesState.ts` | Exists, one event | `rulesCarried` for the Recheck_Row (see "Recheck"). |
| `src/rules/bundled` | `bundledRules.ts` | Exists, one value | `money: true` on `OFFSET_RULE` for the AI-built sheet (Requirement 11, criterion 1). |
| `src/rules/number` | `money.ts`, `precise.ts` | New | Money_Number and Precise_Text, pure. `plain.ts` and `format.ts` are not changed. |
| `src/rules/view` | `testableCount.ts`, `mapTiles.ts`, `whyLine.ts`, `offBy.ts`, `copyText.ts`, `fixHints.ts`, `resultGroups.ts` | New | Pure builders over `WorkbookModel`, `Finding[]`, `RuleEntry[]` and `ResolvedBinding`. No DOM or React. `copyText.ts` here formats and parses the text; it does not touch the clipboard. |
| `src/samples` | `manifest.ts` | Exists, one constant | `HERO_SAMPLE_ID: SampleId = 'commission-ai-built'`. The list of samples does not change. |
| `src/engine`, `src/import`, `src/worker`, `src/client` | all | Exist, unchanged | Requirement 9, criterion 8 and Requirement 10, criterion 14: the Testable_Count and the map are derived on the page, and no protocol message is added. |
| `src/security` | new scan test | New | Scans `src/app/screens`, `src/app/guided`, `src/app/clipboard` and the new `src/rules/view` files as `rulesScan.test.ts` scans spec 2 code (Requirement 17, criterion 4). `csp.ts` is not changed. |
| `public/fonts`, `public/` | font files, icons, share image | Owner copies | Requirements 16 and 18. No task creates them. |
| `e2e-guided/` | Browser_Guided_Tests | New folder | Outside `e2e/`, like `e2e-rules/`, with its own Playwright config, so the gate's `npm run test:e2e` (`testDir: 'e2e'`) does not run it (Requirement 20, criterion 3). |

Placement rules [D]:

- `src/rules/**` keeps its rule of no DOM or React import. The new pure builders live there because they read rule data. The Screens import them.
- `src/app/guided` holds the non-visual logic of the page (navigation, Step_Track, the Guided_Run). `navState.ts` and `stepTrack.ts` import types only from `src/client` and `src/rules/state`, so they run in Vitest with no DOM.
- Nothing under `src/engine` changes. The Testable_Count reads `LoadedWorkbook.model` and `LoadedWorkbook.findings`, which the page already holds (spec 2 CR-1).

## Step track and state model

### Three inputs, one Screen

The page holds three pieces of state. Only the third is new.

| State | Owner | Path | Fields this design reads |
| --- | --- | --- | --- |
| `WorkbookState` | `WorkbookService`, through `useWorkbookService` | `src/client/workbookState.ts` | `phase` (`empty`, `loading`, `ready`), `current` (`model`, `findings`, `summary`, `sampleId`), `rejection`, `engineFailure`, `partialLoad` |
| `RulesState` | `useRules`, through `rulesReducer` | `src/rules/state/rulesState.ts` | `workbookKey`, `rules` (each `{ rule, result }`), `check` (`id`, `ruleIds`, `finished`, `running`) |
| `NavState` | `App`, through `navReducer` | `src/app/guided/navState.ts` (new) | see below |

`NavState` [D] holds only what the user chose and what the page must remember between renders. It holds no Workbook_Data other than rule ids.

```ts
export type View =
  | { step: 1 }
  | { step: 2; fix: FixDraft | null }        // FixDraft: the failed template, kept as typed (part 2)
  | { step: 3; view: 'overview' | 'findings' | { detail: RuleId } };

export interface NavState {
  view: View;
  /** The id of the last Check whose end this state has seen. Moves the page to the Overview once per Check. */
  seenCheckEnd: number | null;
  /** Which open the page started: a file, a sample from the list, the Guided_Run, or a recheck. */
  pendingOpen: 'file' | 'sample' | 'guided' | 'recheck' | null;
}

export function screenFor(work: WorkbookState, rules: RulesState, nav: NavState): Screen;
```

`Screen` is the union of the ten Screen names of the glossary. `screenFor` is total and has no side effect, so Requirement 1, criterion 12 is a property of this one function. Its order of tests, first match wins:

| Order | Condition | Screen |
| --- | --- | --- |
| 1 | `work.engineFailure !== null` | Landing with the File_Problem (Requirement 1, criterion 11) |
| 2 | `work.phase === 'loading'` and `nav.pendingOpen` is not `recheck` | Loading |
| 3 | `rules.check !== null` and `nav.view.step === 3` | Checking_Screen |
| 4 | `nav.view.step === 1`, or no workbook | Landing, with the File_Problem when `work.rejection` is set or the workbook has no Formula_Cell |
| 5 | `nav.view.step === 2` and `nav.view.fix !== null` | Fix_Screen |
| 6 | `nav.view.step === 2` | Say_Screen |
| 7 | `nav.view.view` is `{ detail: id }` and rule `id` is Broken | Finding_Detail |
| 8 | `nav.view.view === 'findings'`, or `{ detail }` whose rule is no longer Broken | Results_View (Requirement 13, criterion 16) |
| 9 | every Rule is Holds and at least one Rule exists | All_Clear_State |
| 10 | otherwise | Overview |

A recheck that is loading stays on the Results_View with the Recheck_Row disabled (Requirement 12, criterion 13), which is why row 2 leaves out `recheck`.

The "no Formula_Cell" test reads `summary.sheets[].formulaCellCount`, which spec 1's `summarize` (`src/model/summary.ts`) already counts with an array formula once. The sum over sheets being 0 is the No_Formulas File_Problem (Requirement 4, criterion 4).

### The Step_Track

`stepsFor(work, rules, nav)` in `src/app/guided/stepTrack.ts` [D] returns three entries `{ step, available, current, done }`. It is pure.

| Step | Available when | Done when |
| --- | --- | --- |
| 1 Open a sheet | always | a workbook with at least one Formula_Cell is loaded |
| 2 Say what should hold | a workbook with at least one Formula_Cell is loaded (Requirement 1, criterion 5) | at least one Rule exists and a Check has run or is running |
| 3 See what breaks | a Check is running, or at least one Rule has a result (Requirement 1, criterion 5) | never; it is the last Step |

`current` is the Step of the Screen that `screenFor` returns, so the Step_Track and the Screen never disagree. An unavailable Step renders as text with no button, so it offers no way to open it (Requirement 1, criterion 4). Choosing an available Step dispatches `{ type: 'stepChosen', step }`, which sets `nav.view` to `{ step: 1 }`, `{ step: 2, fix: null }` or `{ step: 3, view: 'overview' }` and touches nothing else (Requirement 1, criterion 6). Row 3 of `screenFor` then shows the Checking_Screen for Step 3 while a Check runs.

Choosing Step 1 or 2 while a Check runs does not stop it (Requirement 8, criterion 7). The Check runs in `useRules` and does not read `NavState`.

### Overview first after every run

The rule (Requirement 5, criterion 8; Requirement 8, criterion 6; Requirement 10, criterion 17): when a Check ends, the page shows the Overview, whatever Screen the user was on.

`RulesState` has no field that says a Check ended. It sets `check` back to `null` on `checkEnded` and keeps the results. The design [D] detects the end in `App` with an effect that compares the running check id from one render to the next:

1. While `rules.check !== null`, the effect remembers `rules.check.id` in a ref.
2. When `rules.check` becomes `null` and the ref holds an id that differs from `nav.seenCheckEnd`, the effect dispatches `{ type: 'checkEnded', id }`.
3. `navReducer` sets `view` to `{ step: 3, view: 'overview' }` and `seenCheckEnd` to `id`. A second dispatch for the same id changes nothing.

A Check that `rulesReducer` drops because its workbook was replaced (`workbookChanged` sets `check: null`) is not an ended Check: the effect also compares `rules.workbookKey` with the key it saw when the Check started, and dispatches nothing when they differ. The Recheck path starts its own Check and reaches the Overview through the same effect.

The alternative was a `lastEndedCheckId` field in `RulesState`. It is cleaner, but it changes spec 2's reducer beyond the three named exceptions, so it is not chosen. If part 2 finds the effect fragile under StrictMode's double effects, this is the question to bring to the owner.

### Rules last for the current visit only

No new storage. `NavState`, `RulesState` and `WorkbookState` live in React state and refs only. Nothing is written to `localStorage`, `sessionStorage`, IndexedDB, a cookie, the URL or `history.state` (Requirement 6, criterion 12; spec 2 criterion 3.3). A reload starts on the Landing with no workbook and no Rule (Requirement 1, criterion 10). The new scan test of `src/security` forbids those APIs in the new folders.

### Back button

Screens are not tied to history entries [D]. The page pushes no history entry and reads no hash, so the browser's back button leaves the site as it does today. This keeps rule data out of the address (Requirement 17, criterion 6) and needs no `popstate` handling. Moving back inside the app is through the Step_Track, the View_Switch and "Back to findings".

### Reduced motion

`src/app/guided/reducedMotion.ts` [D] exposes `useReducedMotion(): boolean` from `window.matchMedia('(prefers-reduced-motion: reduce)')`, with a change listener. All motion itself lives in the stylesheets:

- Every transition and animation is declared inside `@media (prefers-reduced-motion: no-preference)` in `src/app/styles/screens.css`, at 200 ms or less (Requirement 16, criterion 10). With Reduced_Motion set, no rule applies and nothing moves (Requirement 16, criterion 9; Requirement 3, criterion 8; Requirement 13, criterion 12).
- The `progress` element gets its fill from its `value` and `max` attributes, never from a `style` attribute (Requirement 16, criterion 11).
- The hook is used only where markup must differ: the Checking_Screen renders no spinner element at all when it returns true (Requirement 8, criterion 8). Code never sets a style.

### The sample run jumps to the Overview

The Guided_Run passes through Loading and the Checking_Screen and ends on the Overview (Requirement 5, criteria 3 and 4). With Reduced_Motion set, the Checking_Screen is a still frame and the Overview replaces it in the same render that sees the Check end, with no transition (Requirement 16, criterion 9; accepted Open Question 14). The mechanism is the same "Overview first" effect: `useGuidedRun` sets `nav.view` to `{ step: 3, view: 'overview' }` when it starts the Check, so row 3 of `screenFor` shows the Checking_Screen during the run and row 10 or row 9 shows the Overview after it.

## Data flow

### Run (the Guided_Run)

```mermaid
sequenceDiagram
  participant U as User
  participant L as Landing
  participant G as useGuidedRun
  participant W as useWorkbookService
  participant R as useRules
  participant N as navReducer
  U->>L: press Run the sample
  L->>G: run()
  G->>N: openStarted (pendingOpen guided)
  G->>W: openSample(HERO_SAMPLE_ID)
  W-->>R: state.current changes (model, sampleId)
  R->>R: workbookChanged adds the Bundled_Rules
  G->>G: wait until rules.workbookKey is the new model and rules.length > 0
  G->>N: stepChosen 3
  G->>R: start()
  R-->>N: check id 1 runs (Checking_Screen)
  R-->>N: check becomes null, checkEnded 1
  N->>N: view overview
```

Steps [D]:

1. `run()` refuses while `phase === 'loading'` or `rules.check !== null`. The Run_Sample_Button is disabled in those states too (Requirement 5, criterion 3).
2. It calls `openSample(HERO_SAMPLE_ID)`. The fetch path is spec 1's (`src/net/fetchSample.ts`), so the only request is the sample file (Requirement 5, criterion 9).
3. It records a pending start: `{ awaitingModel: true, priorModel }` in a ref. An effect in `useGuidedRun` watches `state.current?.model`, `state.current?.sampleId`, `rules.rules.workbookKey` and `rules.rules.rules.length`. It calls `rules.start()` once, when the model differs from `priorModel`, `sampleId` is `HERO_SAMPLE_ID`, the rules store holds that model as its key, and at least one Rule exists. This is the "the store must hold this workbook's rules" condition that `start` already checks in `src/app/useRules.ts`, so the guard is the same one.
4. If the open ends with a rejection, a partial load or an engine failure, the pending start is cleared and no Check starts (Requirement 5, criterion 5). The Screen is the Landing with the File_Problem by rows 1 and 4 of `screenFor`.
5. If the user opens something else before the start, `priorModel` no longer leads to the Hero_Sample's `sampleId`, and the pending start is cleared.

The Check that starts is the same `runCheck` call that "Check rules" makes, on the same rules, so its results equal a Check started by hand (Requirement 5, criterion 10). `useGuidedRun` calls `rules.start`; it never calls `runCheck` itself.

This is the one place a Check starts without the "Check rules" button (Requirement 5, criterion 2). `useRules` keeps its rule that a load, an add or a change starts nothing.

### Opening a file or another sample

- A file from the Drop_Zone calls `openFiles(files)` unchanged (Requirement 3, criterion 4). `pendingOpen` is `file`. When `phase` leaves `loading` with a new model that has a Formula_Cell, the nav effect sets `view` to `{ step: 2, fix: null }` (Requirement 5, criterion 7).
- A sample from the "Other sample sheets" list calls `openSample(id)`. `pendingOpen` is `sample`. On load the view is the Say_Screen with the Bundled_Rules listed and no Check (Requirement 5, criterion 6).
- A rejection keeps the loaded workbook, its Rules and its results, since `workbookReducer` keeps `current` on `importRejected` and `rulesReducer` ignores an unchanged key (Requirement 4, criterion 7). The view goes to `{ step: 1 }` so the File_Problem shows on the Landing (Requirement 4, criterion 6).
- `openStarted` in `workbookReducer` clears `rejection` and `engineFailure`, so the File_Problem of an earlier attempt goes away when the next open starts (Requirement 4, criterion 8).

### Recheck

Spec 2 criterion 3.4 discards the Rules of a replaced workbook: `workbookChanged` with a new key sets `rules` to the bundled rules of the new `sampleId`, or to none. The Recheck_Row is the named exception (Requirement 12, criterion 8).

New event in `src/rules/state/rulesState.ts` [D]:

```ts
| { type: 'rulesCarried'; key: object; specs: readonly RuleSpec[] }
```

`rulesCarried` applies only when `state.workbookKey === key` (the new model is already in the store) and `state.check === null`. It replaces `rules` with one fresh entry per spec, in the given order, with new ids from `nextRuleId`, revision 0 and no result. Fresh ids mean no late report of an old Check can land on a carried Rule, because `ruleChecked` matches by id, revision and check id.

Flow:

```mermaid
sequenceDiagram
  participant U as User
  participant RV as Results_View (Recheck_Row)
  participant A as App
  participant W as useWorkbookService
  participant R as useRules
  U->>RV: drop or choose a file
  RV->>A: recheck(files)
  A->>A: carried = specs of rules.rules, in order
  A->>W: openFiles(files), pendingOpen recheck
  W-->>R: workbookChanged (rules cleared by spec 2's rule)
  A->>R: carryTo(newModel, carried)
  R->>R: rulesCarried
  A->>R: start()
  R-->>A: Check runs, then checkEnded
  A->>A: view overview
```

1. On the drop, `App` copies the specs of the current Rules (Bundled_Rules and added Rules alike) into a ref, then calls `openFiles`. The copy holds specs only, no results.
2. If the open is rejected, the workbook, Rules and results are unchanged, the ref is cleared, and the File_Problem shows beside the Recheck_Row (Requirement 12, criterion 11). The view stays on the Results_View.
3. If the new workbook has no Formula_Cell, the ref is cleared and no carry happens, so the Rules go with the old workbook (Requirement 12, criterion 12). The view moves to the Landing with the No_Formulas File_Problem.
4. Otherwise, once `rules.workbookKey` equals the new model, `App` calls `rules.carryTo(model, specs)` and then `rules.start()`. A carried Rule whose cells no longer validate gets Not_Run from `runCheck`'s own validation step and lands in "Needs a fix" (Requirement 12, criterion 10). The carry adds no validation of its own.
5. The Check end moves the view to the Overview by the "Overview first" effect.

`carryTo` in `src/app/useRules.ts` is a thin dispatch of `rulesCarried`. It does not start a Check; `App` calls `start` after it, so `start` stays the only entry to `runCheck`.

### Rule edit

Adding, changing and removing Rules uses the existing `add`, `change` and `remove` of `useRules`, which dispatch `ruleAdded`, `ruleChanged` and `ruleRemoved`. Nothing about them changes.

- **Add from a Rule_Template.** The Say_Screen builds a `RuleSpec` from the slots (with `money` copied from the template into the spec only when the template builds an `offsettingPair` spec; the other variants, including the generic `totals` spec, get no `money` key, Requirement 11, criterion 1) and calls `validateBinding(spec, buildCellIndex(model))` before it adds. Pass: `add(spec)`, clear the template, Toast "Rule added" (Requirement 6, criterion 9). Fail: no add, and `navReducer` gets `{ type: 'fixNeeded', draft, issues }`, which sets `view` to `{ step: 2, fix }` (Requirement 6, criterion 10). The issues are spec 2's `BindingIssue[]`; the Fix_Screen adds no rule of its own (Requirement 7, criterion 12). This check before the add is new behaviour on the page: spec 2's `RuleEditor` adds without checking and shows Not_Run after a Check. Spec 2's validation is the same function in both places.
- **Edit on the Fix_Screen.** Each change of a slot runs `validateBinding` again and drops the hints that are gone (Requirement 7, criterion 10). A pass followed by "Add rule" adds and returns to the Say_Screen.
- **"Change" on a listed Rule and "Fix this rule".** Both open `{ step: 2, fix: null }` with the Rule's spec in the template form; "Add rule" on it calls `change(id, spec)` instead of `add`. Part 2 defines the form state.
- **During a Check.** Spec 2 Requirement 15 applies unchanged: `ruleChanged` and `ruleRemoved` drop that Rule from the running Check in `rulesReducer`.
- **On an open Finding_Detail.** When its Rule is changed or removed, or its workbook is replaced, the Rule has no Broken result, so row 8 of `screenFor` shows the Results_View (Requirement 13, criterion 16). No effect is needed for this.
- **Remove.** `remove(id)`; no confirmation in this design.
- **"Check rules" on the Say_Screen.** It calls `rules.start()` and dispatches `{ type: 'stepChosen', step: 3 }`, so row 3 of `screenFor` shows the Checking_Screen (Requirement 6, criterion 13) and the "Overview first" effect shows the Overview when it ends.

## Components and Interfaces

All paths are under `src/app`. Screens sit in `screens/` as part 1's placement table says. The small shared pieces below are new and sit in `parts/` [D]; this adds one folder to part 1's table, and the `src/security` scan test of Requirement 17, criterion 4 lists it with the others. Every component renders classes only, never a `style` prop (Requirement 16, criterion 11), and takes plain data in props. `App.tsx` is the only place that holds hooks (`useWorkbookService`, `useRules`, `useGuidedRun`, `navReducer`) and passes slices down, so every Screen renders in a jsdom test from literal props.

Shared types, in `guided/screenTypes.ts` [D]:

```ts
export type Screen = 'landing' | 'loading' | 'file_problem' | 'say' | 'fix' | 'checking'
  | 'overview' | 'findings' | 'detail' | 'all_clear';
export interface Problem { text: string; fix: string; }       // File_Problem text and Suggested_Fix
export type Verdict = 'broken' | 'holds' | "cant_test" | 'needs_fix' | 'not_checked';
```

### Page frame

| Component | File | Props | Calls | Req |
| --- | --- | --- | --- | --- |
| `TopBand` | `screens/TopBand.tsx` | `{ steps: StepInfo[]; onStep(step: 1 \| 2 \| 3): void; runSample?: { onRun(): void; disabled: boolean } }` | Renders `MarkIcon`, the text "Coldspot", `StepTrack`, and on the Landing the `HeatButton` "Run the sample". | 1.1, 2.5, 5.3 |
| `StepTrack` | `screens/StepTrack.tsx` | `{ steps: StepInfo[]; onStep(step): void }` where `StepInfo = { step; label; available; current; done }` | Reads the output of `stepsFor` (`guided/stepTrack.ts`). `aria-current="step"` on the current entry, the text "done", an unavailable Step as plain text with no button. At Phone_Width the stylesheet shows "Step {n} of 3: {name}" for the current Step, from text that is always in the DOM and hidden by a class. | 1.2 to 1.6, 15.2 |
| `MarkIcon` | `parts/MarkIcon.tsx` | `{ title?: string }` | Inline SVG with the same drawing as `public/favicon.svg`, no external reference. A test compares the path data with the favicon file. | 1.1, 16.12, 18.7 |
| `FooterCredit` | `screens/FooterCredit.tsx` | none | Fixed text of Requirement 1, criterion 7. No link, image or script. | 1.7 |
| `ScreenFrame` | `parts/ScreenFrame.tsx` | `{ screen: Screen; children }` | Sets `document.title` to "Coldspot: {Screen name}" from a fixed table in an effect, wraps the content in `<main>`. Moves focus to the Screen heading when the Screen changes (not on first load). | 16.13, 13.15 |

### Shared pieces (`parts/`)

| Component | Props | Notes | Req |
| --- | --- | --- | --- |
| `HeatButton` | `{ label: string; onClick(): void; disabled?: boolean }` | The one strongest-coloured button. It holds no logic. A test over every Screen state counts at most one `data-heat` button. | 16.3 |
| `TintedCard` | `{ tint: 'neutral' \| 'broken' \| 'holds' \| 'cant_test' \| 'needs_fix'; heading?: string; children }` | A `section` whose class is `tint-{tint}`, so the classes are `tint-neutral`, `tint-broken`, `tint-holds`, `tint-cant_test` and `tint-needs_fix`, with the underscores of the prop values. The five Tints are Design_Tokens, and the tokens keep hyphens (`--tint-cant-test`, `--tint-needs-fix`). | 16.2 |
| `Disclosure` | `{ label: string; defaultOpen?: false; children }` | A button with `aria-expanded` and `aria-controls`, and a panel. Used by "Other sample sheets", "More kinds of rule", "Sheet notes" and the Tried_Strip. Keyboard: Enter and Space (native button). | 2.6, 6.3, 12.9, 13.13 |
| `VerdictChip` | `{ verdict: Verdict; text: string }` | Text label plus one inline SVG shape per verdict (Broken: cross in a diamond, Holds: tick in a circle, Can't test: slash in a square, Needs a fix: bar in a triangle, Not checked yet: empty circle). The text comes from the caller, so "Holds, 2,000 scenarios tried" needs no change here. | 10.4, 16.4 |
| `GhostMarker` | `{ name: string; size?: 'tile' \| 'inline' }` | Inline SVG ghost with `role="img"` and `aria-label={name}` (for example "Broken cell"). Used on map tiles and beside a Cell_Label. A text label always sits next to it. Sizes come from the owner's approved mock and are Design_Tokens in `tokens.css`, never literals in a rule or a component [D]: `.ghost-tile` is the map marker, `--ghost-tile-width` 20px by `--ghost-tile-height` 18px with `--ghost-tile-radius` 4px, and the ghost icon inside it is `--ghost-tile-icon-size` 12px by 12px; `.ghost-inline` is the ghost icon inside a sheet cell, `--ghost-inline-size` 14px by 14px, with `--ghost-inline-gap` 6px between the icon and the value. The Crew run that builds task 13.11 must use these tokens. | 10.10, 13.1 |
| `ViewSwitch` | `{ current: 'overview' \| 'findings'; onChoose(v): void }` | Two buttons with `aria-current="true"` on the current one and the text of Requirement 10, criterion 3. | 10.3 |
| `Toast` | `{ message: string \| null; onDismiss(): void }` | `role="status"`. Holds fixed text only (the caller passes one of a closed set of constants, typed as a string-literal union `ToastText`). A 6 second timer in an effect; one message at a time. File: `screens/Toast.tsx` per part 1; kept there. | 6.9, 13.9, 13.10, 13.12 |
| `CompareRow` | `{ before: CompareSide; after: CompareSide }` with `CompareSide = { title: string; rows: { label: string; value: string }[]; watched: { label: string; value: string } }` | Two `dl` blocks. Side by side or stacked is a CSS media query only. The caller builds both sides with the figures already written. | 13.5, 13.6, 15.9 |
| `TriedStrip` | `{ view: TriedView }` | `Disclosure` "What was tried" with the lines of Requirement 13, criterion 13. The sentence of spec 2 criterion 13.10 is rendered by `FindingDetail` outside the strip, so it is visible while the strip is collapsed. | 13.13, 13.14 |
| `CopyBlock` | `{ text: string; fallback: boolean }` | A read-only `textarea` with its text selected on mount, shown only when `fallback` is true. | 13.10 |
| `RecheckRow` | `{ busy: boolean; problem: Problem \| null; onOpen(files: File[]): void }` | Wraps the rewritten `DropZone` with the text of Requirement 12, criterion 7 and the `FileProblem` beside it. | 12.7, 12.11, 12.13 |

### Step 1

| Component | File | Props | Calls | Req |
| --- | --- | --- | --- | --- |
| `Landing` | `screens/Landing.tsx` | `{ problem: Problem \| null; busy: 'file' \| 'sample' \| null; samples: SampleListEntry[]; config: SiteConfig; onOpenFiles(f: File[]): void; onOpenSample(id: SampleId): void }` | Composes headline, audience line, a "What a check finds" `TintedCard`, `DropZone`, a `Disclosure` with `SampleList`, the Judge_Links, the privacy line. Judge_Links come from `readSiteConfig()` in `guided/siteConfig.ts` and are left out unless the address starts with `https://`. The Hero_Sample is filtered out with `HERO_SAMPLE_ID`. | 2.1 to 2.11, 3, 5.6 |
| `DropZone` | `DropZone.tsx` (rewritten) | `{ onOpen(files: File[]): void; disabled: boolean; busyText: 'Reading your sheet' \| 'Opening the sample' \| null; variant?: 'landing' \| 'recheck' }` | Keeps its job of passing `File[]` unchanged to the service's open function. Drag-over state: a counter of `dragenter` minus `dragleave` so child elements do not flip it (criterion 3), ignores a drag whose `dataTransfer.types` lacks `Files`. Class changes only. `busyText` renders in a `role="status"` node. A page-level `drop` and `dragover` handler in `App` calls `preventDefault` for drops outside the zone. | 3.1 to 3.8, 12.7 |
| `SampleList` | `SampleList.tsx` (exists) | Unchanged props `{ onOpenSample; disabled }` plus `exclude?: SampleId` | Reads `SAMPLE_WORKBOOKS`. The one added prop leaves out the Hero_Sample. Its test stays and passes. | 2.6 |
| `FileProblem` | `screens/FileProblem.tsx` | `{ problem: Problem; onChoose(): void; embedded?: boolean }` | `role="alert"`, first sentence is the problem, one `HeatButton` "Choose another file" that clicks a hidden file input owned by the parent. `problemFor(rejection \| failure \| 'no_formulas')` in `guided/problems.ts` [D] maps each code to `{ text, fix }`: the text is `describeImportRejection` or `describeEngineFailure` unchanged, the Suggested_Fix is a fixed table with one entry per code. `embedded` drops the Heat_Button (the Recheck_Row has its own button). | 4.1 to 4.9 |
| `MacrosWarning` | `parts/MacrosWarning.tsx` | `{ text: string }` | Text of the macros Out_Of_Scope_Notice from the Findings, plus "Results cover the formulas only." Shown on the Say_Screen and the Overview. | 4.3 |

`useGuidedRun` (`guided/useGuidedRun.ts`) is the only caller of `openSample(HERO_SAMPLE_ID)` for the Run_Sample_Button, as Data flow describes.

### Step 2

| Component | File | Props | Calls | Req |
| --- | --- | --- | --- | --- |
| `SayScreen` | `screens/SayScreen.tsx` | `{ model: WorkbookModel; entries: RuleEntry[]; checking: boolean; macros: string \| null; editing: RuleEntry \| null; onAdd(spec: RuleSpec): AddOutcome; onChange(id: RuleId, spec: RuleSpec): AddOutcome; onRemove(id: RuleId): void; onCheck(): void; onFix(draft: FixDraft, issues: BindingIssue[]): void }` | Lists rules, three `RuleTemplate` cards, a "More kinds of rule" `Disclosure` with two more, and the `HeatButton` "Check rules" when `entries.length > 0 && !checking`. Holds one piece of view state, `shown: TemplateId` (default the first template, or `draft.templateId` when it returns from the Fix_Screen), and passes `shown` to a `TemplatePicker` and `data-shown` to each card. At Phone_Width only the card whose id equals `shown` is visible (see "Phone layouts"). The state changes no Rule, no slot text and no `NavState`. Each listed rule shows `ruleSentence(binding, fmt)` when its binding resolves (`validateBinding` with `buildCellIndex(model)`), else the rule's own text, and a `VerdictChip` built from `buildRuleView`. Runs `validateBinding` before `onAdd`; on failure calls `onFix`. | 6.1 to 6.14 |
| `RuleTemplate` | `screens/RuleTemplate.tsx` | `{ template: TemplateDef; sheets: string[]; initial?: RuleSpec; onSubmit(spec: RuleSpec): void }` | One card per kind or pattern. `TemplateDef` (`guided/templates.ts`, pure) holds the sentence as an ordered list of `{ text } \| { slot }` parts, the `money` flag and the `RuleSpec` builder. Slots render in sentence order, so focus order follows the sentence. Under the card: the live `ruleSentence` once every slot holds text and the draft binds. The Probe_Range lines are `RangeFields` (below). The card root has `data-shown="true"` or `"false"` from the `shown` prop and stays mounted either way, so the text a user typed in a hidden card is kept. The `template` prop's `money` value is copied into the spec only for the two variants that have the field. | 6.2 to 6.9, 6.14, 11.1, 15.9 |
| `TemplatePicker` | `parts/TemplatePicker.tsx` | `{ options: { id: TemplateId; label: string }[]; shown: TemplateId; onShow(id: TemplateId): void }` | A `fieldset` with the legend "Kind of rule" and one native radio input per option, in the order of Requirement 6, criteria 2 and 3: the first three kinds, and the other two only while the "More kinds of rule" `Disclosure` is open. The labels are the kind names already used in the cards' headings. Keyboard use is the native radio behaviour. It renders at every width, and `layout.css` hides it outside Phone_Width, so no code reads a width. Choosing an option calls `onShow` and nothing else. | 15.9, 15.10 |
| `CellSlot` | `parts/CellSlot.tsx` | `{ role: string; value: string; placeholder: string; sheets: string[]; invalid?: boolean; hintId?: string; onChange(v: string): void }` | A text input plus, when `sheets.length > 1`, a `select`. `aria-label` is the role ("Watched cell"). `aria-invalid` and `aria-describedby` come from the Fix_Screen. Text size 16 px comes from CSS. | 6.5, 7.9, 15.6 |
| `RangeFields` | `parts/RangeFields.tsx` | `{ lead: string; from, to, step: string; onChange(patch): void; invalid?: ('from' \| 'to' \| 'step')[] }` | The line "Try values for {cell} from [min] to [max] in steps of [step]." with three numeric inputs and no default. | 6.6 |
| `FixScreen` | `screens/FixScreen.tsx` | `{ draft: FixDraft; hints: FixHint[]; onEdit(draft: FixDraft): void; onAdd(spec: RuleSpec): void; onBack(): void }` | `FixHint = { slotId: string; hint: string; fix: string }`. `hintsFor(issues: BindingIssue[], names)` in `rules/view/fixHints.ts` maps each reason code to one fixed hint and one fixed fix (a total, injective table). On every `onEdit`, `App` runs `validateBinding` again and recomputes hints. Focuses the first slot at fault on mount. The one `HeatButton` is "Add rule", enabled when no hint is left. | 7.1 to 7.13 |

`FixDraft` holds the template id, the slot strings as typed and, for "Change", the id of the rule being edited. It holds Workbook_Data in memory only and is never serialized.

Workbook file name (spec 1, Requirement 1.4, which this spec does not withdraw; task 17.1, fix round 1). The Workbook summary left the page with the bridge, so `App` shows the loaded workbook's file name as one `p.workbook-name` (a `data-workbook` node) above the Screen of Step 2 and Step 3, in the same place on every one of them (Say_Screen, Fix_Screen, Checking_Screen, Overview, Results_View, Finding_Detail, All_Clear_State). On the Landing it shows only under a File_Problem that keeps a workbook, beside that workbook's Findings, and never inside the File_Problem text (Requirement 4, criterion 9). It is not shown while a load is in flight or when no workbook is loaded.

`FixScreen` takes an optional `subjects: string[]`, one typed text for each hint. Only that text is a `data-workbook` span; the rest of the hint and the Suggested_Fix are fixed copy and are scanned by Property 22. `CheckingScreen` marks only the running Rule_Sentence, not its "Checking:" prefix.

### Step 3

| Component | File | Props | Calls | Req |
| --- | --- | --- | --- | --- |
| `CheckingScreen` | `screens/CheckingScreen.tsx` | `{ finished: number; total: number; runningSentence: string \| null; budget: number; reduced: boolean }` | `progress` element with `value` and `max`, a polite live region updated once per finished rule, "Tries up to {budget} scenarios" with `groupThousands`. No Heat_Button and no stop. With `reduced` it renders no spinner element. `runningSentence` is `ruleSentence` of the running Rule or "Rule {id}" when the binding does not resolve, as `RulesPanel` does today. | 8.1 to 8.8 |
| `Overview` | `screens/Overview.tsx` | `{ model; entries: RuleEntry[]; counts: TestableCount; map: MapView; macros: string \| null; heat: HeatChoice; onSwitch(v): void; onDetail(id: RuleId): void; onFix(id: RuleId): void; onSeeFindings(): void }` | Parts in the order of Requirement 10, criterion 1. Summary line from `resultGroups(entries)` counts. Testable_Count lines from `testableCount.ts` (`TestableCount = { total: Pair; sheets: { name; hidden; pair: Pair }[] }`, `Pair = { t; n }`). Rule rows use `buildRuleView` and `whyLine`. `HeatChoice` is "See why it breaks" (first Broken Rule), "Open the findings", or none when `AllClear` renders. | 9.9 to 9.11, 10.1 to 10.5, 10.15 to 10.17 |
| `WorkbookMap` | `screens/WorkbookMap.tsx` | `{ map: MapView; onOpen(id: RuleId): void }` with `MapView = { sheets: MapSheet[]; broken: { label: string; ruleId: RuleId }[] }`, `MapSheet = { name; hidden; summary: string; mode: 'cells' \| 'blocks'; cols: number; tiles: MapTileView[] }`, `MapTileView = { cls: TileClass; row; col; label?: string; ruleId?: RuleId; range?: string }` | One scroll frame per sheet (`tabIndex=0`, `aria-label`). Tiles are SVG `rect` elements whose position comes from `x`, `y`, `width` and `height` attributes, which are presentation attributes and not a `style` attribute [D]; the `viewBox` is set from the grid size. Class patterns come from CSS classes (`fill` and a `pattern` element for shape differences). A Broken tile is a `<g role="button" tabindex="0">` with a keydown handler for Enter and Space, name "Open details for {Cell_Label}", holding `GhostMarker`. Other tiles are `aria-hidden`. A text summary per sheet (10.12) and the "Broken: {Cell_Label}" list under the map. | 10.6 to 10.14, 15.8 |
| `MapKey` | `parts/MapKey.tsx` | none | Five entries in order with the same shapes as the tiles (one shared `TILE_SHAPES` constant in `parts/tileShapes.ts`). | 10.8 |
| `ResultsView` | `screens/ResultsView.tsx` | `{ groups: ResultGroupView[]; findings: Finding[]; partialLoad; recheck: { busy: boolean; problem: Problem \| null; onOpen(files: File[]): void }; heat: boolean; onSwitch(v); onDetail(id); onFix(id); onSeeFirst(): void }` | `ResultGroupView = { kind: Verdict; count: number; rules: RuleRowView[] }` from `resultGroups.ts`, which drops empty groups and puts each rule in exactly one. Holds rows reuse `holdsSentence`. Can't test and Needs a fix rows reuse the text lines of `buildRuleView`. The "Sheet notes" `Disclosure` holds the existing `FindingsPanel` unchanged. `RecheckRow` below the groups. | 12.1 to 12.16 |
| `FindingDetail` | `screens/FindingDetail.tsx` | `{ detail: DetailView; copy: { onCopy(): void; fallback: boolean }; onBack(): void }` | `DetailView` is built by `detailView(rule, result, binding, fmt)` in `rules/view/detailView.ts` [D], which composes `whyLine`, `offBy`, `copyText`, the Money_Number rule and the Compare_Row data from the Rule_Result. The component prints it in the order of Requirement 13, criterion 1 with `TriedStrip`, the not-a-proof sentence (`NOT_PROOF_SENTENCE` from `ruleView.ts`), `CopyBlock` and the `HeatButton` "Copy the breaking input". It moves focus to its heading on mount. | 13.1 to 13.19, 11.10 to 11.12 |
| `AllClear` | `screens/AllClear.tsx` | `{ scenarios: number; rules: number; unreachable: number; children }` | The top of the Overview in the all-holds state. `Overview` renders it in place of the summary line and keeps the rest (switch, counts, map with no marker, rule list). `HeatButton` "Add a rule" opens the Say_Screen. A scan test checks its text against the banned words of Requirement 14, criterion 6. | 14.1 to 14.8 |

Where the pure builders live and the existing module each one calls:

| Builder | File | Calls |
| --- | --- | --- |
| `testableCount(model, findings)` | `rules/view/testableCount.ts` | Reads cells with a `formula` field and Cannot_Test_Mark findings from the Findings the page holds. |
| `mapView(model, findings, entries)` | `rules/view/mapTiles.ts` | `validateBinding` results for each Rule to get Watched_Cells and input cells; tile class order of Requirement 10, criterion 9; blocks when the used range exceeds 2,500 cells. |
| `whyLine`, `offBy`, `detailView` | `rules/view/whyLine.ts`, `offBy.ts`, `detailView.ts` | `buildRuleView` output, `cellLabel`, `displayValue`, and `money.ts` when `isMoney(rule.spec)` is true. |
| `copyText(breakingInput)`, `parseCopyText(text)` | `rules/view/copyText.ts` | `cellLabel` and `parseCellLabel` for the label round trip. |
| `moneyNumber`, `preciseText` | `rules/number/money.ts`, `precise.ts` | `groupThousands` and `roundDecimalString` from `plain.ts`. `displayNumber` for a cell with a supported format still wins (Requirement 11, criterion 7). |
| `hintsFor` | `rules/view/fixHints.ts` | `BindingIssue` and `BINDING_REASON_ORDER` from `binding/reasons.ts`. |
| `resultGroups` | `rules/view/resultGroups.ts` | `buildRuleView` status per Rule. |
| `writeClipboard(text)` | `clipboard/copyText.ts` | `navigator.clipboard.writeText`. The only module that names it. |

### Phone layouts

No component reads a width. Each Screen's root has a class (`screen-landing`, `screen-say` and so on), and `layout.css` holds one `@media (max-width: 640px)` block per Screen (Requirement 15, criterion 11): one column for every Screen, tap targets of 44 by 44 px for buttons and Step_Track entries, 16 px text fields, `CompareRow` stacked, `ResultsView` rules as cards, and one `RuleTemplate` card at a time on the Say_Screen with its sentence wrapping over several lines (Requirement 15, criteria 9 and 10; owner decision recorded under "Open design questions", question 2).

The Say_Screen at Phone_Width [D]:

1. All five cards stay in the DOM. The `layout.css` block for `.screen-say` sets `display: none` on `.template-card[data-shown="false"]`, so only the shown card is visible, reachable by keyboard and exposed to assistive technology. Above Phone_Width the same selector has no rule and every card shows, so the desktop layout is unchanged.
2. The `TemplatePicker` is the way to move between templates. It sits above the cards, is hidden by `display: none` above Phone_Width, and at Phone_Width shows the three kinds of Requirement 6, criterion 2 as radio choices. The existing "More kinds of rule" button adds the other two choices to the picker when pressed, with `aria-expanded` as Requirement 6, criterion 3 states. Pressing it moves no focus and does not change which card is shown.
3. If the "More kinds of rule" panel is closed while an extra kind is shown, `shown` returns to the first kind, so the visible card is always a listed choice.
4. A binding that fails goes to the Fix_Screen and back with `shown` set to the draft's template, so the user returns to the card they were filling in.
5. Slot text is held per card in its own state, so moving between cards loses nothing.
6. The picker is a control that Requirement 6 does not list. This design adds it for Requirement 15, criterion 9, and Requirement 15, criterion 10 now covers the picker (see question 2).

Other Screens at Phone_Width: on the Landing at 360 by 640 the Run_Sample_Button sits in the Top_Band, so it is in the first screenful (Requirement 15, criterion 4). Whether the layout actually fits is a Browser_Guided_Test; jsdom cannot show it.

### Decision: the old panel components and their tests (part 1, open question 4)

Requirement 20, criterion 5 forbids deleting or loosening a test to make it pass. The decision [D]:

1. **Keep `RulesPanel.tsx`, `RuleEditor.tsx`, `RuleResultView.tsx` and `WorkbookSummary.tsx` on disk and unmounted.** `App.tsx` stops importing them. Their own tests (`RulesPanel.test.tsx` cases that render `RulesPanel` alone, `RuleEditor.test.tsx`, `RuleResultView.test.tsx`, the `WorkbookSummary` case in `importPanel.test.tsx`) assert behaviour of those components, which this spec does not change, so they stay and pass unchanged. No file is deleted by this spec. Reason: deletion would remove tests whose behaviours the new Screens only partly re-cover, and `src/security/rulesScan.test.ts` names three of the four files by path.
2. **The new Screens re-cover each behaviour the old tests pin, in new tests.** The task that adds each Screen lists the old test cases it covers: `RuleEditor.test.tsx` (fields by kind, no default Probe_Range value, add disabled with no workbook, change and remove) maps to `RuleTemplate` and `SayScreen` tests; `RuleResultView.test.tsx` (statuses, no claim of a pass, notes beside the Breaking_Input) maps to `FindingDetail`, `ResultsView` and `Overview` tests; the `RulesPanel` cases (no Check button without rules, one Check per press, progress text, no stop control, rule order, Holds shows its tried count) map to `SayScreen` and `CheckingScreen` tests.
3. **Tests that mount `App` and assert the old arrangement are replaced, not edited to pass.** The candidates are `App.test.tsx`, `app.round1.test.tsx`, `rules.pr53.test.tsx`, `findingsBanner.test.tsx`, the `App`-based cases of `importPanel.test.tsx` and the "RulesPanel in the App" case of `RulesPanel.test.tsx`. The first task of the screens group reads each file, and for each failing or now-meaningless case writes in its task note the case name, why the arrangement it asserts is gone, and the new test of the same behaviour. A case that still passes stays untouched. A test is never changed to pass; if a case fails and its behaviour is meant to stay, the task stops and reports it.
4. **`RuleResultView.tsx` holds an inline style object** (`KEEP_SPACES`, `whiteSpace: 'pre-wrap'`). It is unmounted, so no rendered Screen holds it, but the new source scan (Requirement 17, criterion 4) must not include `RuleResultView.tsx`; it scans only the new folders. The new `FindingDetail` writes the Breaking_Input with a CSS class that sets `white-space: pre-wrap`.
5. **Dead code is a later cleanup, outside this spec.** If the owner later removes the four files, the same change names each test it removes, shows the new test that covers the behaviour, and updates `rulesScan.test.ts`.

### Open design questions for part 2b and the owner

1. **Map tiles and CSP.** SVG presentation attributes (`x`, `y`, `width`, `height`) are not the `style` attribute, and the production CSP line is `style-src 'self'`. Part 2b should confirm against `src/security/csp.ts` and the scan of Requirement 17, criterion 3 that no rule bans these attributes, and that a `pattern` element is allowed. This was not run.
2. **Phone Say_Screen (closed).** Owner decision: Requirement 15, criterion 9 stands, so at Phone_Width the Say_Screen shows one Rule_Template at a time. The stacked-cards choice of the earlier draft is dropped. The design moves between templates with a `TemplatePicker` of radio choices (see "Phone layouts") and reuses the existing "More kinds of rule" button to add the other two kinds to it. The requirements have no control that chooses which template is shown: the "More kinds of rule" button of Requirement 6, criterion 3 only reveals the other two cards. So the picker is new, and Requirement 15, criterion 10 now covers it.
3. **Extracting RuleEditor's draft helpers.** `RuleEditor.tsx` holds draft-to-`RuleSpec` code in its own file. `guided/templates.ts` rewrites it for the templates rather than extracting it, to leave the retired file untouched. This duplicates some logic. Say if you would rather extract and share it.
4. **Overview-first effect under StrictMode** (part 1) is still unverified.

## Data Models

Labels as in the Overview: **[R]** requirement, **[S2]** spec 2, **[D]** design choice. Nothing here was run. Types read from `src/model/workbook.ts`, `src/model/findings.ts`, `src/model/summary.ts` and `src/client/workbookState.ts` on the working tree.

### Money_Flag and number display (Requirement 11)

`money?: boolean` appears only on the `offsettingPair` variant and the `totals` variant of `RuleSpec` in `src/rules/types.ts`, as spec 2's `RuleSpec` block declares it [R 11.1]. The `direction`, `bounds` and `resort` variants have no `money` field, and a rule of those kinds is displayed as a Plain_Number. On the two variants that have the field, absent means false. Requirement 11, criterion 1 says "false or absent" for the other templates, and for them the field does not exist, which is the absent case. The spec 2 reducer, `validateBinding`, `runCheck` and the probe code never read it, so a Check gives the same results with or without it [R 11.4, 11.15].

The `TemplateDef` data of the Screens carries a `money` value for every template except the generic Totals_Rule, which has none [R 11.1], and the `RuleSpec` builder of a template copies it into the spec only for the `offsettingPair` variant. A test checks that a built `direction`, `bounds`, `resort` or generic `totals` spec has no `money` key.

| Where | Value [D] |
| --- | --- |
| `TemplateDef` for the Unchanged_Rule with `offsettingPair` | `money: true`, copied into the `offsettingPair` spec |
| `TemplateDef` for Direction_Rule, Bounds_Rule, Unchanged_Rule with `resort` | `money: false` on the template, never copied: the spec has no `money` field |
| `TemplateDef` for the generic Totals_Rule | no `money` key, on the template or on the built `totals` spec (Requirement 11, criterion 1: absent); a test asserts the key is absent |
| `OFFSET_RULE` in `src/rules/bundled/bundledRules.ts` | `money: true` (covers `commission-ai-built` and `commission-correct`, which both build it from `OFFSET_RULE`) |
| `PLANTED_RULE` and the Bundled_Totals rule, if any | A direction, bounds or resort rule gets no field. A `totals` rule gets `money: true` only if its cells are money, else the field is left unset; the task reads the file and decides per rule, as Question 16 says |

Display lives in two new pure files in `src/rules/number/`. `plain.ts` and `format.ts` are not edited.

```ts
// money.ts: Money_Number. "$" plus exactly two decimals, sign before the "$".
export function moneyNumber(n: number): string;      // pay before the refund 6701.925706 -> "$6,701.93"; pay after the refund and rebooking 10052.888559 -> "$10,052.89"; -5000000 -> "-$5,000,000.00"
// precise.ts: Precise_Text. Shortest decimal text, grouped, no rounding.
export function preciseText(n: number, money?: boolean): string; // money adds "$" after the sign (R 11.8)
```

`moneyNumber` uses `roundDecimalString(text, 2)` and `groupThousands` from `plain.ts`, so rounding is half away from zero on the decimal text, with no float arithmetic. It pads to two decimals, writes "-" first only when the rounded magnitude is not all zeros (`isAllZeros`), and returns `String(n)` for a non-finite number as `formatPlainNumber` does. Display only: the full-precision number stays in `RuleResult` [R 11.4].

How `buildRuleView` chooses [D]. Its signature has no money input, and the spec is already on its `rule` argument, so the signature stays the same. Because only two variants have the field, the code reads it through one helper, `isMoney(spec: RuleSpec): boolean`, which is true only when `spec.kind === 'unchanged' && spec.pattern === 'offsettingPair' && spec.money === true`, or `spec.kind === 'totals' && spec.money === true`. A `direction`, `bounds` or `resort` spec always gives false, and displays as a Plain_Number. Inside `ruleView.ts`, the helper that today calls `displayNumber(n, code)` and `displayValue(observed, code)` gets one wrapper, `show(n, code, money)`, called with `isMoney(rule.spec)`:

1. A supported Cell_Number_Format (`parseNumberFormat(code) !== undefined`) wins: `displayNumber(n, code)` [R 11.7].
2. Else, `money === true`: `moneyNumber(n)`.
3. Else the Plain_Number, as today [R 11.3].
4. If steps 1 to 3 give the same text for two numbers that differ in full precision (expected and actual, or the Off_By against zero), both are written with `preciseText(n, money)` [R 11.8]. The comparison is made once in `detailView`, so `ruleView.ts` stays small.

Text, booleans, "empty", error codes and the Scenarios_Tried count do not go through `show` [R 11.6]. Probe_Range numbers always use `preciseText(n)` with no `$` [R 11.9]. This edit to `ruleView.ts` is the only change to spec 2 view code besides the type field; existing spec 2 tests for money-absent rules must stay green unchanged, because absent money takes step 3.

Refund labels [R 11.10]: `detailView` and `whyLine` choose the names "pay before the refund" and "pay after the refund and rebooking" when `spec.kind === 'unchanged' && spec.pattern === 'offsettingPair'`, from one constant pair in `whyLine.ts`. No text holds "should pay" [R 11.11].

### Testable_Count (Requirement 9)

`src/rules/view/testableCount.ts`, pure, no DOM:

```ts
export interface Pair { t: number; n: number }               // t testable, n formula cells
export interface SheetCount { name: string; hidden: boolean; pair: Pair }
export interface TestableCount { total: Pair; sheets: SheetCount[] }
export function testableCount(model: WorkbookModel, findings: readonly Finding[]): TestableCount;
```

Inputs are `LoadedWorkbook.model` and `LoadedWorkbook.findings` [R 9.8]. Definition [R 9.1 to 9.7]:

- `n` of a sheet is the number of `cells` with `kind === 'formula'`. This is the same count as `summarize` (`formulaCellCount`), and an array formula is its anchor only [R 9.4]. Hidden and very hidden sheets are included, in model order; `hidden` is `visibility !== 'visible'`.
- A formula cell is not testable when at least one Finding with `kind === 'cannotTest'` has `cell` equal to its sheet and address. Any reason counts, including dependency marks and volatile functions [R 9.2, 9.3]. The page builds a `Set` of `sheetKey(cell.sheet) + '!' + cell.address` once from the findings, then one pass over the cells.
- Findings of kind `errorValue`, `circularReference`, `lookupWarning` and name conflicts do not reduce `t` [R 9.5]. Constants and empty cells are never counted [R 9.6].
- `t = n - (formula cells in the set)`, so `t + marked = n` holds by construction [R 9.12]. `total` is the sum over sheets [R 9.7].
- Open point: the `cell` field of a Finding is a `CellRef`. The task reads its exact fields and the key helper in `src/rules/cellIndex.ts` before it writes the set key, so the match uses the same sheet-name rule as the index.

The strings of R 9.9 to 9.11 (singular "formula cell", `groupThousands` for the numbers) are built in `Overview`, not here. The check of Requirement 9, criterion 14 is a test in the task, not a value in this file.

### Workbook map model (Requirement 10)

`src/rules/view/mapTiles.ts`, pure:

```ts
export type TileClass = 'broken' | 'input' | 'cannotTest' | 'testable' | 'typed';   // order of R 10.8, 10.9
export const TILE_LIMIT = 2500;
export interface MapTileView { cls: TileClass; row: number; col: number; label?: string; ruleId?: RuleId; range?: string }
export interface MapSheet { name: string; hidden: boolean; summary: string; mode: 'cells' | 'blocks'; cols: number; rows: number; tiles: MapTileView[] }
export interface MapView { sheets: MapSheet[]; broken: { label: string; ruleId: RuleId }[] }
export function mapView(model: WorkbookModel, findings: readonly Finding[], entries: readonly RuleEntry[], count: TestableCount): MapView;
```

- Position: row and column come from the cell address, shifted so the top-left of the sheet's used range (min row, min col over non-empty cells) is 0,0 [R 10.7]. Empty cells get no tile.
- Class: first match of broken (Watched_Cell, or Total_Cell, of a Rule whose result status is `broken`), input (any cell a Rule's resolved binding names as Input_Cell, Base_Cell, Refund_Cell, Rebooking_Cell or a Sort_Block cell), cannotTest (formula cell in the marked set), testable (other formula cell), typed (constant). Bindings come from `validateBinding(spec, buildCellIndex(model))`; a Rule whose binding does not resolve contributes no input cell and no broken cell [D].
- Mode: `cells` when used-range rows times cols is at most `TILE_LIMIT`, else `blocks`. In blocks mode the grid is cut into at most 50 by 50 blocks [D]: a block is `blockRows` rows by `blockCols` columns, with `blockRows = ceil(rows / min(rows, 50))` and `blockCols = ceil(cols / min(cols, 50))`, so a 1 by 10,000 sheet gives 1 by 50 blocks and a 10,000 by 1 sheet gives 50 by 1. Each block takes the first class among its cells, a block holding a broken cell carries the marker, and `range` names the block as text such as `B10:F14` [R 10.13]. The grid is capped per axis, so the number of blocks never exceeds the limit (50 times 50 is 2,500), whatever the shape of the sheet.
- `summary` is "{sheet}: {n} formula cells, {t} can be tested, {r} cells used by rules" with `r` the count of `input` and `broken` cells on the sheet [R 10.12].
- `broken` lists "Broken: {Cell_Label}" targets in Rule order [R 10.10]. A Broken Rule whose cell is on a sheet with no tile (cannot happen for a resolved binding) is still listed.

Drawing [D]. Each sheet is one inline `<svg>` with `viewBox="0 0 {cols*CELL} {rows*CELL}"`, `CELL = 14` units, and a `<rect>` per tile with `x`, `y`, `width`, `height` attributes and `className={'tile tile-' + cls}`. Fill and the shape difference of each class come from CSS (`fill: var(--tile-broken)` and `fill: url(#pat-cannot-test)`), and the `<pattern>` elements sit in one `<defs>` block inside the Map_Key's SVG on the page and are referenced by fragment. The ghost marker is a `<use href="#ghost">` or a `GhostMarker` child at the tile's position. One caveat in "Site and assets" below. Tile positions are attributes and need no `style`. The ghost marker on a tile is the `.ghost-tile` marker, 20px wide by 18px tall with a 4px radius, holding a 12px by 12px ghost icon; these are the tokens `--ghost-tile-width`, `--ghost-tile-height`, `--ghost-tile-radius` and `--ghost-tile-icon-size` of `tokens.css` (see "Shared pieces"), and the Crew run must use the tokens and not the literals. The ghost beside a Cell_Label or a value in a sheet cell is `.ghost-inline`, 14px by 14px (`--ghost-inline-size`) with a 6px gap to the value (`--ghost-inline-gap`).

### NavState and Screen

As in part 1 ("Three inputs, one Screen"). Final shapes, [D]:

```ts
export type Screen = 'landing' | 'loading' | 'file_problem' | 'say' | 'fix' | 'checking'
  | 'overview' | 'findings' | 'detail' | 'all_clear';
export type View =
  | { step: 1 }
  | { step: 2; fix: FixDraft | null }
  | { step: 3; view: 'overview' | 'findings' | { detail: RuleId } };
export interface NavState { view: View; seenCheckEnd: number | null; pendingOpen: 'file' | 'sample' | 'guided' | 'recheck' | null }
export type NavEvent =
  | { type: 'stepChosen'; step: 1 | 2 | 3 }
  | { type: 'viewChosen'; view: 'overview' | 'findings' }
  | { type: 'detailOpened'; id: RuleId }
  | { type: 'fixNeeded'; draft: FixDraft; issues: BindingIssue[] }
  | { type: 'fixCleared' }
  | { type: 'openStarted'; kind: 'file' | 'sample' | 'guided' | 'recheck' }
  | { type: 'openEnded'; result: 'loaded' | 'rejected' | 'no_formulas' }
  | { type: 'checkEnded'; id: number };
export interface FixDraft { templateId: TemplateId; slots: Record<string, string>; editing: RuleId | null }
export const INITIAL_NAV: NavState = { view: { step: 1 }, seenCheckEnd: null, pendingOpen: null };
export function navReducer(state: NavState, event: NavEvent): NavState;
export function screenFor(work: WorkbookState, rules: RulesState, nav: NavState): Screen;
```

`screenFor` also needs `Problem | null` for the Landing; `problemFor` (`guided/problems.ts`) computes it from the same inputs and is pure. `FixDraft` holds typed text, so it stays in memory and is never serialized or logged [R 17.6].

### Site config, toast and Copy_Text

```ts
// src/app/guided/siteConfig.ts
export interface SiteConfig { videoUrl: string; writeupUrl: string }
export const SITE_CONFIG: SiteConfig = { videoUrl: '', writeupUrl: '' };   // the owner fills these in
export const OG_IMAGE_URL = 'https://coldspot-app.netlify.app/og-image.png';
export function judgeLinks(config: SiteConfig): { label: 'Watch the video' | 'Read the writeup'; href: string }[];
```

`judgeLinks` returns an entry only for a value that starts with `https://` and parses with `new URL` [R 2.7, 2.8]. Both values start empty, so the Landing shows no Judge_Link until the owner edits this one file. `OG_IMAGE_URL` is the single constant of R 18.6; `index.html` is static, so a test compares the tag content with the constant. The Site_Config is not read from the page address, storage or the network.

```ts
// src/app/screens/Toast.tsx
export const TOAST_TEXT = {
  ruleAdded: 'Rule added',
  copied: 'Copied the breaking input',
  copyFailed: 'Could not copy. Select the text below and copy it yourself.',
} as const;
export type ToastText = (typeof TOAST_TEXT)[keyof typeof TOAST_TEXT];
export const TOAST_MS = 6000;
export interface ToastState { text: ToastText; id: number }   // one at a time; a new one replaces the old
```

The toast holds fixed text only, never Workbook_Data. The timer is a `setTimeout` of `TOAST_MS` in an effect with cleanup; an older timer cannot clear a newer toast because the effect keys on `id`. Other toast texts of Requirements 12 and 13 are added to `TOAST_TEXT` by the task that builds them.

Copy_Text [R 13.7, 13.8], in `src/rules/view/copyText.ts`:

```ts
export interface CopyLine { label: string; value: CopyValue }          // label is a Cell_Label
export type CopyValue = number | string | boolean;
export function copyText(blocks: readonly (readonly CopyLine[])[]): string;
export function parseCopyText(text: string): CopyLine[][] | null;       // null on malformed text
```

One block per scenario, in Rule_Cell_Order, one line `{Cell_Label} = {value}` per cell. Numbers are `String(n)` (the shortest round-trip text, with no grouping and no `$`). Text is wrapped in double quotes with inner quotes doubled. Booleans are `TRUE` or `FALSE`. A Breaking_Pair is two blocks (from, then raised) separated by one empty line. `parseCopyText(copyText(x))` equals `x`, and printing again gives the same text. An `Observed` value that is empty or an error has no `CopyValue`, so `detailView` leaves those cells out of the lines [D]; Breaking_Inputs hold only constants today, and the task confirms this against `BrokenDetail.inputs`. `writeClipboard` in `src/app/clipboard/copyText.ts` is the only module that names `navigator.clipboard`.

### Styles and fonts (Requirements 15, 16, 17)

Five stylesheet files in `src/app/styles/`, imported once from `src/main.tsx` so Vite writes them as `.css` files that `style-src 'self'` allows [D]:

| File | Holds |
| --- | --- |
| `tokens.css` | `:root { color-scheme: light; --color-*, --tint-neutral, --tint-broken, --tint-holds, --tint-cant-test, --tint-needs-fix, --tile-*, --space-*, --radius-*, --font-body, --font-mono, --focus-ring }`. Every colour, size and space is defined here once [R 16.1]. |
| `fonts.css` | Two `@font-face` families, `font-display: swap`, `src: url('/fonts/<file>.woff2') format('woff2')`, with a system-font fallback stack in the tokens. |
| `layout.css` | Page frame, grid, and one `@media (max-width: 640px)` block per Screen class [R 15.11]. |
| `screens.css` | Component classes, tint classes, tile classes and patterns, focus ring, and every transition inside `@media (prefers-reduced-motion: no-preference)` at 200 ms or less. No `prefers-color-scheme` rule [R 1.9]. |
| `guided.css` | The page column (`app-page`, `screen-frame`), Top_Band, Step_Track, cards, shared buttons, Verdict_Chip, the per-Screen pieces and the Workbook_Map text. Tokens only. It sets no value that a Phone_Width rule of `layout.css` sets differently, or sits in a `min-width: 641px` block. Task 27 [D]. |

Class coverage (Requirement 16, criterion 1) [D]: every class a `.tsx` file under `src/app` puts on an element, with each template prefix expanded to its values, has a selector in `src/app/styles/*.css`. `classCoverage.test.ts` checks it. A class used only by a test or script still gets the smallest rule that is true of it.

Fonts [R 16.7, 16.8]: Plus Jakarta Sans (one variable `.woff2`, weights 400 to 700) and IBM Plex Mono (regular and medium `.woff2`). The owner copies the files and the OFL 1.1 text into `public/fonts/` (`OFL.txt`; the exact file names are fixed by the font task after it lists the folder). `fonts.css` names those files. Vite does not process `url('/fonts/...')` that points into `public/`, so it cannot inline them as `data:` addresses; a build test scans `dist/**/*.css` for `data:` to confirm [R 17.3]. No font package is added. The font task refuses to start while a file or the licence is missing.

Styling rules enforced by the new scan test (Requirement 17, criterion 4), applied to `src/app/screens`, `src/app/parts`, `src/app/guided`, `src/app/clipboard` and the new `src/rules/view` files: no `style` prop, no `style=` text, no `setAttribute('style'`, no `cssText`, no `.style.` assignment, no `data:`, no `http://` or `https://` literal except in `siteConfig.ts` (where the `https://` prefix check and `OG_IMAGE_URL` live), and no `<style>` element. All icons are inline SVG written in JSX. The scan is a new test file next to `rulesScan.test.ts`; `src/testing/sourceScan.ts` is not edited.

### Part 2a open question 1 answered: SVG attributes and `<pattern>`

Read in `src/security/csp.ts` and `src/testing/sourceScan.ts` on the working tree, not run:

- The production policy has `style-src 'self'`, with no `'unsafe-inline'` and no `style-src-attr`. That directive blocks inline `<style>` elements and `style` attributes (including on SVG elements). It does not govern SVG presentation attributes such as `x`, `y`, `width`, `height`, `fill` or `viewBox`, and it does not govern the `<pattern>` and `<defs>` elements. So the rect-and-pattern map passes the CSP.
- `default-src 'none'` is not widened: the map needs no image, font or connection beyond `'self'`.
- The existing scanner (`sourceScan.ts`) has no rule about `style`, `data:` or attributes. Its rules are network APIs, `console.` and dynamic `import(`. The new scan of Requirement 17, criterion 4 bans only `style` in the forms listed above and `data:` and other-origin addresses. Presentation attributes and `<pattern>` pass it.
- Two cautions [D]. First, write inline SVG in JSX without an `xmlns` attribute: React inline SVG in an HTML page needs none, and the literal `http://www.w3.org/2000/svg` would trip the other-origin rule of the new scan. Second, reference patterns and the ghost only by same-document fragments (`url(#pat-cannot-test)`, `href="#ghost"`). The CSS rule `fill: url(#pat-cannot-test)` lives in `screens.css`. A Browser_Guided_Test confirms the patterns paint under the production policy (Requirement 17, criterion 2), since jsdom does not enforce CSP.
- Residual risk: a fragment `fill: url(#id)` in an external stylesheet resolves against the page document, which is correct for inline SVG in the same page. If a browser run shows the pattern missing, the fallback is to set `fill="url(#pat-cannot-test)"` as an attribute from a class lookup in JSX. Both forms pass the CSP.

### Assets in `public/` (Requirement 18)

The owner copies in `favicon.ico`, `favicon.svg`, `apple-touch-icon.png` (180 by 180) and `og-image.png` (1200 by 630) before the asset task, which refuses to start while one is missing and creates no stand-in. Vite copies `public/` into `dist/`, and `cspPlugin.ts` still emits the single `_headers` rule. `index.html` gets the three `<link>` tags and the Open Graph and Twitter tags of Requirement 18, criteria 3 to 5; the `og:image` address is the only absolute address in the file. `MarkIcon` repeats the drawing of `favicon.svg`; a test compares path data. A header-reading test (width, height, icon magic bytes) covers criterion 9 without a new dependency.

### Open design questions for part 3 and the owner

1. **Bundled Totals rule money flag.** `OFFSET_RULE` is set. The task must read the other bundled specs and set `money` per cell meaning; the design makes no call for a Totals rule whose cells may or may not be money.
2. **`CellRef` match key.** `testableCount` and `mapView` must key cells the way `cellIndex.ts` does (sheet name case rules). Confirm in the task, with a test on a sheet whose name differs only in case.
3. **Pattern fill in an external stylesheet** (above) is untested until a browser run.
4. **Blocks mode block size** is a design choice; a sheet with a very sparse used range still gets large blocks. Acceptable for the sample sheets, which fit the 2,500 limit.
5. **Scan folders.** The new scan lists `src/app/parts`, which part 1's table did not name. Part 3 adds it to the task list.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection: the criteria about fixed text, layout, files, browser behaviour and the CSP (Requirements 2, 3, 4.1 to 4.8, 8, 13.1, 15, 16.1 to 16.13, 17.1 to 17.5, 18, 19 and 20) have no input that varies in a way a generator would find, so they are example, scan or browser tests (Testing Strategy), not properties. Of the criteria that do vary with input: Money_Number criteria 11.13 and 11.14 stay two properties because one is an oracle and idempotence check and the other is a bound. Criteria 11.3, 11.5 to 11.7 are one property (Property 3), since they all say "an unflagged rule is written as spec 2 writes it". Criteria 11.8 and 11.9 are one property (Property 4). Criteria 9.12 and 9.13 are one property (Property 6), and the monotone claim is Property 7 because it is about adding a mark. Criteria 1.12, 5.8, 8.6 and 10.17 would repeat each other if each had a property, so "one Screen" is Property 8 and "Overview after a Check" is Property 9. Criteria 10.18 and 10.19 are one property (Property 12) and the blocks mode of 10.13 is Property 13 because its limit needs large generated sheets. Criterion 16.16 is a finite set of token pairs, so it is one exhaustive test and is written as Property 23 only to keep its number. The examples that the requirements give for the hero sample (Requirements 11.12, 13.17, 13.18, 14.8) are example tests that need the built sample sheets, and no property stands in for them. Nothing below was run.

### Property 1: Money_Number matches a decimal reference

FOR ANY finite number n, `moneyNumber(n)` has the "$" after the sign, a period before exactly two decimals, grouping in thousands, a hyphen-minus first only when the rounded value is not zero, and equals an independent reference that scales the shortest decimal text of n by 100 in `bigint` and divides half up on the magnitude. `moneyNumber` of the number that its own text reads as gives the same text.

**Validates: Requirements 11.5, 11.13**

Generator: doubles, numbers built from digit strings (exponent forms, ties at the third decimal such as 0.005 and 1.005, negatives that round to zero such as -0.004), and the figures of Requirement 11, criterion 5. Oracle: a `bigint` formatter written in the test and not imported from `src/rules/number`. Shrinks to the smallest magnitude that differs.

### Property 2: Money_Number is within half a cent of its number

FOR ANY finite number n with magnitude below 2^40, the absolute difference between n and the number that `moneyNumber(n)` reads as is at most 0.005 plus the spacing of doubles at n.

**Validates: Requirements 11.14**

Generator: doubles and decimal strings below 2^40, both signs. Oracle: parse the text back with a reader written in the test. The bound uses the spacing of doubles from a helper in the test.

### Property 3: Unflagged rules are written as spec 2 writes them

FOR ANY number n, number format source and rule of any kind that is not flagged (a `direction`, `bounds` or `resort` rule, which has no `money` field, or an `offsettingPair` or `totals` rule whose `money` is absent or false), the figure shown for n equals the Display_Number of spec 2 (`displayNumber`), so 9000 reads 9,000.00 and 0.12 reads 0.12 and 0.00067019 reads 0.00067. FOR ANY `offsettingPair` or `totals` rule with `money` true, a cell with a supported Cell_Number_Format shows the figure in that format and not as a Money_Number, and a text, boolean, "empty", error code or Scenarios_Tried count reads the same whatever the flag.

**Validates: Requirements 11.3, 11.5, 11.6, 11.7**

Generator: numbers, format codes from spec 2's grammar plus near misses, observed values of every kind, rules of every kind, and both flag values on the two variants that have the field. Oracle: spec 2's `displayNumber` and `displayValue` for the unflagged side, and a separate dispatch table for the flagged side. Example tests pin the planted pair 9,000.00 and 0.12.

### Property 4: Precise_Text tells apart what two decimals cannot

FOR ANY two distinct finite numbers a and b, `preciseText(a)` and `preciseText(b)` differ, and `Number` of the text with its commas removed equals the number. FOR ANY pair a, b that `moneyNumber` writes as the same text while they differ in full precision, the expected, actual and Off_By figures of a flagged rule are written with `preciseText(n, true)` (a "$" after the sign), and FOR ANY Probe_Range number the text is `preciseText(n)` with no "$", so a step of 0.001 is never 0.00.

**Validates: Requirements 11.8, 11.9**

Generator: pairs of doubles within one cent of each other and exact ties at the third decimal, plus steps such as 0.001 and 0.0001. Oracle: `Number` of the text, and the `preciseText` of the other number. Shrinks to the closest pair.

### Property 5: How numbers are written never changes a Check

FOR ANY workbook, rule set, Probe_Budget and value of the `money` field on each rule, a Check gives the same statuses, Scenarios_Tried, Breaking_Inputs and Observed values with the flag true as with the flag false.

**Validates: Requirements 11.4, 11.15**

Generator: `arbRule` and `arbSheetFunction` from spec 2 with `money` drawn from true, false and absent on `offsettingPair` and `totals` rules only (the other kinds get no `money` key), run through spec 2's `FakeScenarioPort`. Oracle: the result with the flag stripped. This extends spec 2 Property 5.

### Property 6: Testable_Count adds up and matches a separate count

FOR ANY workbook model and list of Findings, for each sheet 0 <= t <= n, t plus the number of Formula_Cells that carry a Cannot_Test_Mark equals n, the workbook figures equal the sums over the sheets, an array formula counts once as its anchor, and the figures equal a count made separately over the cells that have a `formula` field and the Findings of the kind cannot test, by sheet and address.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.6, 9.7, 9.12, 9.13**

Generator: models with constants, formulas, empties, array ranges, hidden sheets and sheet names that differ only in case, with Findings of every kind on random cells (including cells with several marks). Oracle: a counter in the test that uses a sheet-and-address string key built in the test.

### Property 7: Marks only lower the testable number

FOR ANY workbook model and Findings, adding a cannot-test Finding on a Formula_Cell leaves n unchanged and does not raise t, and adding a Finding of any other kind (error value, circular reference, Lookup_Warning, Name_Conflict_Finding) changes neither t nor n.

**Validates: Requirements 9.2, 9.3, 9.5**

Generator: as Property 6 plus one extra Finding. Oracle: the two counts before and after.

### Property 8: Every state shows exactly one Screen

FOR ANY WorkbookState, RulesState and NavState, `screenFor` returns one of the ten Screen names, and returns the same one when called twice with the same arguments.

**Validates: Requirements 1.11, 1.12, 5.5, 8.5**

Generator: `arbWorkbookState` (empty, loading, ready with and without Formula_Cells, a rejection, an engine failure, a partial load), `arbRulesState` (no check, a running check, results of every status) and `arbNavState` (every View, every `pendingOpen`). Oracle: membership in the Screen union, equality of two calls, and the order of the table in "Three inputs, one Screen" re-written as a list in the test. The state values come from `src/testing` generators and fakes, and no DOM is mounted.

### Property 9: The Overview follows every ended Check

FOR ANY navigation state and any sequence of events that includes a `checkEnded` event, after that event `screenFor` returns the Overview, the All_Clear_State or the Checking_Screen of a newer Check, and never the Screen the user was on before. A second `checkEnded` for the same id changes nothing, and a Check dropped because its workbook was replaced does not move the view.

**Validates: Requirements 5.4, 5.8, 8.6, 10.17**

Generator: `arbNavEvent` sequences, with check ids that repeat and with workbook replacements. Oracle: a model of the reducer written in the test that tracks the last seen id. The effect in `App` that raises `checkEnded` is covered by a component test (Testing Strategy), not by this property.

### Property 10: Step_Track availability follows the state

FOR ANY workbook, rules and navigation state, Step 1 is available, Step 2 is available if and only if a workbook with at least one Formula_Cell is loaded, Step 3 is available if and only if a Check is running or at least one Rule has a result, exactly one Step is current and it is the Step of the Screen that `screenFor` returns, and choosing an available Step changes no Rule, no Rule_Result and no workbook state.

**Validates: Requirements 1.3, 1.4, 1.5, 1.6, 8.7**

Generator: as Property 8. Oracle: the table in "The Step_Track" re-written in the test, and a deep-equal of `WorkbookState` and `RulesState` before and after the `stepChosen` event (which touches `NavState` only).

### Property 11: Rules last for the visit only

FOR ANY sequence of rule additions, changes, removals, workbook loads, Checks and Screen changes, no write is made to `localStorage`, `sessionStorage`, IndexedDB, `document.cookie`, `history.pushState`, `history.replaceState` or the location hash, and a fresh mount starts on the Landing with no workbook and no Rule.

**Validates: Requirements 1.10, 6.12**

Generator: `arbEventSequence` over `useRules` calls and `navReducer` events, run in a test host component with fake storage objects installed on `window`. Oracle: every fake recorded zero calls. A scan test (Testing Strategy) forbids the same APIs in the new folders as text.

### Property 12: Every non-empty cell has one tile with one class, and the ghost marks the broken cells

FOR ANY workbook model whose sheets are at most 2,500 cells, Findings, rules and rule results, `mapView` gives each non-empty cell exactly one Map_Tile with exactly one class chosen by the first match in the order Broken cell, Rule input, Can't test formula, Testable formula, Typed-in value, gives an empty cell no tile, places each tile by its row and column within the used range, marks as Ghost_Marker cells exactly the Watched_Cells or Total_Cells of the rules with status Broken, lists the same cells in `broken` in Rule order, and gives per-class tile counts equal to a count made separately from the model, the Findings and the rules.

**Validates: Requirements 10.7, 10.9, 10.10, 10.18, 10.19**

Generator: models of up to 2,500 cells with constants, formulas, empties and array ranges, with rules of all four kinds whose bindings resolve (via `validateBinding`) or do not, and results of every status. Oracle: a classifier written in the test as a function of one cell and the sets of marked, input and broken cells. Shrinks to the smallest sheet.

### Property 13: A large sheet is drawn as blocks that still hold the broken cell

FOR ANY workbook model with a sheet whose used range has more than 2,500 cells, `mapView` draws that sheet in blocks mode with at most 2,500 blocks, every non-empty cell lies in exactly one block, each block has the first class that applies to any cell in it, the block that holds a Broken cell has the Ghost_Marker and a `range` text that names the block, and the cell is still listed in `broken`.

**Validates: Requirements 10.13**

Generator: sparse models with a few cells far apart (used ranges from 2,501 to 200,000 cells) and a Broken rule on a random cell. Oracle: the block of a cell recomputed in the test from the block rows and columns of the grid capped at 50 by 50 blocks, and the class rule of Property 12 applied over the block. Fixed cases beside the generated ones: populated 1 by 10,000 and 10,000 by 1 sheets. Runs on the model only, so the size costs no DOM.

### Property 14: Copy_Text round trip

FOR ANY Breaking_Input (one block, or two blocks for a Breaking_Pair) of numbers, text with double quotes, newlines and non-ASCII characters, and booleans, over cells with names that need quoting, `parseCopyText(copyText(x))` equals `x` in the same cells, values and order, and `copyText(parseCopyText(copyText(x)))` equals `copyText(x)`. A number is written as `String(n)` with no grouping and no "$".

**Validates: Requirements 13.7, 13.8**

Generator: `arbBreakingInput` over `arbCell` (the sheet names of spec 2's Cell_Label property) and `arbCopyValue`. Oracle: the round trip itself, and a line-by-line check against the format of criterion 7. Shrinks to the shortest text.

### Property 15: Off_By equals an independent computation

FOR ANY Broken rule result with numeric values, `offBy` is at least 0 and equals the computation made from the full-precision values for its kind: the absolute difference from the Reference for an Unchanged_Rule, the output at the from value minus the actual value for a Breaking_Pair, the distance to the nearest broken bound for a Bounds_Rule, and the absolute difference between the Total_Cell and the sum of the Row_Cells for a Totals_Rule. FOR ANY result whose values are not numbers, or whose expected value is "a number" or "not calculable", there is no Off_By.

**Validates: Requirements 13.4, 13.19**

Generator: `arbBrokenResult` of each kind with doubles near each other and far apart. Oracle: four short reference functions in the test. The shown text is checked by Property 1 and Property 4, not here.

### Property 16: Every binding problem gets one fixed hint and fix

FOR ANY list of `BindingIssue` values from spec 2, `hintsFor` gives one Fix_Hint with a non-empty Suggested_Fix for each issue in the order of spec 2 criterion 4.16, no hint holds a reason code or the words "binding", "Probe_Range" or "Scenario_Rejection", no Suggested_Fix names a cell that the app picked, and the text of a hint names the sheet, cell or text as the user typed it. FOR ANY two different reason codes the Fix_Hint templates differ, and FOR ANY draft whose problems are all fixed, `hintsFor` of the new issues is the old list minus the fixed ones.

**Validates: Requirements 7.1, 7.2, 7.3, 7.8, 7.10, 7.13**

Generator: every `BindingReasonCode` with random sheet names, addresses and text, and issue lists of 0 to 6 entries. Oracle: a table written in the test for the four fixed sentences of criteria 7.4 to 7.7, and set checks for totality and distinctness over `BINDING_REASON_ORDER`.

### Property 17: Each rule is in exactly one result group

FOR ANY list of rule entries with results of any status or none, `resultGroups` puts each rule in exactly one group, the group follows from its Rule_Status (Broken, Holds, Can't test, Needs a fix for Not_Run), a group with no rule is left out, the groups appear in the order Broken, Holds, Can't test, Needs a fix, the counts sum to the number of rules, and the Findings list given to it is equal before and after.

**Validates: Requirements 12.2, 12.15, 12.16**

Generator: `arbRuleEntries` with a deep-frozen Findings list. Oracle: a bucket count in the test and a deep-equal of the frozen Findings. "Not checked yet" rules follow the design's rule for them and are listed in the Say_Screen, not in a group.

### Property 18: All clear if and only if every Rule holds

FOR ANY list of Rule_Statuses, the Overview shows the All_Clear_State if and only if the list is not empty and every status is Holds, and the All_Clear_State shows N as the sum of Scenarios_Tried with thousands separators and "scenario" and "rule" in the singular for 1.

**Validates: Requirements 14.1, 14.5, 14.7**

Generator: lists of statuses, including "not checked yet", with Scenarios_Tried from 0 to 2,000. Oracle: a one-line predicate and a string builder in the test. Tested on `screenFor` and on the `AllClear` props builder, with no DOM.

### Property 19: The template sentence is the spec 2 sentence

FOR ANY Rule_Template and any slot text that binds under spec 2 Requirement 4, the sentence the Say_Screen shows under the template equals spec 2's `ruleSentence` for that binding in the Cell_Label form, the words around the Cell_Slots equal the words of the template of spec 2 Requirement 2, and the Rule built from the slots carries the template's `money` value when it is an `offsettingPair` or `totals` spec and has no `money` key when it is any other kind.

**Validates: Requirements 6.4, 6.7, 6.8, 11.1**

Generator: `TemplateDef` of each kind with random cell addresses, sheet names and numbers. Oracle: spec 2's `ruleSentence` on the `RuleSpec` that `validateBinding` resolves, and the template table of spec 2 criteria 2.2 to 2.6 re-written in the test.

### Property 20: A File_Problem shows spec 1's text and a fix

FOR ANY Import_Rejection value (with random file names and sizes) and any Engine_Failure value, `problemFor` gives the unchanged text of spec 1 for that value, a non-empty Suggested_Fix, and no file name, cell value or file content beyond what spec 1's text states.

**Validates: Requirements 4.5, 4.9**

Generator: every rejection code and failure code with marker strings in file names. Oracle: `describeImportRejection` and `describeEngineFailure` from `src/model/rejections.ts`, and a check that no marker appears in the `fix` text.

### Property 21: A Guided_Run gives the Check you would start by hand

FOR ANY sheet function and rule set, the Rule_Results of the Check that `useGuidedRun` starts equal the Rule_Results of a Check that the user starts by hand on the same loaded workbook with the same rules, and the Guided_Run starts no Check when its open ends in a rejection, a partial load or an engine failure.

**Validates: Requirements 5.1, 5.2, 5.5, 5.10**

Generator: `arbSheetFunction` behind `FakeScenarioPort`, with a fake `WorkbookService` that loads or fails on request. Oracle: the hand-started result, and a count of `runCheck` calls (0 or 1). The sample sheets themselves are an example test (Testing Strategy).

### Property 22: No screen text says more than a test can

FOR ANY Screen and Screen state that a test can reach (every Screen name, every verdict, with and without a Macros_Warning, a Not_Narrowed_Note, a Lookup_Warning and the All_Clear_State), the rendered text holds none of "proves", "proved", "proven", "verified", "passed", "guaranteed" and "safe", holds the word "proof" only in a sentence that says a result is not a proof, holds no "should pay", and the All_Clear_State holds none of "passed", "verified", "proved", "proven", "safe" and "correct".

**Validates: Requirements 11.11, 14.6, 16.14, 16.15**

Generator: Screen props from `arbScreenProps` (generated rules, results and workbooks, with Workbook_Data strings that avoid the banned words, since a sheet may hold any word). Oracle: a scan of the text outside the Workbook_Data nodes, which the Screens mark with a `data-workbook` attribute for the test only. The banned-word check applies to fixed text, never to a user's own cell text.

### Property 23: Every text and background pair of the tokens has enough contrast

FOR ALL pairs of a Design_Token text colour and its background in `tokens.css`, body and chip text have a contrast ratio of at least 4.5 to 1, and large text and the boundary of a control at least 3 to 1.

**Validates: Requirements 16.5, 16.16**

This is an exhaustive check over a finite list of token pairs, not a generated one. The test reads `tokens.css`, resolves each `var(--name)`, and computes the WCAG ratio with a function written in the test. It runs once and has no generator. Focus ring contrast (16.6) is checked in the same file.

### Property 24: Workbook_Data stays on the page

FOR ANY workbook and rules whose file names, sheet names, cell values, Cell_Number_Formats and rule parameters hold unique marker strings, rendering every Screen, opening a Finding_Detail, pressing "Copy the breaking input" with a fake clipboard, and dropping a file on the Recheck_Row produce no network request, console write, log entry or storage write that holds a marker string, except the text that reaches the fake clipboard and the DOM of the page.

**Validates: Requirements 17.6, 17.9**

Generator: markers in each place named, with `arbWorkbookModel`. Oracle: fakes for `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `console`, `safeLog`, the storage objects and `document.cookie`, each recording its arguments, and a search of the records for each marker. This extends spec 2 Property 31 to the new Screens.

## Error Handling

Every message below is fixed text or spec 1 text. None holds Workbook_Data beyond what spec 1's own text states, and the console gets an error category and code only through `safeLog` (Requirement 17, criterion 6). Nothing here was run.

### File problems (Requirements 4 and 5)

| Situation | Detected in | Result |
| --- | --- | --- |
| File over 10 MiB (`too_large`) | `WorkbookService`, `rejection` in `WorkbookState` | Landing with the Too_Large File_Problem: spec 1 text plus the fixed Suggested_Fix. Role alert, one Heat_Button "Choose another file". A loaded workbook, its Rules and its results stay (R 4.7). |
| Wrong type (`bad_extension`, `not_workbook`) | same | Wrong_Type File_Problem, same layout. |
| Other codes (`unreadable`, `password_protected`, `empty`, `multiple_files`, `import_timeout`, `read_timeout`, `fetch_timeout`, `fetch_failed`) | same | File_Problem with spec 1 text and one fixed Suggested_Fix for the code. `problemFor` has an exhaustive `switch` over the code union, so a new code fails the type check (R 4.5, 4.9). |
| Macros in a loaded file | spec 1 Out_Of_Scope_Notice in `findings` | The file loads. `MacrosWarning` shows on the Say_Screen and the Overview with "Results cover the formulas only." It is a notice and not a File_Problem, so no alert role and no Heat_Button (R 4.3). |
| Workbook with no Formula_Cell | `screenFor` row 4, from `summary.sheets[].formulaCellCount` | The file stays loaded. Landing with the No_Formulas File_Problem. Step 2 is locked, so the Step_Track shows it as text with no button (R 4.4). A Recheck that loads such a file discards the carried Rules (R 12.12). |
| Second open while one is loading | `DropZone` disabled, `useGuidedRun.run` guard | Ignored. The Drop_Zone and the Run_Sample_Button are disabled while `phase` is loading or a Check runs. |
| Drop outside the Drop_Zone | page-level `drop` handler in `App` | `preventDefault`, no open, no change of Screen (R 3.6). |
| Engine_Failure | `workbookReducer` sets `engineFailure` | Landing with spec 1's Engine_Failure text as a File_Problem, no workbook, no Rule_Result. Row 1 of `screenFor`, so it wins over every other state (R 1.11). |
| Hero_Sample fetch fails, times out or fails to load | `openSample` result | The matching File_Problem. `useGuidedRun` clears its pending start and starts no Check (R 5.5). |

### Rule errors (Requirements 6 and 7)

| Situation | Detected in | Result |
| --- | --- | --- |
| "Add rule" with a binding that fails spec 2 Requirement 4 | `validateBinding` before `add` | No Rule added, the typed text kept in `FixDraft`, `fixNeeded` moves to the Fix_Screen with one Fix_Hint per issue, focus on the first slot at fault, `aria-invalid` and `aria-describedby` set (R 6.10, 7.1, 7.9). |
| A slot changed on the Fix_Screen | `App` runs `validateBinding` again | Hints whose problem is gone are removed. "Add rule" is enabled when none is left (R 7.10). |
| A reason code with no table entry | `hintsFor`, exhaustive over `BindingReasonCode` | A type error at build time. If a code from outside the union reaches it at run time (a bug), the hint is "This rule needs a fix." with the Suggested_Fix "Check each cell and number of the rule.", and one `safeLog` record with the category `fix_hint_missing` is written. This path has no test input and is a guard only [D]. |
| A carried Rule fails validation against a new workbook | `runCheck`'s own validation | Status Not_Run. The Rule is in the group "Needs a fix" with its Fix_Hints and the button "Fix this rule" (R 7.11, 12.10). |
| Scenario_Rejection during a Check | spec 2 `ScenarioPort` | Not_Run with spec 2's `describeRejection` text in plain words, in "Needs a fix" (R 7.11). |
| A Rule changed or removed while its Finding_Detail is open, or the workbook replaced | `screenFor` row 8 | The Results_View replaces the detail (R 13.16). No effect is needed. |
| A listed Rule whose binding does not resolve in the Say_Screen or the Checking_Screen | `SayScreen`, `CheckingScreen` | The Rule's own text, or "Rule {id}", as `RulesPanel` does today. |
| At Phone_Width, "More kinds of rule" is closed while an extra kind is the shown card | `SayScreen` state | `shown` returns to the first kind, so the visible card is always one of the listed choices. Slot text in the hidden card is kept. |

### Check failures and dropped checks (Requirements 5, 8 and 12)

| Situation | Detected in | Result |
| --- | --- | --- |
| Check ends normally | `rules.check` becomes null with a remembered id | `checkEnded` once per id. The Overview is shown (R 5.8). |
| Check dropped because the workbook was replaced or the Engine_Failure cleared the rules | `workbookChanged`, `rules.workbookKey` differs from the key at start | No `checkEnded`. The view is not moved to an Overview of results that do not exist. Row 4 or row 1 of `screenFor` applies. |
| A late result for an old Check | spec 2 `ruleChecked` matches by id, revision and check id | Dropped silently by the reducer. Carried Rules get new ids, so no old result can land on them (see "Recheck"). |
| A Rule changed or removed during a Check | spec 2 Requirement 15 | That Rule is dropped from the running Check. The progress text counts the Rules left. |
| `useGuidedRun` start never fires (the rules store never holds the new workbook) | pending start in a ref | The Checking_Screen is not shown, since `rules.check` is null. The Say_Screen is on view with the Rules listed and no Check, which is the state of opening a sample by hand. The pending start is cleared on the next open. No timer is used [D]. |
| Unexpected exception inside a view builder | the Screen's error boundary, `ScreenFrame` | The boundary shows the fixed text "Something went wrong showing this screen. Open the sheet again." with a button "Back to the start" that returns the page to the Landing with no workbook, and writes one `safeLog` record (category and code only). A render error never shows an error message from a library or a cell value. |
| Quick repeated "Check rules" | `useRules.start` guard (spec 2) | One Check at a time. The button is not shown while `rules.check !== null`. |

### Clipboard (Requirement 13)

| Situation | Detected in | Result |
| --- | --- | --- |
| `navigator.clipboard` is missing | `writeClipboard` | Returns `false`. The Toast `copyFailed` and `CopyBlock` with the Copy_Text in a read-only text field with its text selected (R 13.10). |
| `writeText` rejects (permission denied, document not focused) | `writeClipboard` catches the rejection | Same as above. The rejection value is dropped and never logged. |
| `writeText` succeeds | `writeClipboard` | Toast `copied`. Nothing is shown in `CopyBlock`. |
| A copy while another Toast is on view | `Toast` state | The new Toast replaces the old one. The older timer is ignored because the effect keys on `id`. |

The Copy_Text goes nowhere except the clipboard on that press (R 13.11, 17.7). `writeClipboard` is the only caller of `navigator.clipboard`, and a test names the file.

### Missing Judge_Link config (Requirement 2)

| Situation | Detected in | Result |
| --- | --- | --- |
| `SITE_CONFIG.videoUrl` or `writeupUrl` is empty, does not start with `https://`, or does not parse with `new URL` | `judgeLinks` | No link and no placeholder text for that value (R 2.8). Both start empty, so a fresh checkout shows none. |
| One value is set and the other is not | `judgeLinks` | Only the set one shows. |
| A set value | `judgeLinks` | A link with `target="_blank"` and `rel="noopener noreferrer"`. No request is made to it until the user follows it (R 2.9). |

### Assets and fonts

| Situation | Result |
| --- | --- |
| A font file or the licence text is missing from `public/fonts/` | The font task refuses to start and creates no stand-in (R 16.8). If a font file fails to load at run time, `font-display: swap` and the system fallback stack keep the text readable, and no error message is shown. |
| One of the four page assets is missing from `public/` | The asset task refuses to start. The build test of Requirement 18, criterion 9 fails if the built `dist/` lacks one. |

## Testing Strategy

Nothing here was run. Every command is `docker compose run --rm dev <command>`, and every test file sits next to the code it tests, as the repository does.

### Approach

- **Property tests** use fast-check 4.11.0 under Vitest 5.1.1 (both already in `package.json`), with at least 100 iterations each and one test per property of the Correctness Properties section. Each test carries the tag `Feature: guided-check-ui, Property <n>: <text>` and names the criteria it validates. Oracles are written in the test file and do not import the code under test. They run in `npm test`, so `check_app` runs them (Requirement 20, criteria 1 and 6). Kiro runs property tests only in the IDE, as spec 1 and spec 2 state, and the same files run in the container for the Gate.
- **Unit tests** cover the pure modules with examples and near misses: `moneyNumber` and `preciseText` on the figures of Requirement 11, criterion 5; `testableCount`; `mapView`; `copyText` and `parseCopyText`; `whyLine` and `offBy` for each rule kind; `hintsFor` for each reason; `stepsFor`; `screenFor` row by row; `navReducer`; `judgeLinks` (empty, `http://`, bad URL, good); `problemFor` for each code; `TOAST_TEXT`.
- **Component tests** use React Testing Library as the repository uses it, in jsdom. Each Screen renders from literal props (the design gives every Screen plain-data props). `App` tests use the `createService` prop and spec 1's fakes. They check roles, names, `aria-*`, focus, the order of parts, the Toast text and the single Heat_Button. Hook-level tests (`useGuidedRun`, the "Overview first" effect, `carryTo`) use a small host component with the fakes of `src/testing`.
- **Browser_Guided_Tests** are kept out of the Gate (see below).
- The design adds no new dependency (Requirement 20, criterion 7). Every tool named in this section (fast-check, Vitest, React Testing Library, jsdom, Playwright with Chromium, `node:fs`) is already in `package.json` or the dev image. No accessibility checker package, no color-contrast package and no CSS parser is used: the contrast check and the CSS scan are code written in the tests. A task that finds it needs a package stops and asks the owner.

### Generators and doubles

New under `src/testing` (no change to existing helpers): `arbWorkbookState`, `arbRulesState`, `arbNavState`, `arbNavEvent`, `arbBreakingInput`, `arbBrokenResult`, `arbTemplateDef`, `arbScreenProps`, and a `FakeStorage` set (`localStorage`, `sessionStorage`, `document.cookie`, `history`) that records every write. Reused from spec 1 and spec 2: `arbRule`, `arbBinding`, `arbCellIndex`, `arbSheetFunction`, `FakeScenarioPort`, the fake `WorkbookService`, and the in-process engine port. If a name above already exists with another shape, the task reads it first and extends it without changing existing tests.

### Unit and example tests by area

| Area | Tests (all required, inside the build task of the area) |
| --- | --- |
| Number display | The figures of Requirement 11, criterion 5, both flag values. A spec built from a direction, bounds or resort template has no `money` key and displays as a Plain_Number; `isMoney` is false for it. The planted pair reads 9,000.00 and 0.12. A step of 0.001 reads 0.001 as Precise_Text. `OFFSET_RULE` has `money: true` and the other bundled rules are read one by one. Existing spec 2 tests for money-absent rules stay green unchanged. |
| Testable_Count | A model with constants, a marked formula, an array formula and a hidden sheet. Singular and plural lines of Requirement 9, criteria 9 and 10. A sheet name that differs only in case. |
| Screens | Each Screen's order of parts (Requirement 2, criterion 1; Requirement 10, criterion 1; Requirement 13, criterion 1). Every fixed sentence of the requirements by exact text. At most one `data-heat` button per Screen state. |
| File problems | Each of the four problems with a rejection or a loaded workbook made by the test, the alert role, the Heat_Button "Choose another file", the loaded workbook kept after a rejection, the problem cleared when the next open starts. Macros load and warn. No-formulas locks Step 2. |
| Guided_Run | Run button disabled while loading or checking. Start fires once, after the rules store holds the new workbook. A rejection, a partial load and an engine failure start no Check. Only the sample request is made. |
| Rule edit | Add passes or goes to the Fix_Screen with the text kept. Hints drop as slots are fixed. "Fix this rule" opens the form with the Rule's values. "Change" calls `change`, not `add`. A Rule changed or removed while its detail is open shows the Results_View. |
| Say_Screen templates (Requirement 15, criterion 10) | All five cards are in the DOM, with exactly one `data-shown="true"`. The `TemplatePicker` lists three radio choices, and five after "More kinds of rule" is pressed. Choosing a radio changes `data-shown` and no Rule, no slot text and no `NavState`. Text typed in one card is still there after choosing another and coming back. Closing "More kinds of rule" while an extra kind is shown returns to the first kind. A return from the Fix_Screen shows the draft's template. jsdom applies no media query, so these tests check the attributes and the picker, not what is visible. |
| Recheck | The carry keeps Bundled_Rules and added Rules in order with new ids. A rejection keeps the old workbook, Rules and results. A file with no Formula_Cell discards the carried Rules. A carried Rule that no longer binds lands in "Needs a fix". The row is disabled while loading. This needs the new `rulesCarried` case in `rulesReducer` tests, added without editing the existing cases. |
| Finding_Detail | Hero figures of Requirement 11, criterion 12 and Requirement 13, criteria 17 and 18, built on the real sample sheets in the in-process engine (see "Sample-sheet tests"). The not-a-proof sentence is visible while the Tried_Strip is collapsed. Focus moves to the heading and back. |
| Clipboard | A fake clipboard: success shows `copied`, a rejection and a missing API each show `copyFailed` and the `CopyBlock` with the text selected. The Copy_Text is written only on the press, and only by `writeClipboard`. |
| Toast | One at a time, 6 seconds by fake timers, an older timer cannot clear a newer toast, fixed text only. |
| Site and assets | `judgeLinks`, `OG_IMAGE_URL`, the `index.html` tags, header reads for the two PNG files and `favicon.ico`, no script or external reference in `favicon.svg`, `MarkIcon` path equal to the `favicon.svg` path, `dist/` holds the four files and `_headers` still holds its one rule (Requirement 18, criteria 8 and 9). These need the owner's files and run only after the asset task starts. |

### Sample-sheet tests

These use the built sample files in `public/samples/` and spec 1's in-process engine, as spec 2's sample tests do.

- **Tracker formula-cell count.** One test imports `commission-ai-built.xlsx`, runs spec 1's `summarize` and `testableCount`, and asserts the exact number of Formula_Cells of the sheet "Tracker" against a literal written in the test (Requirement 9, criterion 14). `docs/ghost-check-run.md` records 189 from the page's summary heading ("Tracker: 189 formula cells") in a browser run, and records 188 for `commission-correct.xlsx`. The task first runs the import and reads the count, and then compares it with 189. IF the two differ, THEN the task stops, reports both numbers, and writes neither into the test or into any requirement until the owner chooses. The test asserts no figure for the Testable_Count t of the Hero_Sample, and no test or text of this spec states one.
- **Hero figures.** A Check on the Hero_Sample, with `OFFSET_RULE` and `money: true`, gives the detail of Requirement 11, criterion 12 and Requirement 13, criterion 17: $6,701.93, $10,052.89, Off by $3,350.96, and the three inputs at $10,000,000.00, -$5,000,000.00 and $5,000,000.00. These are the owner's figures and no run has reproduced them, so a mismatch stops the task and is reported, and the test is not edited to match.
- **Planted pair.** The planted "more sales, less pay" sheet gives "not below 9,000.00", 0.12, Off by 8,999.88 and the input "raised to 100,001.00 (from 100,000.00)" (Requirement 13, criterion 18).
- **All clear.** The correct commission sheet and the clean planted copy give the All_Clear_State (Requirement 14, criterion 8).
- **Map on a sample.** The Hero_Sample's Tracker sheet gives one Ghost_Marker, on `Tracker!M21`, and each sheet is at most 2,500 cells or drawn in blocks, whichever its used range gives. This test asserts no tile count.

### Scans

All scans are Vitest tests, so the Gate runs them.

- **Source scan** (new file next to `rulesScan.test.ts`, using `src/testing/sourceScan.ts` unchanged). Scope: `src/app/screens`, `src/app/parts`, `src/app/guided`, `src/app/clipboard` and the new files of `src/rules/view` and `src/rules/number`. It fails on: a `style` prop or `style=` text, `setAttribute('style'`, `cssText`, a `.style.` assignment, a `<style>` element, `data:` text, an `http://` or `https://` literal (except in `siteConfig.ts`), `xmlns`, `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`, `history.pushState`, `history.replaceState`, `location.hash`, `navigator.clipboard` outside `src/app/clipboard/copyText.ts`, and `Math.random` or `Date.now` in `src/rules/view`. `RuleResultView.tsx` is not in scope (see the decision on the retired components). A negative test feeds the scanner a snippet for each rule and expects a failure, so the scan cannot pass by scanning nothing.
- **Rendered scan.** The component tests render every Screen state and pass the DOM to one helper that fails on a `style` attribute, a `<style>` element, a `data:` value in any attribute, an `src` or `href` that is not same-document or same-origin, an event-handler attribute, a `script` element, and an `svg` that has an `xmlns` attribute (Requirement 17, criterion 3; the design caution on SVG).
- **Build scan.** After `vite build`, a test reads `dist/index.html` and `dist/**/*.css` and fails on `style=`, `<style`, `data:` and `url(http`. It checks that `dist/_headers` still holds its one rule and one Content-Security-Policy line and that `src/security/csp.test.ts` is untouched. Whether this test builds or reads an existing `dist/` is a task decision. The Gate's `check_app` builds before the browser tests, and a unit test must not depend on a build that may be stale, so the task makes it call the build function that `cspPlugin` tests use, or runs only in the e2e step. If neither is possible it is a Browser_Guided_Test.
- **Wording scans** (`src/config`, next to the tests that pin `package.json`). One test reads `README.md` and `.kiro/steering/product.md` with `node:fs` and fails on: the sentence "AI writes the sheet, Coldspot proves it.", the words "proves", "proved" and "proven" used of Coldspot, "verifies" or "guarantees" used of Coldspot, an em dash or an en dash, and a README first paragraph that lacks the statements of Requirement 19, criterion 1. It asserts the tagline "AI writes the sheet, Coldspot tests it." in `product.md`. The README task runs the search of Requirement 19, criterion 2 over `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/` and `.kiro/steering/` again before it ends. The README status row names the guided screens only after the tasks that build them are done (criterion 5), so this scan is added in the README task and not before.
- **CSS scan.** A test reads the four stylesheets and fails on `prefers-color-scheme`, on any `transition` or `animation` outside `@media (prefers-reduced-motion: no-preference)`, on a duration above 200 ms, on a `url(` that is not a `/fonts/` path or a fragment, and on `@import` of another origin. It checks that the `.screen-say` block inside `@media (max-width: 640px)` holds a rule that hides `.template-card[data-shown="false"]`, that the same selector has no hiding rule outside that block, and that the `TemplatePicker` class is hidden outside it. It checks that `color-scheme: light` is declared and that every colour used outside `tokens.css` is a `var(--...)`. This is a text scan with its limits: it does not parse nested at-rules, so the test lists the exact shapes it handles and fails on any `@media` block it cannot classify.

### Accessibility with the existing tools

Names, roles, `aria-*`, focus order, live regions and contrast are tested with Vitest and Testing Library in jsdom, and with Playwright for the keyboard path (Requirement 20, criterion 7).

- Names and roles: queries by role and accessible name for each control (Step_Track, `aria-current="step"`, Disclosure `aria-expanded` and `aria-controls`, the View_Switch `aria-current="true"`, the map tile "Open details for {Cell_Label}", the scroll frame's name, the `progress` element).
- Focus: `userEvent.tab` sequences follow the order of the Cell_Slots in each template (Requirement 6, criterion 14). Focus lands on the first slot at fault on the Fix_Screen, on the heading of the Finding_Detail, and on the Screen heading after a Screen change (not on first load).
- Live regions: the Checking_Screen region changes at most once per finished Rule, the Toast has the role status, and the File_Problem has the role alert.
- Contrast and focus ring: Property 23, a calculation over the token values. jsdom has no layout, so this is a check of the token values and not of what is painted.
- Not covered by these tools: screen-reader speech, colour as painted, and the Workbook_Map read through a real assistive technology. The report names this limit and does not claim an accessibility pass.

### Reduced motion and phone width

- jsdom cannot emulate either, so the unit tests cover only what is in text: the CSS scan above, `useReducedMotion` against a fake `matchMedia` (true gives a Checking_Screen with no spinner element), and the single `progress` element with `value` and `max`.
- The Browser_Guided_Tests emulate `prefers-reduced-motion: reduce` with Playwright's `page.emulateMedia`, and assert that the computed `transition-duration` and `animation-duration` of the Drop_Zone, the Toast and the Checking_Screen are 0s, that the Checking_Screen holds no spinner, and that the Guided_Run still ends on the Overview. They run again with no preference and assert durations of 0.2s or less.
- At 1280 by 800 and 360 by 640, and also at 320 by 568, each Screen is checked for `document.documentElement.scrollWidth <= clientWidth` (no horizontal page scroll), the Run_Sample_Button inside the viewport on the Landing at 360 by 640, a bounding box of at least 44 by 44 for each button and Step_Track entry at 360, a computed font size of at least 16 px for each text field and select at 360, and the Compare_Row stacked at 360. On the Say_Screen at 360 exactly one Rule_Template card is visible and the picker is visible, choosing another radio shows that card and hides the first, "More kinds of rule" adds two choices, and the keyboard reaches the picker and the shown card's slots only; at 1280 all three first cards are visible and the picker is hidden (Requirement 15, criterion 10). The Workbook_Map frame may scroll, and the test checks that it is focusable and named.

### Browser_Guided_Tests

- **Folder and config.** A new folder `e2e-guided/`, outside `e2e/`, with its own config `playwright.guided.config.ts` (`testDir: 'e2e-guided'`, Chromium only, one worker, as `e2e-rules` does) and its own script `test:e2e-guided` in `package.json`. `check_app` runs `npm run test:e2e` over `testDir: 'e2e'`, so it never sees them. The folder is outside the Vitest include, as `e2e-rules/` is. `local-ci/`, `playwright.config.ts` and the `test:e2e` script are not changed, and the Gate reads and reports no result of them (Requirement 20, criterion 3). The task reads `playwright.rules.config.ts` and the `e2e-rules` files and copies their pattern for the server start and the external-origin hit log.
- **Specs.** (1) the Guided_Run to the Overview on the production build, with one Ghost_Marker and no horizontal overflow; (2) every Screen at 1280 by 800 and 360 by 640; (3) zero `securitypolicyviolation` events and no console message about a blocked resource on every Screen, including the map patterns (the design's open point 3 on `fill: url(#...)` is answered here); (4) the drag-over state with a synthetic drag that carries a file, and no state change for a drag with no file; (5) each of the four File_Problems with files made by the test (an over-limit buffer, a `.txt` file, a workbook with macros, a workbook with cells and no formulas); (6) Reduced_Motion; (7) a path by keyboard alone from the Landing to the Finding_Detail and the copy button, with the clipboard permission granted in the test context; (8) the recheck with a revised file; (9) no request except to the app's own origin, with the font and icon requests included in the allowed list (the design notes that spec 1's no-network test lists allowed requests, so the task reads that list and adds `/fonts/*` and the four icon paths by path only, without widening the origin rule).
- **Status.** No result is reported until they have run. The report names the commands that ran, and a Browser_Guided_Test that was not run is listed as not run.

### The retired spec 2 components and the App-level tests

Following the decision in Components and Interfaces:

- `RulesPanel.tsx`, `RuleEditor.tsx`, `RuleResultView.tsx` and `WorkbookSummary.tsx` stay on disk and unmounted. Their own tests (`RuleEditor.test.tsx`, `RuleResultView.test.tsx`, the cases of `RulesPanel.test.tsx` that render `RulesPanel` alone, and the `WorkbookSummary` case of `importPanel.test.tsx`) stay and pass unchanged (Requirement 20, criterion 5).
- Tests that mount `App` and assert the old arrangement are candidates for replacement: `App.test.tsx`, `app.round1.test.tsx`, `rules.pr53.test.tsx`, `findingsBanner.test.tsx`, the `App`-based cases of `importPanel.test.tsx`, and the "RulesPanel in the App" case of `RulesPanel.test.tsx`. The first task of the screens group reads each file and, for each case that fails or no longer means anything, writes in its note the case name, why the arrangement it asserts is gone, and the new test of the same behaviour. A case that still passes is left alone. No test is deleted or loosened to pass, and if a case that should still hold fails, the task stops and reports it.
- Each new Screen test names the old cases it re-covers (the mapping in the decision: `RuleEditor` cases to `RuleTemplate` and `SayScreen`, `RuleResultView` cases to `FindingDetail`, `ResultsView` and `Overview`, `RulesPanel` cases to `SayScreen` and `CheckingScreen`).
- `rulesScan.test.ts` keeps naming the four retired files and is not edited by this spec.

### Order and what is required

- **Order.** The reopened spec 2 tasks 1.2, 19.1 and 20.4 (`.kiro/specs/rules-check/tasks.md`, the `money` field, the bundled and template values, and `buildRuleView`) run first, before any task of this spec. Their groups 1, 19 and 20 stay open until those tasks are done. Then the pure modules (number display, `testableCount`, `copyText`, view builders, `hintsFor`, `mapView`), then styles and fonts (the owner's files first), then the Screens, then wiring, then the README and steering wording, then the assets (the owner's files first), then the browser tests.
- **Required** (part of the build task they test, and part of `npm test`): the unit and example tests, the component tests, the source, rendered, build, wording and CSS scans, the sample-sheet tests including the Tracker count, and Property 23's token check with the styles task.
- **Also required** (separate "Write property test" sub-tasks after their build sub-task, as spec 1 and spec 2 do, each naming its property number and requirements): Properties 1 to 22 and Property 24. They run in the same `npm test`. Every property test and every other test task is required, and none is deferred (owner decision: every task is required, nothing is optional, as in specs 1 and 2). The Browser_Guided_Tests are also separate required tasks. The Gate does not run them, so they are listed as not run until they have run.
- A check of the task files before this plan is written: `grep` of spec 1's and spec 2's `tasks.md` found no `*` suffix after a checkbox, so those specs mark property tests only by their own sub-task and by the line "Property-based test: Kiro runs property-based tests only in the IDE". The tasks phase follows that form. Every sub-task is required, so the `*` marker is not used.

### Limits of the tests

- Properties 8 to 10 and 17 to 19 test pure functions and reducers. They do not show that a mounted `App` calls them in the right order. The component tests and the Browser_Guided_Tests cover that, and only the second shows it in a real browser.
- The oracles of Properties 12, 13 and 15 are written by the same author as the code and could share a misreading of the requirements. They are written separately and from the criteria text.
- jsdom does not enforce the CSP, paint SVG patterns, lay out the page or emulate media queries. Those claims rest on the Browser_Guided_Tests alone.
- The figures of the hero demo and the planted pair are the owner's and have not been reproduced by this app. A passing test is the first reproduction, and a failing one is a finding to report.
- No test here measures throughput, memory or the 100 ms bound of spec 2. They stay with spec 2's browser tests.
- Accessibility is tested with the tools already in the repository only. This design makes no claim of conformance with an accessibility standard.
