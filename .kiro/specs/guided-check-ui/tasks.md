# Implementation Plan: Guided Check UI

## Overview

The design is written in TypeScript, so every task uses TypeScript (strict, no `any`, explicit return types on exports). The plan starts with the reopened spec 2 work for the money flag, then adds fonts and Design_Tokens, then builds each Screen in the order the Guided_Run reaches it, with the pure builders each Screen needs placed just before it. The last groups hold the cross-cutting work: phone layout checks, page assets, README and product wording, the CSP and source scans, the Browser_Guided_Tests and the Tracker formula-cell count. Each group ends with a checkpoint where the design gives a natural break.

The reopened spec 2 tasks 1.2, 19.1 and 20.4 (`.kiro/specs/rules-check/tasks.md`) are group 1 of this plan and run before any other task here. They are ticked in spec 2's `tasks.md`, not only here. No other spec 2 task is reopened. Spec 1 and spec 2 spec files are not edited by this plan.

How the new page replaces the old one without breaking anything: the Screens are built and tested on their own first, from literal props, while `App` still mounts the spec 1 and spec 2 page. Task 6.1 adds the navigation state and `screenFor` as pure code. Task 6.4 is the one task that rewrites `App` to mount the Top_Band, the current Screen and the Footer_Credit, and it replaces, in the same task, every App-level test case that asserts only the old page arrangement (design, "Decision: the old panel components and their tests"). Every later Screen is added to `App` by the task that builds it, so each task leaves the app building and every test passing.

Conventions that apply to every task:

- Every node, npm and test command runs as `docker compose run --rm dev <command>`, for example `docker compose run --rm dev npm run typecheck`, `docker compose run --rm dev npm run lint`, `docker compose run --rm dev npm test`, `docker compose run --rm dev npm run build` and `docker compose run --rm dev npm run test:e2e`. Nothing runs or is installed on the Mac. This plan adds no dependency to `package.json` and changes no version in `package-lock.json`. A task that finds it needs a package stops and asks the owner. No task downloads a file or reads from the network. Fonts and assets are supplied by the owner and only checked (tasks 3.1 and 20.1), Playwright runs against the app's own local server, and the tests use fakes. The one install step is `docker compose run --rm dev npm ci` on a fresh checkout or a new `node_modules` volume. It installs from the existing lockfile, so it adds no dependency, but it does fetch the locked packages, and no task runs it unless `node_modules` is missing.
- Each task ends with typecheck, lint, `npm test`, build and `test:e2e` passing in the container. The owner runs the Gate (`bash local-ci/gate.sh quick`) on the clean committed head before landing.
- Tests are required. Never edit or delete a test to make it pass. If a test looks wrong, stop and say why. A test of spec 1 or spec 2 that asserts a behaviour this spec keeps stays and passes unchanged. A test that asserts only the old page arrangement is replaced by the task that changes the behaviour, which names the case, says why the arrangement is gone and names the new test of the same behaviour (Requirement 20, criterion 5).
- Property-based tests use fast-check with at least 100 runs and carry the tag `Feature: guided-check-ui, Property N: <title>`. Kiro runs property-based tests only in the IDE. The same suites also run in the container with `docker compose run --rm dev npm test`, which is what the Gate uses. Oracles are written inside the test files and do not import the code under test.
- Test generators and doubles go under `src/testing/` (`arbWorkbookState`, `arbRulesState`, `arbNavState`, `arbNavEvent`, `arbBreakingInput`, `arbBrokenResult`, `arbTemplateDef`, `arbScreenProps`, `FakeStorage`). Existing helpers are read first and extended without changing existing tests.
- Every component renders classes only and never a `style` prop. Inline SVG is written in JSX with no `xmlns` attribute and refers only to same-document fragments.
- Browser_Guided_Tests live in `e2e-guided/` with their own Playwright config. The Gate does not run them, and they must not be reported as passing until they have actually run.
- No task says a thing ran, passed or was verified unless it did. Record limits next to results.
- No em dashes or en dashes anywhere, including code, test names and messages.
- Do not use Kiro's "Run all" tasks. Run one task at a time. One task is one pull request and one review.

## Tasks

- [x] 1. Reopened spec 2 work: the money flag (spec 2 tasks 1.2, 19.1 and 20.4, Linear IAC-627)
  - This group is the reopened spec 2 work. Each sub-task that carries a spec 2 task number is ticked in `.kiro/specs/rules-check/tasks.md` too when it is done, and spec 2 groups 1, 19 and 20 stay open until then. No other spec 2 task is reopened, and no spec 2 spec text is edited.
  - [x] 1.1 Add the money field to `RuleSpec` (spec 2 task 1.2)
    - In `src/rules/types.ts`, add the optional field `money?: boolean` to the `offsettingPair` variant and the `totals` variant of `RuleSpec`, and to no other variant. Absent means false on those two variants. Change nothing else in the file.
    - Confirm by reading, and report, that `rulesReducer`, `validateBinding`, `runCheck` and the probe code never read the field.
    - Unit tests: type tests with `@ts-expect-error` lines show that a `direction`, `bounds` or `resort` spec with a `money` key does not compile, and that an `offsettingPair` or `totals` spec with and without it does. A spec with `money: true` passes `isPlainData`. Every existing spec 2 test stays and passes unchanged.
    - _Requirements: 11.1, 11.4_
    - _Properties implemented: 5 (tested in task 1.8)_

  - [x] 1.2 Set the money flag on the bundled rules (spec 2 task 19.1)
    - In `src/rules/bundled/bundledRules.ts`, set `money: true` on `OFFSET_RULE`, which both `commission-ai-built` and `commission-correct` build from. Read `PLANTED_RULE` and every other bundled spec one by one: a `direction`, `bounds` or `resort` rule gets no field, and a `totals` rule gets `money: true` only where its cells are money, else the field is left unset. Report the decision for each bundled rule.
    - Unit tests: `OFFSET_RULE` has `money: true`; each other bundled rule has the value reported above; the existing Property 33 test (spec 2 task 19.2) and the bundled-rule tests stay and pass unchanged.
    - _Requirements: 11.1_

  - [x] 1.3 Implement Money_Number and Precise_Text (`src/rules/number/money.ts`, `src/rules/number/precise.ts`)
    - Create `moneyNumber(n: number): string`: "$" after the sign, exactly two decimals, thousands grouping, built from `roundDecimalString(text, 2)` and `groupThousands` of `plain.ts` with no float arithmetic, a hyphen-minus first only when the rounded magnitude is not all zeros, and `String(n)` for a non-finite number as `formatPlainNumber` does.
    - Create `preciseText(n: number, money?: boolean): string`: the shortest decimal text, grouped, with no rounding, and "$" after the sign when `money` is true.
    - Do not edit `plain.ts` or `format.ts`.
    - Unit tests: every Money_Flag true figure of Requirement 11, criterion 5 ($6,701.93, $10,052.89, $3,350.96, $10,000,000.00, $5,000,000.00, -$5,000,000.00); ties at the third decimal (0.005, 1.005); a negative that rounds to zero (-0.004 gives $0.00); a step of 0.001 reads 0.001 as Precise_Text; Precise_Text with and without "$".
    - _Requirements: 11.2, 11.5, 11.8, 11.9_
    - _Properties implemented: 1 (task 1.4), 2 (task 1.5), 4 (task 16.6)_

  - [x] 1.4 Write property test for Money_Number against a reference
    - **Property 1: Money_Number matches a decimal reference**
    - **Validates: Requirements 11.5, 11.13**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: doubles, numbers built from digit strings (exponent forms, ties at the third decimal such as 0.005 and 1.005, negatives that round to zero such as -0.004), and the figures of Requirement 11, criterion 5. Oracle: a `bigint` formatter written in the test that scales the shortest decimal text by 100 and divides half up on the magnitude, not imported from `src/rules/number`. Also checks that `moneyNumber` of the number its own text reads as gives the same text. Shrinks to the smallest magnitude that differs.

  - [x] 1.5 Write property test for the Money_Number bound
    - **Property 2: Money_Number is within half a cent of its number**
    - **Validates: Requirements 11.14**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: doubles and decimal strings below 2^40, both signs. Oracle: the text parsed back with a reader written in the test, and the spacing of doubles at n from a helper written in the test. Asserts the difference is at most 0.005 plus that spacing.

  - [x] 1.6 Write Money_Numbers in `buildRuleView` for flagged rules (spec 2 task 20.4)
    - In `src/rules/view/ruleView.ts`, add and export `isMoney(spec: RuleSpec): boolean`, true only for `kind === 'unchanged' && pattern === 'offsettingPair' && money === true` or `kind === 'totals' && money === true`. Route the figures that today call `displayNumber(n, code)` and `displayValue(observed, code)` through one wrapper `show(n, code, money)` called with `isMoney(rule.spec)`: a supported Cell_Number_Format wins (`parseNumberFormat(code) !== undefined`), else a Money_Number when money is true, else the Plain_Number as today. Text, booleans, "empty", error codes and the Scenarios_Tried count do not go through `show`. The signature of `buildRuleView` does not change.
    - This is the only change to spec 2 view code besides the type field. The Precise_Text tie rule (Requirement 11, criterion 8) is applied later in `detailView` (task 16.5), not here.
    - Unit tests: a flagged offsetting rule writes its expected, actual and input figures as Money_Numbers; a flagged totals rule writes its sum as a Money_Number; a `direction`, `bounds` or `resort` spec gives `isMoney` false and Plain_Numbers; an `offsettingPair` or `totals` spec with `money` absent or false gives Plain_Numbers; the planted pair reads 9,000.00 and 0.12; a flagged rule whose cell has a supported format shows that format; the existing `ruleView` tests and the Property 28 test (spec 2 task 20.5) stay and pass unchanged.
    - _Requirements: 11.2, 11.3, 11.6, 11.7_
    - _Properties implemented: 3 (tested in task 1.7)_

  - [x] 1.7 Write property test for unflagged rules
    - **Property 3: Unflagged rules are written as spec 2 writes them**
    - **Validates: Requirements 11.3, 11.5, 11.6, 11.7**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: numbers, number format codes from spec 2's grammar plus near misses, observed values of every kind, rules of every kind, and both flag values on the two variants that have the field. Oracle: spec 2's `displayNumber` and `displayValue` for the unflagged side, and a separate dispatch table written in the test for the flagged side. Example cases pin 9000 as 9,000.00, 0.12 as 0.12 and 0.00067019 as 0.00067.

  - [x] 1.8 Write property test that the flag never changes a Check
    - **Property 5: How numbers are written never changes a Check**
    - **Validates: Requirements 11.4, 11.15**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: `arbRule` and `arbSheetFunction` from spec 2 with `money` drawn from true, false and absent on `offsettingPair` and `totals` rules only (the other kinds get no `money` key), and random Probe_Budgets, run through spec 2's `FakeScenarioPort`. Oracle: the result of the same Check with the flag stripped. Asserts equal statuses, Scenarios_Tried, Breaking_Inputs and Observed values. Extends spec 2 Property 5.

- [x] 2. Checkpoint - Money flag
  - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test`, `build` and `test:e2e`. State that spec 2 tasks 1.2, 19.1 and 20.4 are ticked in `.kiro/specs/rules-check/tasks.md`, and that no other spec 2 test was changed.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 3. Fonts and Design_Tokens (`public/fonts`, `src/app/styles`)
  - [ ] 3.1 Self-host the fonts (`src/app/styles/fonts.css`)
    - Before any change, list `public/fonts/`. It must hold the owner's Plus Jakarta Sans `.woff2` file (one variable file, weights 400 to 700) and IBM Plex Mono regular and medium `.woff2` files, copied from the google/fonts repository, and the SIL Open Font License 1.1 text. IF a font file or the licence text is missing, THEN stop and report what is missing. Never download a font, never create a stand-in file and never add a font package.
    - Create `src/app/styles/fonts.css` with two `@font-face` families, `font-display: swap`, and `src: url('/fonts/<file>.woff2') format('woff2')` using the exact file names found in the folder. Import it once from `src/main.tsx`.
    - Unit tests: a test reads `fonts.css` with `node:fs` and checks that every `url(` points under `/fonts/`, names a file that exists in `public/fonts/`, and that `font-display: swap` is set for each family; a test checks that the licence file exists in `public/fonts/`.
    - IF a spec 1 or spec 2 browser test in `e2e/` fails because of a new font request, THEN stop and report it. Do not edit that test.
    - _Requirements: 16.7, 16.8_

  - [x] 3.2 Add the Design_Tokens and the base stylesheets (`tokens.css`, `layout.css`, `screens.css`)
    - Create `src/app/styles/tokens.css` with `:root { color-scheme: light; ... }` and every colour, size, space, radius, the five Tints (`--tint-neutral`, `--tint-broken`, `--tint-holds`, `--tint-cant-test`, `--tint-needs-fix`), the five tile colours, `--font-body` and `--font-mono` with system fallback lists, and `--focus-ring`. Create `layout.css` (page frame and grid, with no phone block yet) and `screens.css` (tint classes, the focus ring, and transitions only inside `@media (prefers-reduced-motion: no-preference)` at 200 ms or less). No `prefers-color-scheme` rule. Import all three from `src/main.tsx`, so Vite writes them as files under `style-src 'self'`.
    - The old page keeps rendering. The new classes are used by later tasks.
    - Unit tests (CSS scan, `src/app/styles/styles.test.ts`, with `node:fs` and no CSS parser): fails on `prefers-color-scheme`, on any `transition` or `animation` outside `@media (prefers-reduced-motion: no-preference)`, on a duration above 200 ms, on a `url(` that is not a `/fonts/` path or a fragment, on `@import` of another origin, and on any colour outside `tokens.css` that is not a `var(--...)`; checks that `color-scheme: light` is declared; fails on an `@media` block it cannot classify. A negative test feeds the scan a planted snippet for each rule. Name the shapes the scan handles and its limits in the test file header.
    - _Requirements: 1.9, 16.1, 16.2, 16.6, 16.10, 16.11, 15.11_
    - _Properties implemented: 23 (tested in task 3.3)_

  - [x] 3.3 Write property test for token contrast
    - **Property 23: Every text and background pair of the tokens has enough contrast**
    - **Validates: Requirements 16.5, 16.16**
    - Property-based test: Kiro runs property-based tests only in the IDE. This is an exhaustive check over the finite list of text and background token pairs, with no generator. The test reads `tokens.css`, resolves each `var(--name)`, and computes the WCAG contrast ratio with a function written in the test: at least 4.5 to 1 for body and chip text, at least 3 to 1 for large text, control boundaries and the focus ring (Requirement 16, criterion 6). It checks token values only, not painted colour.

- [x] 4. Navigation state and Step_Track (`src/app/guided`, pure)
  - [x] 4.1 Implement `NavState`, `navReducer` and `screenFor` (`src/app/guided/navState.ts`, `src/app/guided/screenTypes.ts`)
    - Create `screenTypes.ts` with `Screen` (the ten Screen names), `Problem` and `Verdict`. Create `navState.ts` with `View`, `NavState`, `NavEvent`, `FixDraft`, `INITIAL_NAV`, `navReducer` and `screenFor` as the design's "NavState and Screen" gives them, with `screenFor` testing the ten rows of "Three inputs, one Screen" in order, first match wins. A recheck that is loading stays on the Results_View. The "no Formula_Cell" test sums `summary.sheets[].formulaCellCount`. `checkEnded` sets the view to the Overview and `seenCheckEnd`, and a second dispatch for the same id changes nothing. `stepChosen` touches `view` only. No React import, and types only from `src/client` and `src/rules/state`.
    - Nothing is mounted yet. `App` is unchanged.
    - Unit tests: `screenFor` row by row, including the Engine_Failure winning over every other state, a rejection with a loaded workbook, a workbook with no Formula_Cell, a recheck that is loading, and a `{ detail }` view whose rule is no longer Broken; `navReducer` one case per event.
    - _Requirements: 1.6, 1.10, 1.11, 1.12, 4.4, 4.6, 5.8, 8.6, 10.17, 12.13, 13.16_
    - _Properties implemented: 8 (task 4.2), 9 (task 4.3)_

  - [x] 4.2 Write property test for one Screen per state
    - **Property 8: Every state shows exactly one Screen**
    - **Validates: Requirements 1.11, 1.12, 5.5, 8.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Add `arbWorkbookState` (empty, loading, ready with and without Formula_Cells, a rejection, an engine failure, a partial load), `arbRulesState` (no check, a running check, results of every status) and `arbNavState` (every View, every `pendingOpen`) to `src/testing/`. Oracle: membership in the Screen union, equality of two calls with the same arguments, and the row order of the design table rewritten as a list in the test. No DOM is mounted.

  - [x] 4.3 Write property test for the Overview after every Check
    - **Property 9: The Overview follows every ended Check**
    - **Validates: Requirements 5.4, 5.8, 8.6, 10.17**
    - Property-based test: Kiro runs property-based tests only in the IDE. Add `arbNavEvent` to `src/testing/`. Generator: event sequences with check ids that repeat and with workbook replacements. Oracle: a model of the reducer written in the test that tracks the last seen id. Asserts that after a `checkEnded` the Screen is the Overview, the All_Clear_State or the Checking_Screen of a newer Check, that a repeat of the same id changes nothing, and that a dropped Check does not move the view. The `App` effect that raises `checkEnded` is covered by a component test in task 12.1.

  - [x] 4.4 Implement `stepsFor` (`src/app/guided/stepTrack.ts`)
    - Create `stepsFor(work, rules, nav)` returning three entries `{ step, label, available, current, done }` with the labels "1 Open a sheet", "2 Say what should hold" and "3 See what breaks", availability and "done" as the design's "The Step_Track" table states, and `current` taken from the Step of the Screen that `screenFor` returns. Pure.
    - Unit tests: no workbook (Steps 2 and 3 unavailable); a workbook with no Formula_Cell (Step 2 unavailable); a running Check (Step 3 available, Steps 1 and 2 still available); results present; "done" for each Step.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 4.4, 8.7_
    - _Properties implemented: 10 (tested in task 4.5)_

  - [x] 4.5 Write property test for Step_Track availability
    - **Property 10: Step_Track availability follows the state**
    - **Validates: Requirements 1.3, 1.4, 1.5, 1.6, 8.7**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: as Property 8. Oracle: the Step_Track table rewritten in the test, and a deep-equal of `WorkbookState` and `RulesState` before and after a `stepChosen` event. Asserts exactly one current Step, equal to the Step of `screenFor`.

- [x] 5. Page frame and shared parts (`src/app/parts`, `src/app/screens`)
  - [x] 5.1 Build the shared parts and the Toast
    - Create in `src/app/parts/`: `HeatButton` (marked `data-heat`, no logic), `TintedCard` (a `section` with class `tint-{tint}`), `Disclosure` (a native button with `aria-expanded` and `aria-controls`, starts collapsed), `VerdictChip` (text label plus one inline SVG shape per verdict: cross in a diamond, tick in a circle, slash in a square, bar in a triangle, empty circle), `GhostMarker` (inline SVG with `role="img"` and an `aria-label`). Create `src/app/screens/Toast.tsx` with `TOAST_TEXT`, `ToastText`, `TOAST_MS` (6000), `ToastState`, `role="status"`, one message at a time, and a timer effect keyed on the toast id.
    - Nothing is mounted in `App` yet.
    - Unit tests (jsdom, Testing Library): each part renders from literal props with classes only and no `style` attribute; `Disclosure` toggles by Enter and Space and exposes `aria-expanded`; each verdict has its own shape and its text; `GhostMarker` has its name; the Toast shows one message, a newer one replaces an older one, it clears after 6 seconds by fake timers, an older timer cannot clear a newer toast, and its text is one of `TOAST_TEXT`.
    - _Requirements: 6.3, 10.4, 10.10, 13.12, 16.2, 16.3, 16.4, 16.11, 16.12, 20.7_

  - [x] 5.2 Build the page frame (`TopBand`, `StepTrack`, `FooterCredit`, `MarkIcon`, `ScreenFrame`)
    - Create `src/app/screens/TopBand.tsx`, `StepTrack.tsx`, `FooterCredit.tsx`, `src/app/parts/MarkIcon.tsx` and `src/app/parts/ScreenFrame.tsx` as the design's "Page frame" table states. `StepTrack` reads `StepInfo[]` from `stepsFor`, puts `aria-current="step"` and text on the current entry, the text "done" on done Steps, and renders an unavailable Step as plain text with no button. It also renders the text "Step {n} of 3: {name}" for the current Step, which `layout.css` shows only at Phone_Width (task 19.1). `TopBand` takes an optional `runSample` prop for the Run_Sample_Button, wired in task 7.3. `FooterCredit` holds the fixed text of Requirement 1, criterion 7 and no link, image or script. `ScreenFrame` sets `document.title` to "Coldspot: {Screen name}" from a fixed table, wraps content in `<main>`, moves focus to the Screen heading when the Screen changes (not on first load), and holds the error boundary with the fixed text "Something went wrong showing this screen. Open the sheet again." and the button "Back to the start", which writes one `safeLog` record.
    - Nothing is mounted in `App` yet. The `MarkIcon` path check against `public/favicon.svg` is task 20.1, once the owner's file is there.
    - Unit tests: the three Step names in order; `aria-current="step"`; "done"; an unavailable Step has no button; choosing an available Step calls `onStep`; the Footer_Credit text exactly, with no link or image; the document title for each Screen from fixed text; focus moves on a Screen change and not on first render; the error boundary shows its fixed text and logs category and code only.
    - Note (task 6.4 found it): `ScreenFrame` does not move focus when the Screen becomes `loading`, because the Landing heading stays the same. The Screen that ends the load takes the focus. `ScreenFrame` also keeps the Landing and Loading Screens under one boundary key, so a focused control is not remounted when the load starts. `App` gives the bridge Screens one key (`boundaryKey`), so rule drafts survive a rejected replacement open.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.7, 15.2, 16.12, 16.13, 17.8_

- [x] 6. Step 1: Landing and Drop_Zone
  - [x] 6.1 Add the Site_Config and the Hero_Sample id (`src/app/guided/siteConfig.ts`, `src/samples/manifest.ts`)
    - Create `siteConfig.ts` with `SiteConfig`, `SITE_CONFIG` (both values empty), `OG_IMAGE_URL` and `judgeLinks(config)`, which returns an entry only for a value that starts with `https://` and parses with `new URL`. Add `HERO_SAMPLE_ID: SampleId = 'commission-ai-built'` to `src/samples/manifest.ts` and change nothing else there.
    - Unit tests: `judgeLinks` for empty, `http://`, a bad address, one good value and two good values; `HERO_SAMPLE_ID` is in `SAMPLE_WORKBOOKS`; the existing manifest tests stay unchanged.
    - _Requirements: 2.7, 2.8, 18.6_

  - [x] 6.2 Rewrite the Drop_Zone and add the sample exclusion (`src/app/DropZone.tsx`, `src/app/SampleList.tsx`)
    - Rewrite `DropZone` with props `{ onOpen, disabled, busyText, variant? }`: the empty text "Drop an .xlsx or .xlsm file here, or choose one", a visible "Choose a file" button that opens the file picker, the text "Up to 10 MiB. One file at a time.", a drag-over state with the text "Drop to open" kept steady by a `dragenter` minus `dragleave` counter, a drag whose `dataTransfer.types` lacks `Files` ignored, `busyText` in a `role="status"` node, and class changes only. It passes `File[]` unchanged to `onOpen`. Add the optional prop `exclude?: SampleId` to `SampleList` and change nothing else in it.
    - The old `App` still mounts `DropZone`. Read every test that renders it (`App.test.tsx`, `importPanel.test.tsx`, `app.round1.test.tsx` and any other). For each case that fails because it asserts the old Drop_Zone text or markup, name the case in the task note, say why the arrangement is gone, and add the new test of the same behaviour. A case that still passes is left alone. IF a case fails whose behaviour is meant to stay (files passed unchanged, checks kept in the service), THEN stop and report it.
    - Unit tests: empty text and button; drag-over text and class on a drag with files; no change for a drag with no file; the state stays steady over child elements; return to empty on leave and on drop; files passed unchanged; disabled with "Reading your sheet" and "Opening the sample" in a status node; no `style` attribute; `SampleList` leaves out the excluded id, and its existing tests stay unchanged.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 2.6_

  - [x] 6.3 Build the Landing (`src/app/screens/Landing.tsx`)
    - Compose, in the order of Requirement 2, criterion 1: the headline, the audience line, the "What a check finds" `TintedCard` with its four lines and two closing lines, the `DropZone`, the "Other sample sheets" `Disclosure` with `SampleList` and `exclude={HERO_SAMPLE_ID}`, the Judge_Links from `judgeLinks(SITE_CONFIG)` with `target="_blank"` and `rel="noopener noreferrer"`, and the privacy line. The Top_Band and Footer_Credit come from `App` (task 6.4). Props are plain data, as the design's "Step 1" table gives them, with `problem` shown in task 7.1.
    - Unit tests: the order of parts; every fixed sentence by exact text; the disclosure starts collapsed and lists every sample except the Hero_Sample with its label and description; no Judge_Link with the empty config, one or two with good values, each with `rel="noopener noreferrer"`; no text that says a sheet is correct, safe or proven.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11_

  - [x] 6.4 Mount the guided frame in `App` with a temporary bridge for the Screens not yet built
    - Rewrite `src/app/App.tsx`: keep the `createService` prop, hold `useWorkbookService`, `useRules` and `navReducer`, render the `TopBand` with `stepsFor`, the current Screen from `screenFor` inside `ScreenFrame`, and the `FooterCredit`. Add a page-level `drop` and `dragover` handler that calls `preventDefault` for drops outside the Drop_Zone. Add the nav effect that moves the view to `{ step: 2, fix: null }` when a file or a sample from the list loads with a Formula_Cell, and to `{ step: 1 }` on a rejection.
    - The Landing and the Loading state are the new Screens here. For each Screen that a later task builds (Say_Screen, Fix_Screen, Checking_Screen, Overview, Results_View, Finding_Detail, All_Clear_State), `App` renders a temporary bridge, `src/app/LegacyBody.tsx`, that holds the spec 1 and spec 2 page body as it is today (`WorkbookSummary`, `RulesPanel` and `FindingsPanel`), so every behaviour stays reachable. Each later Screen task removes its Screen from the bridge, and task 17.1 deletes the bridge. `RulesPanel.tsx`, `RuleEditor.tsx`, `RuleResultView.tsx` and `WorkbookSummary.tsx` stay on disk.
    - Old tests: read `App.test.tsx`, `app.round1.test.tsx`, `rules.pr53.test.tsx`, `findingsBanner.test.tsx`, the `App`-based cases of `importPanel.test.tsx` and the "RulesPanel in the App" case of `RulesPanel.test.tsx`. For each case that fails or no longer means anything because it asserts the old page arrangement (for example one `h1` and the `RulesPanel` in one column on first load), write in the task note the case name, why the arrangement is gone, and the new test of the same behaviour, and add that test. A case that still passes is left alone. IF a case fails whose behaviour is meant to stay, THEN stop and report it. No test is deleted or loosened to pass.
    - Unit tests (`App` with the `createService` prop and spec 1's fakes): the app starts on the Landing; the Top_Band, Step_Track and Footer_Credit on every Screen; a drop outside the zone does nothing; a file that loads with formulas moves to Step 2 (the bridge for now); a reload (fresh mount) starts on the Landing with no workbook and no Rule.
    - Changed existing tests (task 6.4 note): `App.test.tsx`, two cases, because the page now opens on the Landing with one different `h1` and the sample list sits in a collapsed disclosure; `RulesPanel.test.tsx`, "RulesPanel in the App", because the rules panel appears only after a load; `app.round1.test.tsx`, the partial-load entry case, because the app starts on the Landing and the file is dropped on the new Drop_Zone; `e2e/sample-and-responsiveness` lines 132 and 167, which open the sample disclosure first (`openSampleDisclosure`); `e2e/lockdown` `expectOnlyBanner`, which allows `BRIDGE_BODY_LINES` until task 7.1. Each keeps its original behavioural assertions. New tests of the same behaviour are in `App.guided.test.tsx`. Review round 1 added `App.round2.test.tsx` (partial first load stays visible, drafts survive a rejected replacement open, page-wide drop prevention, drag-over Tint).
    - _Requirements: 1.1, 1.6, 1.7, 1.8, 1.10, 3.6, 5.7, 20.5_

- [x] 7. Step 1: File problems and the Guided_Run
  - [x] 7.1 Show File_Problems on the Landing (`src/app/guided/problems.ts`, `src/app/screens/FileProblem.tsx`, `src/app/parts/MacrosWarning.tsx`)
    - Create `problemFor(rejection | failure | 'no_formulas')` with an exhaustive `switch`: the text is `describeImportRejection` or `describeEngineFailure` from `src/model/rejections.ts` unchanged, and the Suggested_Fix is a fixed table with one entry per code (the two fixed sentences of Requirement 4, criteria 1 and 2, and one sentence for each code of criterion 5). The No_Formulas text is the fixed text of Requirement 4, criterion 4. Create `FileProblem` (`role="alert"`, the problem first, one `HeatButton` "Choose another file" that opens a hidden file input, `embedded` drops the Heat_Button) and `MacrosWarning` (spec 1's macros notice text plus "Results cover the formulas only.", no alert role). Show the File_Problem on the Landing and wire it in `App`.
    - Old tests: `findingsBanner.test.tsx` and other cases that assert the old `MessageBanner` placement follow the rule of task 6.4: name, reason, new test, or stop.
    - Unit tests: each of the four File_Problems with a rejection or a loaded workbook made by the test; the alert role; the one Heat_Button; a rejection keeps the loaded workbook, its Rules and its results; the problem goes away when the next open starts; a workbook with macros loads and warns; a workbook with no formulas stays loaded, shows the No_Formulas problem and locks Step 2; an Engine_Failure shows the Landing with spec 1's text and no workbook.
    - _Requirements: 1.11, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8_
    - _Properties implemented: 20 (tested in task 7.2)_
    - Where each File_Problem shows (task 7.1 note): on the Landing for a rejection with no workbook loaded, an Engine_Failure and a loaded workbook with no Formula_Cell. A rejection while a workbook stays loaded (criterion 7) shows the same `FileProblem`, embedded (no second button, the Drop_Zone is the picker), inside the temporary bridge, so the rule drafts of the PR #89 fixes survive (`App.round2.test.tsx`, `App.round3.test.tsx`, unchanged). The Say_Screen and Overview tasks move that case. The Macros_Warning shows in the bridge until those Screens exist.
    - Changed existing tests (task 7.1 note, rule of task 6.4). Each keeps its behavioural assertions and carries a comment naming the task and requirement. `findingsBanner.test.tsx` is unchanged: it renders `MessageBanner` and `FindingsPanel` directly, `MessageBanner.tsx` stays on disk, and every case passes.
      - `App.test.tsx`, "a bad file keeps the previous workbook and shows its message": the old `message-banner` test id and `data-kind` are gone; the File_Problem is a `role="alert"` whose text is spec 1's text then the fixed fix (Req 4.1, 4.2, 4.6). The kept workbook and Findings assertions are unchanged.
      - `App.test.tsx`, "an engine failure empties the screen and shows the failure message": same change of the banner to the alert, read from `.file-problem-text`, with the fix "Choose the file again." added (Req 4.5, 4.6). The empty screen, the console record and the other assertions are unchanged.
      - `App.guided.test.tsx`, "a file with no formula goes back to Step 1": waits for the No_Formulas alert instead of the workbook summary, because the Landing has no summary (Req 4.4, 4.6). The title assertion is unchanged.
      - `App.guided.test.tsx`, "a rejected file goes to Step 1 and shows the rejection": waits for the alert instead of `message-banner` (Req 4.6).
      - `app.round1.test.tsx`, "no pass wording anywhere in the mounted app": fix round 1 restored the clean-load scan. The first file now has a formula (`old.xlsx`), so the scan covers a loaded workbook with its summary and Findings, and the last step waits for the `notes.txt` rejection's own text instead of any alert. The No_Formulas scan is a separate case in the same file (Req 4.4, 4.6). The wording scans are unchanged.
      - Fix round 1 (PR #90 review): a no-formula workbook shows its Macros_Warning and Findings under the File_Problem on the Landing (Req 4.3, 4.4, spec 1 14.1); on a File_Problem the Top_Band's "Run the sample" is a plain button and the problem's "Choose another file" keeps the one Heat_Button (Req 16.3), counted over the whole document; the picker tests spy on the input the button clicks; the Guided_Run clears its pending start when the Hero_Sample loads with no Rules (`useGuidedRun.noRules.test.tsx`); the data-stays-in-browser panel test requires the Rules region on the clean path.
      - `src/security/rulesDataStaysInBrowser.panel.property.test.tsx`, fault case: waits for the alert, which holds spec 1's failure text, instead of the bare text, and reads no Rules region when the Landing shows (Req 4.5, 4.6). The no-leak checks on every sink and on the console record are unchanged.
      - `e2e/lockdown.spec.ts`: `expectOnlyBanner` and `BRIDGE_BODY_LINES` are replaced by `expectOnlyProblem`. It still demands exactly one visible alert with the exact text, that line once on the page, every other line equal to the Landing before the open (now with the alert paragraph and "Choose another file" inserted above the Drop_Zone), and no marker, API name or code (Req 4.1, 4.5, 4.6). The lockdown checks are not weakened.
      - `e2e/sample-and-responsiveness.spec.ts`, the 404 case: reads the alert paragraph (text then fix) instead of `message-banner` (Req 4.5, 4.6). The request and retry assertions are unchanged.
    - New tests: `FileProblem.test.tsx`, `Landing.problem.test.tsx`, `problems.test.ts` and `App.problems.test.tsx` (the four File_Problems in the App, the problem going away on the next open, the picker, the Macros_Warning).

  - [x] 7.2 Write property test for File_Problem text
    - **Property 20: A File_Problem shows spec 1's text and a fix**
    - **Validates: Requirements 4.5, 4.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: every rejection code and failure code with marker strings in file names and sizes. Oracle: `describeImportRejection` and `describeEngineFailure`, a non-empty `fix`, and a check that no marker appears in the `fix` text.

  - [x] 7.3 Implement the Guided_Run and the Run_Sample_Button (`src/app/guided/useGuidedRun.ts`)
    - Create `useGuidedRun` as the design's "Run (the Guided_Run)" states: `run()` refuses while loading or while a Check runs, calls `openSample(HERO_SAMPLE_ID)`, records a pending start in a ref, sets the view to `{ step: 3, view: 'overview' }`, and calls `rules.start()` once when the model differs from the prior one, `sampleId` is the Hero_Sample, the rules store holds that model and at least one Rule exists. A rejection, partial load, engine failure or another open clears the pending start. It never calls `runCheck`. Pass `runSample` to the `TopBand` on the Landing, disabled while loading or checking. Until task 12.1 the Checking_Screen and Overview are the bridge.
    - Unit tests (host component with spec 1 and spec 2 fakes): the button is disabled while loading or checking; the start fires once, after the rules store holds the new workbook; a rejection, a partial load and an engine failure start no Check; only the sample request is made through the fake fetch; no Check starts on a load from the sample list, an add or a change.
    - _Requirements: 2.5, 5.1, 5.2, 5.3, 5.5, 5.6, 5.9_
    - _Properties implemented: 21 (tested in task 7.4)_

  - [x] 7.4 Write property test for the Guided_Run
    - **Property 21: A Guided_Run gives the Check you would start by hand**
    - **Validates: Requirements 5.1, 5.2, 5.5, 5.10**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: `arbSheetFunction` behind `FakeScenarioPort`, with a fake `WorkbookService` that loads or fails on request. Oracle: the Rule_Results of a Check started by hand on the same loaded workbook and rules, and a count of `runCheck` calls (0 on a failed open, else 1).

- [ ] 8. Checkpoint - Step 1
  - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test`, `build` and `test:e2e`. List every old test case replaced so far, with its new test.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Step 2: Say_Screen, Rule_Templates and the phone picker
  - [x] 9.1 Define the Rule_Templates (`src/app/guided/templates.ts`)
    - Create `TemplateId` and `TemplateDef` for the five templates in the order of Requirement 6, criteria 2 and 3 (Unchanged_Rule with the Offsetting_Pair_Pattern, Direction_Rule, Bounds_Rule, then Totals_Rule and Unchanged_Rule with the Resort_Pattern): the sentence as an ordered list of `{ text } | { slot }` parts matching spec 2 Requirement 2, criteria 2 to 6, the slot roles and example placeholders, the Probe_Range lines, the `money` value (true for the offsetting template, false for the direction, bounds and resort templates, and no `money` key at all for the generic totals template, Requirement 11, criterion 1), and a pure builder from slot text to `RuleSpec` that copies `money` only into an `offsettingPair` spec. The built `totals` spec has no `money` key. Pure, no React. `RuleEditor.tsx` is not edited (design open question 3).
    - Unit tests: the five ids in order; each sentence's words; a built `direction`, `bounds` or `resort` spec has no `money` key; the offsetting spec has `money: true`; the generic totals template has no `money` key and the built totals spec has no `money` key (asserted with `'money' in value` being false for both, not with a check for false or undefined); the builder output for the `RuleEditor.test.tsx` cases of fields by kind.
    - _Requirements: 6.2, 6.3, 6.4, 6.6, 11.1_
    - _Properties implemented: 19 (tested in task 9.2)_

  - [x] 9.2 Write property test for the template sentence
    - **Property 19: The template sentence is the spec 2 sentence**
    - **Validates: Requirements 6.4, 6.7, 6.8, 11.1**
    - Property-based test: Kiro runs property-based tests only in the IDE. Add `arbTemplateDef` to `src/testing/`. Generator: each template with random cell addresses, sheet names and numbers. Oracle: spec 2's `ruleSentence` on the `RuleSpec` that `validateBinding` resolves, and the template table of spec 2 criteria 2.2 to 2.6 rewritten in the test. Also asserts the `money` key rule of the built spec.

  - [x] 9.3 Build the slot parts, `RuleTemplate` and `TemplatePicker`
    - Create `src/app/parts/CellSlot.tsx` (text input with the role as `aria-label`, example placeholder, a sheet `select` when the workbook has more than one sheet, `aria-invalid` and `aria-describedby` props), `src/app/parts/RangeFields.tsx` (the line "Try values for {cell} from [min] to [max] in steps of [step]." or "Try refund amounts from [min] to [max] in steps of [step].", three required numeric fields, no default), `src/app/screens/RuleTemplate.tsx` (slots in sentence order, the live `ruleSentence` once every slot holds text and the draft binds, `data-shown` from a prop, slot text held in its own state and kept while hidden) and `src/app/parts/TemplatePicker.tsx` (a `fieldset` with the legend "Kind of rule" and one native radio per option, calling `onShow` only).
    - Unit tests: accessible names by role; placeholders; the sheet select only with several sheets; no default Probe_Range value (re-covers the `RuleEditor.test.tsx` case); focus order follows the slot order by `userEvent.tab`; the live sentence appears once filled and binds; `data-shown` follows the prop; text typed in a card stays after it is hidden and shown again; the picker lists the options it is given and calls `onShow` only.
    - _Requirements: 6.4, 6.5, 6.6, 6.7, 6.14, 15.10_

  - [x] 9.4 Build the Say_Screen and mount it (`src/app/screens/SayScreen.tsx`)
    - Compose the heading "Say what should hold", the `MacrosWarning` when present, the list of Rules (Rule_Sentence when the binding resolves, else the rule's own text; a `VerdictChip` from `buildRuleView`; "Change" and "Remove"), the first three `RuleTemplate` cards, the "More kinds of rule" `Disclosure` that adds the other two cards, the `TemplatePicker` above the cards (three choices, five while "More kinds of rule" is open), the view state `shown` (default the first template, or the draft's template on return from the Fix_Screen, back to the first kind when the panel closes while an extra kind is shown), and the `HeatButton` "Check rules" when at least one Rule exists and no Check runs. "Add rule" runs `validateBinding(spec, buildCellIndex(model))`: a pass calls `add` (or `change` when editing), clears the template and shows the Toast "Rule added"; a fail dispatches `fixNeeded` with the typed draft. "Check rules" calls `rules.start()` and dispatches `stepChosen` 3. In `App`, take the Say_Screen out of the bridge.
    - Old tests: the `rules.pr53.test.tsx`, `RulesPanel.test.tsx` and other App-level cases that drove the bridge's `RulesPanel` for adding, changing, removing and checking follow the rule of task 6.4: name, reason, new test, or stop. Name the old `RuleEditor.test.tsx` and `RulesPanel` cases each new test re-covers (fields by kind, add disabled with no workbook, change and remove, no Check button without rules, one Check per press, rule order).
    - Unit tests: the heading and order of parts; Bundled_Rules listed with "Not checked yet" after a sample from the list loads, and no Check started; "Check rules" only with a Rule and no Check; "Change" and "Remove" for bundled and added rules; a passing add shows the Toast and clears the template; a failing add adds nothing and keeps the text; all five cards in the DOM with exactly one `data-shown="true"`; choosing a radio changes `data-shown` and no Rule, no slot text and no `NavState`; closing the panel while an extra kind is shown returns to the first kind; at most one `data-heat` button.
    - _Requirements: 4.3, 6.1, 6.2, 6.3, 6.9, 6.10, 6.11, 6.13, 1.8, 15.9, 15.10, 16.3_
    - Task 9.4 note. How the Say_Screen is mounted: `App` renders it inside the bridge (`LegacyBody` with its `say` prop) for Step 2, and keeps the Drop_Zone and sample list above it, so a workbook can still be replaced from Step 2 and a rejected or partial replacement open keeps the typed drafts (PR #53, PR #89: the Say_Screen sits at a fixed position, keyed by the workbook model). The RulesPanel stays in the bridge for every later Screen. The summary and Findings stay below the Say_Screen until task 14 (Sheet notes). Not built here: the Fix_Screen (task 10.3). Until it exists, a draft whose binding fails is kept as a rule on the Say_Screen, as the retired editor did (`SayScreen` calls `onFix`, `App` answers true after adding or changing the rule from the typed text), so it shows "Needs a fix" after a Check. `fixNeeded` is not dispatched yet. Task 10.3 replaces `keepFailedDraft` in `App`.
    - Changed existing tests (task 9.4 note, rule of task 6.4). Each keeps what it protects and carries a comment naming the task and requirement.
      - `RulesPanel.test.tsx`, "RulesPanel in the App ... runs a Check only on the button": the empty list replaces the text "There are no rules to check." and the rule is typed into the "Never goes down" card instead of the old editor's labelled fields (Req 6.1, 6.9, 6.11, 6.13). The no Check from a load or an add, the Check only on the button, and the result in the Rules panel and not the Findings panel are unchanged. New tests: `SayScreen.test.tsx` (Check rules only with a Rule and no Check, once per press) and `App.say.test.tsx`.
      - `App.round2.test.tsx`, "finding 2: keeps text typed into a rule field", and `App.round3.test.tsx`, "finding 1: keeps the same editor and its text through reject then partial load": the draft is the text of the "Never goes down" card, found by its group name, instead of the retired "New rule" form (Req 6.2, 6.14). The rejection, the partial retry, the same mounted element and the kept text are unchanged.
      - `App.guided.test.tsx`, "a file that loads with a formula moves to Step 2": the heading "Say what should hold" and three visible "Add rule" buttons (the other two cards are in the collapsed panel) replace the one "Add rule" button (Req 6.1, 6.2). The title assertion is unchanged.
      - `src/security/rulesDataStaysInBrowser.panel.property.test.tsx`: rules are typed into the Say_Screen card. The workbook has one sheet, so the "missing sheet" rule is made by typing the marker text `{sheet}_missing` into the Input cell, which is no address, so it shows Not run with that text (Req 6.2, 6.9, 6.10). Every no-leak check on the sinks and the console, the rule items and the fault case are unchanged.
    - PR #91 fix round 1 (task 9.4 and 9.5 follow-up). The unknown-sheet reason is covered again in the same file: a second case adds a Direction spec whose Input cell is on `${sheet}_missing` through `rules.add` in a host that mounts the bridge's `RulesPanel`, runs the same Check with the same sinks and console spies, and asserts Not run, the sheet named, and no leak (the Say_Screen card lists only real sheets, so it cannot name a missing one). A Change on a rule with several input entries or row ranges keeps the entries the card does not show (`keepListEntries` in `templates.ts`, used by `SayScreen` and by the interim `keepFailedDraft` in `App`; tests `SayScreen.change.test.tsx`, `templates.keep.test.ts`; the `App` path has no test of its own because the App cannot make a multi-entry rule without a bundled sample). Removing the rule being edited ends the edit. `FakeStorage` now records named-property writes and deletes on both storages (`fakeStorage.test.ts`).
    - New tests: `templates.test.ts`, `templates.property.test.ts`, `templateParts.test.tsx`, `SayScreen.test.tsx`, `App.say.test.tsx`, `visitOnly.property.test.tsx`. Old cases re-covered: `RuleEditor.test.tsx` fields by kind and no default Probe_Range value (`templates.test.ts`, `templateParts.test.tsx`), change and remove (`SayScreen.test.tsx`, `App.say.test.tsx`); `RulesPanel` no Check button without rules, one Check per press, rule order (`SayScreen.test.tsx`). "Add disabled with no workbook" has no Say_Screen case: the Say_Screen mounts only with a loaded workbook (`App.say.test.tsx`).

  - [x] 9.5 Write property test that Rules last for the visit only
    - **Property 11: Rules last for the visit only**
    - **Validates: Requirements 1.10, 6.12**
    - Property-based test: Kiro runs property-based tests only in the IDE. Add `FakeStorage` to `src/testing/` (records writes to `localStorage`, `sessionStorage`, IndexedDB, `document.cookie`, `history.pushState`, `history.replaceState` and the location hash). Generator: `arbEventSequence` over `useRules` calls and `navReducer` events, run in a test host component with the fakes installed on `window`. Oracle: every fake recorded zero calls, and a fresh mount starts on the Landing with no workbook and no Rule.

- [x] 10. Step 2: Fix_Screen
  - [x] 10.1 Implement the Fix_Hints (`src/rules/view/fixHints.ts`)
    - Create `hintsFor(issues: BindingIssue[], names)` returning one `FixHint` (`slotId`, `hint`, `fix`) per issue in the order of `BINDING_REASON_ORDER`, from a total, distinct table over `BindingReasonCode` with the four fixed sentence pairs of Requirement 7, criteria 4 to 7 and one fixed pair for each other reason of criterion 3. The hint names the sheet, cell or text as typed; no hint holds a reason code or the words "binding", "Probe_Range" or "Scenario_Rejection"; no Suggested_Fix names a cell. A code outside the union gives "This rule needs a fix." and "Check each cell and number of the rule." and one `safeLog` record with the category `fix_hint_missing`. No DOM or React.
    - Unit tests: one case per reason code; the four exact sentence pairs; order; the guard path.
    - PR #87 fix round 1: the guard record is `logFixHintMissing` in `src/log/safeLog.ts` (one fixed record, `{ category: 'fix_hint_missing', code: 'rules_exception' }`, because `FAULT_CATEGORIES` and `LOG_CODES` are pinned by their own tests). `hintsForLogged` in `src/app/fixHintsLogged.ts` wires it, once per call, and tests read the console record. A reason that is an inherited name such as `toString` takes the same guard path. Task 10.3 calls `hintsForLogged`, not `hintsFor`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.12_
    - _Properties implemented: 16 (tested in task 10.2)_

  - [x] 10.2 Write property test for the Fix_Hints
    - **Property 16: Every binding problem gets one fixed hint and fix**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.8, 7.10, 7.13**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: every `BindingReasonCode` with random sheet names, addresses and text, and issue lists of 0 to 6 entries. Oracle: a table written in the test for the four fixed sentences, set checks for totality and distinctness over `BINDING_REASON_ORDER`, and a check that the hints of a draft with some problems fixed are the old list minus the fixed ones.

  - [x] 10.3 Build the Fix_Screen and mount it (`src/app/screens/FixScreen.tsx`)
    - Compose the heading "This rule needs a fix", the template form with the draft as typed, one Fix_Hint with its Suggested_Fix per issue linked to its slot with `aria-describedby`, `aria-invalid="true"` on each slot at fault, focus on the first slot at fault on mount, and the `HeatButton` "Add rule" enabled when no hint is left. On every edit `App` runs `validateBinding` again and recomputes the hints. A pass followed by "Add rule" adds (or changes) and returns to the Say_Screen with `shown` set to the draft's template. In `App`, take the Fix_Screen out of the bridge.
    - Unit tests: heading, hints in order, the form kept as typed; focus on the first slot at fault; `aria-invalid` and `aria-describedby`; a hint disappears when its slot is fixed; "Add rule" enabled only with no hint left; the return shows the draft's template; the Fix_Screen adds no validation of its own (a spy on `validateBinding`).
    - _Requirements: 6.10, 7.1, 7.9, 7.10, 7.12, 16.3_
    - Task 10.3 note. `App` mounts the Fix_Screen in the bridge at the Say_Screen's position and takes `keepFailedDraft` out: a failing "Add rule" (new or Change) dispatches `fixNeeded`, and `App` recomputes the hints on every edit with `issuesOfDraft` (`src/app/guided/fixCheck.ts`, spec 2's `validateBinding` on the draft, with the kept list entries of a Changed rule merged first) and `hintsForLogged`. The Fix_Screen is held through a rejected or partial open like the Say_Screen (`fixBefore`, `lastFix` in `App`). `RuleTemplate` has a fix mode (`aria-invalid`, `aria-describedby`, no sentence, no own button), `ScreenFrame` leaves the focus to the Fix_Screen, and `SayScreen` takes `justAdded` for the Toast on the return. The return shows the draft's template (text kept on Back, cleared after an add). Limit: a hint for an entry the card cannot show (a kept list entry of a Changed rule that no longer binds) has no slot to mark, so "Add rule" stays disabled until the user goes Back and removes the rule; no test covers it. A Change on a rule with several list entries cannot be made in the App without a bundled sample, so the merge is tested in `fixCheck.test.ts` and `SayScreen.change.test.tsx`, not through the App.
    - Changed existing tests (task 10.3 note, rule of task 6.4). Each keeps what it protects and carries a comment naming the task and requirement.
      - `App.say.test.tsx`, "keeps a draft whose binding fails as a rule on the Say_Screen, with no Fix_Screen yet" is now "sends a draft whose binding fails to the Fix_Screen and adds no rule": the old expectation was one rule "Rule 1" on the Say_Screen, the new one is the heading "This rule needs a fix", no rule, and still one Heat_Button (Req 6.10, 16.3). New tests: `App.fix.test.tsx`.
      - `App.say.test.tsx`, "Change puts the rule back in its card and Add rule changes it, not a second rule": the edit made the watched cell equal to the input cell, which fails the binding check and the interim path kept it. It now changes the largest value to try, which binds. Change fills the card and "Add rule" changes the rule, not a second one: unchanged (Req 6.10, 7.10). The failing Change is covered by `App.fix.test.tsx`.
      - `SayScreen.test.tsx`, "clears the card without a Toast when onFix answers true (interim before task 10.3)" is now "keeps the card and shows no Toast whatever onFix returns (task 10.3)": the old expectation was a cleared card when `onFix` answered true, the new one is the typed text kept. No Toast and no second add are unchanged (Req 6.10).
      - `src/security/rulesDataStaysInBrowser.panel.property.test.tsx`, the Rules_Panel property and its clean case: the second, marker-bearing rule (marker text typed into the Input cell, no address) used to be kept and show Not run after the Check; it now opens the Fix_Screen and adds no rule. The case reads the Fix_Screen text, goes Back to the rules, checks the one valid rule (Holds) and expects one list item, with the marker text found on the Fix_Screen instead of in a second item. Every no-leak check on the sinks, the console and the fault cases is unchanged, and the Not run result with a missing sheet named stays covered by the bridge case in the same file (Req 6.10, 7.1).
    - New tests: `FixScreen.test.tsx`, `SayScreen.return.test.tsx`, `fixCheck.test.ts`, `App.fix.test.tsx`.

- [ ] 11. Checkpoint - Step 2
  - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test`, `build` and `test:e2e`. List every old test case replaced in groups 9 and 10, with its new test.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 12. Step 3: Checking_Screen
  - [x] 12.1 Build the Checking_Screen, reduced motion and the Overview-first effect
    - Create `src/app/guided/reducedMotion.ts` (`useReducedMotion()` from `matchMedia('(prefers-reduced-motion: reduce)')` with a change listener, used only to choose markup). Create `src/app/screens/CheckingScreen.tsx`: the heading "Checking your rules", "{finished} of {total} rules", "Checking: {Rule_Sentence}" (or "Rule {id}" when the binding does not resolve), a `progress` element with `value` and `max`, "Coldspot tries up to {Probe_Budget} scenarios for each rule." with `groupThousands`, a polite live region updated once per finished rule, no Heat_Button, no stop control, and no spinner element when reduced motion is set. In `App`, take the Checking_Screen out of the bridge, and add the Overview-first effect of the design: remember the running check id and workbook key in refs, and dispatch `checkEnded` once when the Check ends on the same workbook key.
    - Old tests: the `RulesPanel` cases for progress text and no stop control are re-covered here; any App-level case that fails follows the rule of task 6.4.
    - Unit tests: each fixed text; `progress` attributes; the live region changes at most once per finished rule; no `data-heat` button and no stop control; no spinner with a fake `matchMedia` that reports reduce; no Rule_Result of an earlier Check is shown while a Check runs; choosing Step 1 or 2 during a Check does not stop it; the effect dispatches `checkEnded` once per id, also under React StrictMode, and not for a Check dropped by a workbook replacement (design open question 4).
    - _Requirements: 6.13, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 5.3, 5.4, 16.9_
    - Task 12.1 note. `App` mounts `CheckingScreen` in place of the bridge when `screenFor` names `checking` (no Heat_Button, no other button, no Drop_Zone, no old Rules panel), with the running line made by `validateBinding` and `buildRuleView` (null result, so no earlier result can show) and "Rule {id}" when the binding does not resolve. The Overview-first effect keeps `{ id, workbookKey }` in a ref while `rules.check` runs, and when the Check is gone dispatches `checkEnded` once, only if the remembered key still equals both `rules.workbookKey` and the live model (a replaced workbook can end the Check before the rules store sees `workbookChanged`). The ref is cleared on the first run, so StrictMode adds no second dispatch. Until group 13 the Screen after a Check is whatever `screenFor` names (`overview` or `all_clear`), rendered by the `LegacyBody` bridge, so `App.checking.test.tsx` reads the document title for it. The spinner pulses its opacity at 200 ms, because the CSS scan allows no animation above 200 ms; it is behind `prefers-reduced-motion: no-preference` and absent from the markup under Reduced_Motion. Limits: jsdom with a fake `matchMedia`; no browser test of motion or of the painted `progress` yet (group 28).
    - Changed existing tests: none. No App-level case failed, so the rule of task 6.4 was not needed.
    - New tests: `reducedMotion.test.tsx`, `CheckingScreen.test.tsx`, `App.checking.test.tsx`.

- [x] 13. Step 3: Overview, Workbook_Map and the ghost
  - [x] 13.1 Implement the Testable_Count (`src/rules/view/testableCount.ts`)
    - Create `Pair`, `SheetCount`, `TestableCount` and `testableCount(model, findings)` as the design's "Testable_Count" states: `n` counts cells with `kind === 'formula'` (an array formula once, as its anchor), hidden sheets included in model order, `t = n` minus the formula cells with at least one `cannotTest` Finding by sheet and address, other Finding kinds do not lower `t`, and `total` is the sum over sheets. Read the `CellRef` fields and the key helper in `src/rules/cellIndex.ts` first and key cells the same way (design open question 2 of part 3). No DOM or React.
    - Unit tests: a model with constants, a marked formula, a formula with two marks, an array formula and a hidden sheet; a sheet name that differs only in case; an error-value Finding does not lower `t`.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_
    - _Properties implemented: 6 (task 13.2), 7 (task 13.3)_

  - [x] 13.2 Write property test for the Testable_Count sums
    - **Property 6: Testable_Count adds up and matches a separate count**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.6, 9.7, 9.12, 9.13**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: models with constants, formulas, empties, array ranges, hidden sheets and sheet names that differ only in case, with Findings of every kind on random cells (including cells with several marks). Oracle: a counter written in the test with its own sheet-and-address string key.

  - [x] 13.3 Write property test that marks only lower the count
    - **Property 7: Marks only lower the testable number**
    - **Validates: Requirements 9.2, 9.3, 9.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: as Property 6 plus one extra Finding. Oracle: the two counts before and after. A cannot-test Finding on a Formula_Cell leaves `n` unchanged and does not raise `t`; a Finding of any other kind changes neither.

  - [x] 13.4 Implement the Why_Line and the result groups (`src/rules/view/whyLine.ts`, `src/rules/view/resultGroups.ts`)
    - Create `whyLine(rule, result, binding, fmt)` with one fixed template per kind (Requirement 13, criterion 2), figures written through the `show` rule of task 1.6 with `isMoney(rule.spec)`, and the refund names "pay before the refund" and "pay after the refund and rebooking" from one constant pair for every `offsettingPair` rule. Create `resultGroups(entries)` returning `ResultGroupView[]` in the order Broken, Holds, Can't test, Needs a fix (Not_Run), each rule in exactly one group, empty groups left out, and the Findings list read only. Both are placed here because the Overview's rule rows and summary line need them first; the Results_View reuses them. No DOM or React.
    - Unit tests: one Why_Line per kind and the not-calculable Totals form; the refund names; no text holds "should pay"; group order, counts and empty groups left out; a "not checked yet" rule is in no group.
    - _Requirements: 10.2, 10.5, 11.10, 11.11, 12.2, 13.2_
    - _Properties implemented: 17 (tested in task 13.5)_

  - [x] 13.5 Write property test for the result groups
    - **Property 17: Each rule is in exactly one result group**
    - **Validates: Requirements 12.2, 12.15, 12.16**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: `arbRuleEntries` with results of any status or none, and a deep-frozen Findings list. Oracle: a bucket count written in the test, the group order, the counts summing to the number of rules with a status, and a deep-equal of the frozen Findings.

  - [x] 13.6 Implement the map model (`src/rules/view/mapTiles.ts`)
    - Create `TileClass`, `TILE_LIMIT` (2500), `MapTileView`, `MapSheet`, `MapView` and `mapView(model, findings, entries, count)` as the design's "Workbook map model" states: positions shifted to the used range, no tile for an empty cell, the class by first match (broken, input, cannotTest, testable, typed) with bindings from `validateBinding(spec, buildCellIndex(model))`, `cells` mode up to `TILE_LIMIT` and `blocks` mode above it as a grid of at most 50 by 50 blocks, each block `blockRows` rows by `blockCols` columns with `blockRows = ceil(rows / min(rows, 50))` and `blockCols = ceil(cols / min(cols, 50))`, the block holding a broken cell marked and named by its `range`, the per-sheet `summary` "{sheet}: {n} formula cells, {t} can be tested, {r} cells used by rules", and `broken` in Rule order. No DOM or React.
    - Unit tests: a small sheet with one cell of each class; an unresolved binding contributes no input and no broken cell; a hidden sheet; a large sparse sheet in blocks mode with the broken block named.
    - _Requirements: 10.6, 10.7, 10.9, 10.10, 10.12, 10.13, 10.14_
    - _Properties implemented: 12 (task 13.7), 13 (task 13.8)_

  - [x] 13.7 Write property test for map tiles and the ghost
    - **Property 12: Every non-empty cell has one tile with one class, and the ghost marks the broken cells**
    - **Validates: Requirements 10.7, 10.9, 10.10, 10.18, 10.19**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: models of up to 2,500 cells with constants, formulas, empties and array ranges, rules of all four kinds whose bindings resolve or do not, and results of every status. Oracle: a classifier written in the test as a function of one cell and the sets of marked, input and broken cells, and per-class counts made separately. Shrinks to the smallest sheet.

  - [x] 13.8 Write property test for blocks mode
    - **Property 13: A large sheet is drawn as blocks that still hold the broken cell**
    - **Validates: Requirements 10.13**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: sparse models with a few cells far apart (used ranges from 2,501 to 200,000 cells) and a Broken rule on a random cell. Oracle: the block of a cell recomputed in the test from `blockRows` and `blockCols` of the grid capped at 50 by 50 blocks, and the class rule of Property 12 applied over the block. Fixed cases, beside the generated ones: a populated 1 by 10,000 sheet (`blockRows` 1, `blockCols` 200, 50 blocks) and a populated 10,000 by 1 sheet (`blockRows` 200, `blockCols` 1, 50 blocks), each with a Broken cell in the first, a middle and the last position, asserting at most 2,500 blocks, the ghost on the broken block and the cell still listed in `broken`. Asserts at most 2,500 blocks, each non-empty cell in one block, the ghost on the broken block, its `range` text, and the cell still listed in `broken`. Runs on the model only.

  - [x] 13.9 Build the Workbook_Map and the Map_Key (`WorkbookMap.tsx`, `parts/MapKey.tsx`, `parts/tileShapes.ts`)
    - Create one scroll frame per sheet (`tabIndex=0`, an `aria-label`), one inline `<svg>` with a `viewBox` from the grid size and a `<rect>` per tile positioned by `x`, `y`, `width` and `height` attributes and class `tile tile-{cls}`, the `GhostMarker` at a broken tile, a broken tile as `<g role="button" tabindex="0">` named "Open details for {Cell_Label}" that opens the Finding_Detail on Enter, Space and click, the other tiles `aria-hidden`, the per-sheet text summary, the "(hidden)" mark, and the "Broken: {Cell_Label}" list under the map. `MapKey` lists the five classes in order with the shapes of one shared `TILE_SHAPES` constant and holds the `<defs>` with the `<pattern>` elements, referenced only by same-document fragments. No `xmlns` attribute. Add the tile fills and patterns to `screens.css`.
    - Unit tests: one `rect` per tile with attributes and no `style`; the broken tile's role, name and keyboard handler; other tiles hidden from assistive technology; the summary text; the Map_Key order and names; the "Broken:" list; the scroll frame is focusable and named.
    - _Requirements: 10.6, 10.8, 10.10, 10.11, 10.12, 15.8, 16.11, 16.12_

  - [x] 13.10 Build the Overview and mount it (`src/app/screens/Overview.tsx`, `src/app/parts/ViewSwitch.tsx`)
    - Create `ViewSwitch` (buttons "Overview" and "Findings", `aria-current="true"` and text on the current one). Compose the Overview in the order of Requirement 10, criterion 1: the `MacrosWarning`, the summary line "Broken: {b}. Holds: {h}. Can't test: {c}. Needs a fix: {x}." from `resultGroups`, the `ViewSwitch`, the Testable_Count lines of Requirement 9, criteria 9 to 11 (singular forms, `groupThousands`), the `WorkbookMap` with the `MapKey`, the rule list (Rule_Sentence, `VerdictChip`, "Holds, {N} scenarios tried", the Why_Line and Cell_Label with the ghost and "See the details" for a Broken rule, "Not checked: {Cell_Label} cannot be tested." for Can't test, "Fix this rule" for Not_Run), the honesty line, and the `HeatButton` "See why it breaks" (first Broken rule) or "Open the findings". In `App`, take the Overview out of the bridge. The All_Clear top is task 17.1.
    - Old tests: the `RuleResultView.test.tsx` and `RulesPanel` cases for statuses, no claim of a pass and "Holds shows its tried count" are re-covered here; any App-level case that fails follows the rule of task 6.4.
    - Unit tests: the order of parts; the summary counts; each Testable_Count line with singular and plural; each rule row form; the View_Switch changes the Screen and nothing else; the Heat_Button choice; at most one `data-heat` button; the Overview shows first after a Check ends.
    - _Requirements: 9.9, 9.10, 9.11, 10.1, 10.2, 10.3, 10.4, 10.5, 10.15, 10.16, 10.17, 4.3, 16.3_
    - Task 13.9 and 13.10 note. `App` renders the `Overview` (with `WorkbookMap` and `MapKey`) in place of the bridge when `screenFor` names `overview` or `all_clear`, built from the model, Findings and Rules the page holds, with no worker call, and no Rules of the previous workbook while the rules store is syncing. "Fix this rule" opens the Say_Screen with the rule's own values (`slotsFromSpec`, `editing`). The View_Switch "Findings" and the Heat_Button "Open the findings" go to the `findings` Screen, and "See the details", "See why it breaks" and a Broken tile go to `detail`; until tasks 14.2 and 16.7 the bridge renders both. The Step 3 button and "Add a rule" go through `stepChosen`. Limits: jsdom only; no browser test of the painted map or patterns (group 28). The ghost on a map tile is the `GhostMarker` nested in the map svg at the tile's top left; its size is the 20 by 18 token size, which is larger than the 14 unit tile, and `.ghost-tile .ghost-icon` matches no element of the current `GhostMarker` markup (the task's scan only reads the CSS). Report for the owner's eye check.
    - Changed existing tests (rule of task 6.4; each is an App-level case that drove the bridge after a Check, and each keeps what it protects):
      - `App.say.test.tsx`, "adds a passing rule with the Toast, then Check rules starts one Check and leaves the Say_Screen": the last line `findByText('Holds')` is now `findByText(/^Holds, [\d,]+ scenarios? tried$/)` (Requirements 10.4, 10.5).
      - `RulesPanel.test.tsx`, "runs a Check only on the button and shows the result in the Rules panel, not the Findings panel": the result is found as "Holds, N scenarios tried" inside `.overview-rules` instead of in the Rules region; the wait for the "Check rules" button is the Overview title; the no-finding-row check stays and the "no-findings" text check becomes "no such element", since the Overview mounts no Findings panel (Requirement 10.1). Only this one App-level case of that file changed; the file's component cases are unchanged.
      - `App.problems.test.tsx`, "asks for the Hero_Sample only, disables the button while it opens, and starts one Check": the wait for the "Workbook summary" region becomes waits on the document title (Checking, then Overview or All clear); the run-request, "Not checked yet" and `sources` assertions are unchanged.
      - `App.problems.test.tsx`, "a rejected file after a Guided_Run keeps the workbook, its Rules and their results": waits for the Overview; reads the statuses from the Overview chips; goes to Step 1 for the drop (the Overview has no Drop_Zone); after the rejection the workbook summary stays, and the Rules region (bridge) holds every earlier status and no "Not checked yet". Old check: the region text equal before and after. Limit: statuses are compared, not the whole text, because the two views write them differently.
      - `rulesDataStaysInBrowser.panel.property.test.tsx` (Property 31, `runPanelCase`): on the clean path the wait is the Overview title instead of the "Check rules" button, and the items come from `.overview-rules` (status read as the chip's first word) instead of the Rules region. The no-leak oracle and the item expectations are unchanged.
    - New tests: `WorkbookMap.test.tsx` (with `MapKey`), `Overview.test.tsx` (with `ViewSwitch`), `App.overview.test.tsx`.

  - [x] 13.11 Style the heat button and ghost markers (`src/app/styles/screens.css`)
    - Added after PR #85 (Codex finding 2): `HeatButton` and `GhostMarker` (task 5.1) emit the classes `heat-button`, `ghost-tile` and `ghost-inline`, and no stylesheet has a rule for any of them, so the heat button looks like an ordinary button and a ghost with no size rule draws at the browser default of 320 by 320. Serves Requirement 16, criterion 3 (the Heat_Button is the one strongest-coloured button), Requirement 10, criterion 10 (the Ghost_Marker on the Map_Tile) and Requirement 13, criterion 1 (the Ghost_Marker beside the Cell_Label), with criteria 16.1, 16.5, 16.6 and 16.11 for tokens, contrast, focus ring and no `style` attribute. Design: "Shared pieces (`parts/`)", the `HeatButton` and `GhostMarker` rows, and "Workbook map", the Drawing paragraph (`CELL = 14`).
    - Write the three rules in `screens.css`, with every colour and size as a `var(--...)` Design_Token and no `style` attribute or literal colour. `.heat-button` takes its background from `--color-heat` and its text from `--color-on-heat`, which `tokens.css` already holds. `.ghost-tile` and `.ghost-inline` each set an explicit `width` and `height`.
    - The sizes come from the owner's approved mock and are in `design.md` ("Shared pieces" and "Workbook map model", the Drawing paragraph). `tokens.css` does not define any of the six yet, so this task creates the six definitions in `tokens.css` before any rule uses them: `--ghost-tile-width` 20px, `--ghost-tile-height` 18px, `--ghost-tile-radius` 4px, `--ghost-tile-icon-size` 12px, `--ghost-inline-size` 14px and `--ghost-inline-gap` 6px. The Crew run for this task must use these tokens in `screens.css` as `var(--...)` and must not write the pixel values as literals in a rule or a component. `.ghost-tile` is the map marker, 20px wide by 18px tall with a 4px border-radius, and the ghost icon inside it is 12px by 12px. `.ghost-inline` is the ghost icon inside a sheet cell, 14px by 14px, with a 6px gap to the value. Any size beyond these is not invented: stop and report.
    - Acceptance check for `.heat-button`: a CSS scan test (`node:fs`, in `src/app/styles/`) finds a `.heat-button` rule whose `background` is `var(--color-heat)` and whose `color` is `var(--color-on-heat)`, and the pair `--color-on-heat` on `--color-heat` is in the list of the token contrast test (task 3.3) and meets 4.5 to 1.
    - Acceptance check for `.ghost-tile`: the scan finds a `.ghost-tile` rule with `width` set to `var(--ghost-tile-width)`, `height` set to `var(--ghost-tile-height)` and `border-radius` set to `var(--ghost-tile-radius)`, and finds the ghost icon inside it with `width` and `height` both set to `var(--ghost-tile-icon-size)`. `tokens.css` (where this task creates them) defines the four tokens as 20px, 18px, 4px and 12px.
    - Acceptance check for `.ghost-inline`: the scan finds a `.ghost-inline` rule with `width` and `height` both set to `var(--ghost-inline-size)`, and a gap to the value of `var(--ghost-inline-gap)` (a margin or a flex or grid `gap`). `tokens.css` (where this task creates them) defines the two tokens as 14px and 6px, so the icon is 14px by 14px with a 6px gap and is smaller than the tile marker in width.
    - The scan checks the text of the stylesheet. It does not measure a painted box. The painted size is checked by eye against the approved mock, and a browser measure may be added to the screen size tests of task 24.2.
    - _Requirements: 16.3, 10.10, 13.1, 16.1, 16.5, 16.6, 16.11_
    - Task 13.11 note. The six tokens are in `tokens.css` with the sizes the task gives, and `screens.css` has the three rules plus the map fills and patterns of task 13.9. New test: `src/app/styles/heatGhost.test.ts` (text scan; no painted measure). No other size was needed. Follow-up fix: `.ghost-tile .ghost-icon` first matched nothing, because `GhostMarker` drew one svg with no icon inside it. The tile form is now the marker box (`ghost-tile`, viewBox 20 by 18) holding one nested svg `ghost-icon` (12 by 12, centred in the box by its x and y attributes); the inline form is unchanged. Rendered tests in `parts.test.tsx` and `WorkbookMap.test.tsx` check that the selector matches exactly one element in a tile marker and none in the inline one. Point for the owner's eye check: design.md puts the marker "at the tile's position" and does not say centred or top-left on the 14-unit tile, so `WorkbookMap.tsx` placement is left as built.
    - PR #94 fix round 1 (conductor decision, 13.9 to 13.11): the marker is centred on its tile (`markerOrigin` in `parts/tileShapes.ts`) and clamped to the map viewBox, so it no longer clips at the last column or row; a sheet narrower than 20 units or shorter than 18 still puts it at 0 and can reach past the edge there. The tile form of the marker has its own backing (`--color-surface`) and body (`--color-text`), both different from the `--tile-broken` fill; no new colour pair, because `--color-text` and the tile tokens on `--color-surface` are already in the token contrast list. The Map_Key's Broken swatch now carries the ghost, so it differs from the solid Testable swatch by shape (Requirement 10.8). `Not_Run` chips read "Needs a fix". New tests: `WorkbookMap.fix1.test.tsx`, `ghostTile.fix1.test.ts`, `App.fix1.test.tsx`, `guided/fixSlots.test.ts`.

- [x] 14. Step 3: Results_View, Recheck_Row and Sheet notes
  - [x] 14.1 Add the carry-over event (`src/rules/state/rulesState.ts`, `src/app/useRules.ts`)
    - Add `{ type: 'rulesCarried'; key: object; specs: readonly RuleSpec[] }` to `RulesEvent`. It applies only when `state.workbookKey === key` and no Check runs, and replaces `rules` with one fresh entry per spec in the given order, with new ids from `nextRuleId`, revision 0 and no result. Add `carryTo(model, specs)` to `useRules` as a thin dispatch; it starts no Check. This is the one new event in spec 2's reducer that the design allows (Requirement 12, criterion 8).
    - Unit tests: new `rulesCarried` cases (order kept, bundled and added specs alike, new ids, ignored for another key or while a Check runs, a late `ruleChecked` of an old Check cannot land on a carried rule). The existing `rulesReducer` tests, the spec 2 Property 29 test and `useRules.test.tsx` stay and pass unchanged.
    - _Requirements: 12.8_

  - [x] 14.2 Build the Results_View with the Recheck_Row and Sheet notes, and mount them
    - Create `src/app/screens/ResultsView.tsx` and `src/app/parts/RecheckRow.tsx`: the heading "Findings", the `ViewSwitch`, the Result_Groups of `resultGroups` with name and count, Broken rows (Rule_Sentence, Why_Line, Cell_Label with the ghost, "See the details"), Holds rows with spec 2's Holds sentence unchanged and the Lookup_Warning note, Can't test rows and Needs a fix rows from `buildRuleView` with their Fix_Hints and "Fix this rule" (opens the Say_Screen with the rule's values), the `HeatButton` "See why it breaks" when a rule is Broken, the `RecheckRow` (the text "Fixed the sheet? Drop the new file here to check again with the same rules.", the rewritten `DropZone` with `variant='recheck'`, disabled with "Reading your sheet" while loading, the embedded `FileProblem` beside it), and the "Sheet notes" `Disclosure`, collapsed, holding the existing `FindingsPanel` unchanged. In `App`, add the recheck flow of the design's "Recheck": copy the specs into a ref, `openFiles` with `pendingOpen` recheck, on load with formulas call `carryTo` and then `start`, on a rejection keep everything and show the problem beside the row, and on a workbook with no Formula_Cell drop the carried specs and show the No_Formulas problem. Take the Results_View out of the bridge.
    - Old tests: the `importPanel.test.tsx` and `findingsBanner.test.tsx` cases that assert the Findings_Panel's place on the old page follow the rule of task 6.4; the `RuleResultView.test.tsx` cases for statuses and notes are re-covered here.
    - Unit tests: group order and counts; each row form; "Fix this rule" opens the Say_Screen with the rule's values and "Change" calls `change`, not `add`; the Sheet notes start collapsed and hold every Finding and no Rule_Result; the recheck carries bundled and added rules in order and starts one Check that ends on the Overview; a rejected recheck keeps the old workbook, rules and results; a recheck to a file with no formulas discards the carried rules; a carried rule that no longer binds lands in "Needs a fix"; the row is disabled while loading.
    - _Requirements: 7.11, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10, 12.11, 12.12, 12.13, 12.14, 1.8, 16.3_
    - Task 14.2 note. `App` renders `ResultsView` in place of the bridge when `screenFor` names `findings`, from the model, Findings and Rules the page holds. The rows reuse `buildRuleView`, `whyLine` and `resultGroups`; a Needs a fix row shows the Fix_Hints of `hintsForLogged` when the result holds binding issues, and the Not_Run reasons of spec 2 otherwise. The recheck: `onRecheck` copies the specs into a ref and opens the file with `pendingOpen` recheck; when the open ends `loaded` with a new model the copy waits until the rules store holds that model, then `carryTo` and `start` run. A rejection keeps everything and shows the embedded File_Problem inside the Recheck_Row; a file with no Formula_Cell drops the copy and goes to the Landing (navState). Found while building: the recheck Check starts from an effect, so with fast workers it can start and end before React renders it, and the "Overview first" effect of task 12.1 never sees it run. `App` therefore remembers the check id the store will give the recheck (`nextCheckId`) and says `checkEnded` for it once the store has no running Check. A recheck with no Rules shows the Overview of the new workbook with no Check. Limits: jsdom with fake workers; no browser test of the recheck (group 28, item 8). The `FindingsPanel` keeps its own `aria-label="Findings"` region inside Sheet notes, so the Results_View has an h1 "Findings" and a region of the same name; left as spec 1 built it (unchanged, criterion 12.9).
    - Step_Track fix (conductor, demo screenshots; Requirement 1, criterion 3): `StepTrack.tsx` puts ", " before the "done" and "current" marks, so a done Step reads "1 Open a sheet, done" in its visible text and accessible name. New test: `StepTrack.separator.test.tsx`. The existing `pageFrame.test.tsx` cases pass unchanged.
    - Changed existing tests (rule of task 6.4): `RulesPanel.test.tsx`, "runs a Check only on the button and shows the result in the Rules panel, not the Findings panel": the Findings panel now sits in the collapsed "Sheet notes" of the Results_View, so the case presses "Sheet notes" before it reads the region; its assertions (no Finding row, the no-findings text, no Rule_Result in the panel) are unchanged (Requirement 12.9). `importPanel.test.tsx` and `findingsBanner.test.tsx` pass unchanged: they render the panel directly or stay on screens the bridge still serves.
    - New tests: `screens/ResultsView.test.tsx` (with `RecheckRow`), `App.results.test.tsx`, `screens/StepTrack.separator.test.tsx`.
    - Left open: the Finding_Detail is still the bridge (task 16.7); deleting `LegacyBody.tsx` waits for task 17.1.

- [x] 15. Checkpoint - Overview and Results_View
  - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test`, `build` and `test:e2e`. List every old test case replaced in groups 12 to 14, with its new test, and the Screens still served by the bridge.
  - Ensure all tests pass, ask the user if questions arise.
  - Checkpoint 15 note (IAC-518, run in the container on branch iac-518-spec3-pr9-results-view before commit): typecheck passed, lint passed, `npm test` 351 files and 4,370 tests passed (2 todo), build passed, `test:e2e` 39 passed. `e2e-rules/` and `test:demo` are not part of this checkpoint. `test:demo` ran too: steps 01 to 05 pass, step 06 (Finding_Detail) fails because task 16.7 is not built.
  - Old test cases replaced in groups 12 to 14, each with the new test of the same behaviour:
    - Group 12: none (task 12.1 note).
    - `App.say.test.tsx`, "adds a passing rule with the Toast, then Check rules starts one Check and leaves the Say_Screen" (task 13.10): new test `App.overview.test.tsx` and `Overview.test.tsx` (Holds row with its tried count).
    - `RulesPanel.test.tsx`, "runs a Check only on the button and shows the result in the Rules panel, not the Findings panel" (tasks 13.10 and 14.2): new tests `Overview.test.tsx` (rule rows) and `ResultsView.test.tsx`, "Sheet notes" (no Rule_Result in the Findings panel).
    - `App.problems.test.tsx`, "asks for the Hero_Sample only, disables the button while it opens, and starts one Check" (task 13.10): new test `App.overview.test.tsx`.
    - `App.problems.test.tsx`, "a rejected file after a Guided_Run keeps the workbook, its Rules and their results" (task 13.10): new test `App.results.test.tsx`, "keeps the old workbook, rule and results when the file is rejected".
    - `rulesDataStaysInBrowser.panel.property.test.tsx` (Property 31, `runPanelCase`, task 13.10): its oracle is unchanged; the Overview rule list is read in place of the Rules region.
    - The `RuleResultView.test.tsx` and `RulesPanel.test.tsx` component cases for statuses, notes, progress and no stop control stay unchanged and pass; they are re-covered by `CheckingScreen.test.tsx`, `Overview.test.tsx` and `ResultsView.test.tsx`.
  - Screens still served by the bridge (`LegacyBody`): the Finding_Detail (`detail`, task 16.7); the Say_Screen and the Fix_Screen, which `App` passes to the bridge as `say`, so the old Drop_Zone, sample list, Workbook summary and Findings panel still show around them; a load or a rejection over a loaded workbook from Step 1 or 2 (`replacing`, `keptByRejection`), which keeps the bridge mounted so rule drafts survive. Task 17.1 deletes the bridge.

- [ ] 16. Step 3: Finding_Detail
  - [x] 16.1 Implement Off_By (`src/rules/view/offBy.ts`)
    - Create `offBy(rule, result)` from the full-precision values: the absolute difference from the Reference for an Unchanged_Rule, the output at the from value minus the actual value for a Breaking_Pair, the distance to the nearest broken bound for a Bounds_Rule, the absolute difference between the Total_Cell and the sum of the Row_Cells for a Totals_Rule, and none when a value is not a number or the expected value is "a number" or "not calculable". No DOM or React.
    - Unit tests: one case per kind, each no-Off_By case, the planted pair (8,999.88 before display) and the hero difference of 10,052.888559 and 6,701.925706.
    - _Requirements: 13.4_
    - _Properties implemented: 15 (tested in task 16.2)_

  - [x] 16.2 Write property test for Off_By
    - **Property 15: Off_By equals an independent computation**
    - **Validates: Requirements 13.4, 13.19**
    - Property-based test: Kiro runs property-based tests only in the IDE. Add `arbBrokenResult` to `src/testing/`. Generator: Broken results of each kind with doubles near each other and far apart, and non-numeric results. Oracle: four short reference functions written in the test. Asserts the value is at least 0 and equal to the reference, and absent for non-numeric results.

  - [x] 16.3 Implement Copy_Text (`src/rules/view/copyText.ts`)
    - Create `CopyLine`, `CopyValue`, `copyText(blocks)` and `parseCopyText(text)`: one block per scenario in Rule_Cell_Order, one line "{Cell_Label} = {value}" per cell, numbers as `String(n)` with no grouping and no "$", text in double quotes with inner quotes doubled, booleans as TRUE or FALSE, a Breaking_Pair as two blocks separated by one empty line, and `null` from the parser on malformed text. Use `cellLabel` and `parseCellLabel`. Confirm against `BrokenDetail.inputs` that Breaking_Inputs hold constants only, and report it. No DOM or React, and no clipboard call.
    - Unit tests: one block, a Breaking_Pair, quotes, a newline in text, booleans, a sheet name that needs quoting, malformed input gives `null`.
    - _Requirements: 13.7, 13.8_
    - _Properties implemented: 14 (tested in task 16.4)_

  - [x] 16.4 Write property test for the Copy_Text round trip
    - **Property 14: Copy_Text round trip**
    - **Validates: Requirements 13.7, 13.8**
    - Property-based test: Kiro runs property-based tests only in the IDE. Add `arbBreakingInput` to `src/testing/`. Generator: one or two blocks over `arbCell` with sheet names of spec 2's Cell_Label property and `arbCopyValue` (numbers, text with double quotes, newlines and non-ASCII characters, booleans). Oracle: `parseCopyText(copyText(x))` equals `x`, printing again gives the same text, and a line-by-line check against the format of criterion 7. Shrinks to the shortest text.

  - [x] 16.5 Implement the detail view (`src/rules/view/detailView.ts`)
    - Task 16.7 closed this task: `detailView` takes a new optional fifth argument `loadWatched?: Observed` (the output of the load scenario for the Watched_Cell or Total_Cell), and a Bounds or Totals result writes it on the before side through `showValue` with `isMoney(rule.spec)`. With no argument the before side holds no value for the cell, as before. New test: `detailView.load.test.ts`. The existing assertion `expect(v.compare.before.watched).toBeNull()` in the Bounds case of `detailView.test.ts` was not edited: the argument is optional and that case passes no load output, so the assertion still holds and still pins the "unknown load output" form. (The task authorised changing it only if it stopped holding; it did not.)
    - Reopened after the PR #87 Codex review (fix round 1). Done: Resort load values are unwrapped to text, a nonzero Off_By that reads as zero switches expected, actual and Off_By to Precise_Text (`src/rules/view/precision.ts`, shared with the Why_Line). The before side for a Bounds or Totals result was missing the Watched_Cell value (Requirement 13, criterion 5), because the Breaking_Input builder inputs carry no load-scenario output. Task 16.7 supplied it.
    - Create `detailView(rule, result, binding, fmt)` returning `DetailView`: the heading, "Broken at {Cell_Label}", the Why_Line, the labels "Expected" and "Actual" (or the two refund names for an `offsettingPair` rule), the expected, actual and Off_By figures through the `show` rule with `isMoney(rule.spec)`, written with `preciseText(n, money)` when two differing figures would read the same (Requirement 11, criterion 8), the Compare_Row sides of Requirement 13, criterion 5, the Breaking_Input lines and Not_Narrowed_Note from `buildRuleView`, `NOT_PROOF_SENTENCE`, the Tried_Strip lines with every Probe_Range number as `preciseText(n)` with no "$", and the Copy_Text blocks. No DOM or React.
    - Unit tests: a flagged offsetting result (refund labels, Money_Numbers, Compare_Row before side with the Base_Cell at X and the other two at 0); a Breaking_Pair Compare_Row; a Bounds and a Totals result; a tie that switches to Precise_Text with and without "$"; a Probe_Range step of 0.001 reads 0.001; the Tried_Strip "scenario" singular for 1.
    - _Requirements: 11.2, 11.8, 11.9, 11.10, 13.1, 13.2, 13.3, 13.5, 13.13_
    - _Properties implemented: 4 (tested in task 16.6)_

  - [x] 16.6 Write property test for Precise_Text
    - **Property 4: Precise_Text tells apart what two decimals cannot**
    - **Validates: Requirements 11.8, 11.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: pairs of doubles within one cent of each other, exact ties at the third decimal, and steps such as 0.001 and 0.0001. Oracle: `Number` of the text with commas and "$" removed equals the number, two distinct numbers give distinct texts, `detailView` of a flagged rule whose expected and actual Money_Numbers collide writes the expected, actual and Off_By figures with `preciseText(n, true)`, and every Probe_Range number is `preciseText(n)` with no "$". Shrinks to the closest pair.

  - [x] 16.7 Build the Finding_Detail and the clipboard, and mount them
    - Create `src/app/clipboard/copyText.ts` with `writeClipboard(text): Promise<boolean>`, the only module that names `navigator.clipboard`, which returns false when the API is missing or the write rejects and never logs the rejection. Create `src/app/parts/CompareRow.tsx` (two `dl` blocks), `TriedStrip.tsx` (a `Disclosure` "What was tried"), `CopyBlock.tsx` (a read-only `textarea` with its text selected on mount, shown only on fallback) and `src/app/screens/FindingDetail.tsx`, which prints the `DetailView` in the order of Requirement 13, criterion 1, keeps the not-a-proof sentence visible while the Tried_Strip is collapsed, writes the Breaking_Input with a class that sets `white-space: pre-wrap`, moves focus to its heading on mount, and offers the `HeatButton` "Copy the breaking input" and the button "Back to findings". Toasts: `copied` on success, `copyFailed` and the `CopyBlock` on failure. In `App`, wire "See the details", the map tile, "See why it breaks" and "Back to findings", and take the Finding_Detail out of the bridge.
    - Carries the rest of 16.5 (PR #87 Codex finding 3): obtain the load-scenario output of the Watched_Cell for a Bounds or Totals result, give it to `detailView`, and show it on the before side. The existing assertion `expect(v.compare.before.watched).toBeNull()` in the Bounds case of `detailView.test.ts` then no longer holds and is changed by that task, with the reason in the pull request.
    - Old tests: the `RuleResultView.test.tsx` cases for the Breaking_Input and the notes beside it are re-covered here; any App-level case that fails follows the rule of task 6.4.
    - Unit tests: the order of parts; the sentence visible with the strip collapsed; focus on the heading, and back to the Results_View; with a fake clipboard, success shows `copied`, a rejection and a missing API each show `copyFailed` and the `CopyBlock` with its text selected; the clipboard is written only on the press and only by `writeClipboard`; a rule changed or removed while its detail is open shows the Results_View; at most one `data-heat` button.
    - _Requirements: 13.1, 13.6, 13.9, 13.10, 13.11, 13.12, 13.13, 13.14, 13.15, 13.16, 17.7, 16.3_
    - Task 16.7 note (IAC-518). `App` renders `FindingDetail` in place of the bridge when `screenFor` names `detail`, from the rule's entry, `validateBinding` and `detailView`, and "Back to findings" dispatches `viewChosen` findings. The load output of a Bounds or Totals result comes from one `runScenario({ inputs: [], outputs: [watched cell] })` in an effect, the same request the Baseline_Run sends; a rejected or cannot-test answer leaves the before value out and logs nothing. `FindingDetail` holds its own Toast and `CopyBlock` state and takes `writeText` (default `writeClipboard`, the only module that names `navigator.clipboard`). `writeClipboard` never logs a refusal. The Breaking_Input lines use the class `breaking-input-line` (`white-space: pre-wrap` in `screens.css`); `.compare-row` is two columns with no phone rule yet (task 19.1 stacks it). Changed existing tests: none (the `detailView.test.ts` Bounds assertion still holds, see task 16.5). Re-covered old cases: the `RuleResultView.test.tsx` cases for the Breaking_Input lines and the Not_Narrowed_Note beside them are covered by `FindingDetail.test.tsx`. Not covered by an App test: a rule changed or removed while its detail is open (the `screenFor` row 7 case in `navState.test.ts` covers the Screen; the detail page offers no way to change a rule). Limits: jsdom, fake clipboard; no browser layout or real clipboard (the demo path step 07 reads the real Chromium clipboard).
    - New tests: `FindingDetail.test.tsx`, `App.detail.test.tsx`, `clipboard/copyText.test.ts`, `parts/compareParts.test.tsx`, `rules/view/detailView.load.test.ts`.

  - [x] 16.8 Write the sample-sheet tests for the hero and the planted pair
    - Use the built sample files in `public/samples/` and spec 1's in-process engine, as spec 2's sample tests do. A Check on `commission-ai-built` with `OFFSET_RULE` and `money: true` gives a Finding_Detail with "pay before the refund" $6,701.93, "pay after the refund and rebooking" $10,052.89, Off by $3,350.96, and the inputs `Tracker!B19` $10,000,000.00, `Tracker!B20` -$5,000,000.00 and `Tracker!B21` $5,000,000.00 in the detail and the Compare_Row. A Check on `planted-more-sales-less-pay` gives "not below 9,000.00", 0.12, Off by 8,999.88 and "raised to 100,001.00 (from 100,000.00)". The Hero_Sample's Tracker map has one Ghost_Marker, on `Tracker!M21`; no tile count is asserted.
    - These are the owner's figures and have not been reproduced. IF a figure differs, THEN stop and report both values. Do not edit the test to match.
    - _Requirements: 11.12, 13.17, 13.18_
    - Task 16.8 note (IAC-518). `src/rules/view/detailView.samples.test.ts` runs the two Broken bundled rules on the real sample files through the importer, the in-process engine port and `checkRule`, then `detailView` and `mapView`. Every figure matched the owner's on the first run: hero $6,701.93, $10,052.89, Off by $3,350.96, the three inputs in the detail and the after side, the before side at $10,000,000.00, $0.00 and $0.00, one Ghost_Marker on `Tracker!M21` (one broken tile on the sheet, one in the whole workbook, no tile count asserted); planted "not below 9,000.00", 0.12, Off by 8,999.88 and "raised to 100,001.00 (from 100,000.00)". No test or code was changed to match. Limits: the in-process fake worker over the real formula engine, `noNumberFormats` as the App passes them, no browser.

- [ ] 17. Step 3: All_Clear_State and the last of the bridge
  - [ ] 17.1 Build the All_Clear_State, mount it and delete the bridge
    - Note (PR 7, IAC-518): the All_Clear part landed: `AllClear.tsx`, the Overview rendering it in place of the summary line, `AllClear.test.tsx` and `AllClear.samples.test.ts` (`commission-correct` and `planted-clean` both give only Holds). Not done, so this task stays unticked: deleting `LegacyBody.tsx` and its use in `App`, and the bridge check test. They wait for task 14.2 (Results_View) and task 16.7 (Finding_Detail), because the bridge still renders the Findings and the Finding_Detail.
    - Create `src/app/screens/AllClear.tsx`: the heading "All clear", "No rule broke in the scenarios Coldspot tried.", "{N} scenarios across {R} rules. This is a test of those scenarios, not a proof." (thousands separators, singular forms), the line "{n - t} formula cells can't be tested, so no rule can check them." when `t < n`, and the `HeatButton` "Add a rule", which opens the Say_Screen. The `Overview` renders it in place of the summary line and keeps the View_Switch, the Testable_Count, the map with no Ghost_Marker, the rule list and the Lookup_Warning notes. Delete `src/app/LegacyBody.tsx` and its use in `App`, since every Screen is now built; `RulesPanel.tsx`, `RuleEditor.tsx`, `RuleResultView.tsx` and `WorkbookSummary.tsx` stay on disk, unmounted, with their own tests unchanged.
    - Bridge removal check: before the task ends, search `src/`, `e2e/`, `e2e-rules/` and `e2e-guided/` (skip a folder that does not exist) for the text `LegacyBody`, and confirm that `src/app/LegacyBody.tsx` no longer exists. IF any file imports `LegacyBody`, or the file still exists, THEN stop and report each file. Do not tick the task.
    - Old tests: read every App-level test once more. Any case that still drove the bridge follows the rule of task 6.4. State in the task note the full list of replaced cases across this plan.
    - Unit tests: a bridge test reads `src/`, `e2e/`, `e2e-rules/` and `e2e-guided/` with `node:fs` (a missing folder is skipped), fails if `src/app/LegacyBody.tsx` exists, and fails on any `import` or `from` line that names `LegacyBody` (the test writes the name in two parts so it does not match itself); the fixed texts with N of 1 and 2,001 and R of 1 and 2; the testable line only when `t < n`; no Ghost_Marker; the Heat_Button opens the Say_Screen; not shown with a Broken, Can't test, Not_Run or not-checked rule, or with no rule. Sample-sheet tests: `commission-correct` and `planted-clean` each give the All_Clear_State (Requirement 14, criterion 8). These figures are the owner's and a mismatch is reported, not fixed in the test. IF either sample gives a different verdict, THEN stop and report both the expected and the found verdict. Do not edit the test to match.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.8, 10.17, 16.3, 20.5_
    - _Properties implemented: 18 (tested in task 17.2), 22 (task 17.3)_

  - [x] 17.2 Write property test for All clear
    - **Property 18: All clear if and only if every Rule holds**
    - **Validates: Requirements 14.1, 14.5, 14.7**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: lists of statuses, including "not checked yet" and the empty list, with Scenarios_Tried from 0 to 2,000. Oracle: a one-line predicate and a string builder written in the test. Tested on `screenFor` and on the `AllClear` props builder, with no DOM.

  - [ ] 17.3 Write property test for honest screen text
    - **Property 22: No screen text says more than a test can**
    - **Validates: Requirements 11.11, 14.6, 16.14, 16.15**
    - Property-based test: Kiro runs property-based tests only in the IDE. Add `arbScreenProps` to `src/testing/` and mark Workbook_Data nodes with a `data-workbook` attribute for this test only. Generator: props for every Screen and verdict, with and without a Macros_Warning, a Not_Narrowed_Note, a Lookup_Warning and the All_Clear_State, with Workbook_Data strings that avoid the banned words. Oracle: a scan of the text outside the `data-workbook` nodes for "proves", "proved", "proven", "verified", "passed", "guaranteed", "safe", "should pay", and "proof" outside a sentence that says a result is not a proof, and, on the All_Clear_State, also "correct".

- [ ] 18. Checkpoint - All Screens
  - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test`, `build` and `test:e2e`. Confirm `LegacyBody.tsx` is gone and the four retired components and their own tests are unchanged. List every replaced old test case with its new test.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 19. Phone layouts
  - [ ] 19.1 Add the Phone_Width rules (`src/app/styles/layout.css`)
    - Give each Screen root its class (`screen-landing`, `screen-say` and so on) and add one `@media (max-width: 640px)` block per Screen: one column; 44 by 44 px tap areas for buttons, links inside lists and Step_Track entries; 16 px text fields and selects; the Step_Track as numbered buttons with the "Step {n} of 3: {name}" text shown; the Drop_Zone and the Recheck_Row with "Choose a file" first and the text "Choose an .xlsx or .xlsm file" (text in the DOM, shown by class); the Compare_Row stacked; Result_Group rules as cards; the map frame scrolling inside itself; on `.screen-say`, `.template-card[data-shown="false"]` hidden and the `TemplatePicker` shown, with the picker hidden outside the block. No code reads a width.
    - Unit tests: extend the CSS scan of task 3.2 to check that each Screen class has its phone block, that the `.screen-say` block hides `.template-card[data-shown="false"]`, that the same selector has no hiding rule outside the block, and that the picker class is hidden outside it; a source check that no file under `src/app` reads `innerWidth`, `clientWidth` or `matchMedia` with a width. jsdom applies no media query, so what is visible at each width is checked only by the Browser_Guided_Tests of task 24.2.
    - _Requirements: 15.1, 15.2, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 13.6_

- [ ] 20. Page icons and share image
  - [ ] 20.1 Add the icons and share tags (`public/`, `index.html`)
    - Before any change, list `public/`. It must hold the owner's `favicon.ico`, `favicon.svg`, `apple-touch-icon.png` and `og-image.png`. IF any of the four is missing, THEN stop and report which. Never create a placeholder or a generated stand-in.
    - Add to `index.html` the three `<link>` tags of Requirement 18, criterion 3, and the tags `description`, `og:title` "Coldspot", `og:description`, `og:type` "website", `og:image` with the address of `OG_IMAGE_URL`, `og:image:width` 1200, `og:image:height` 630, `og:image:alt` and `twitter:card` "summary_large_image", with the description text of criterion 5. Make `MarkIcon` the same drawing as `favicon.svg`.
    - Unit tests: each of the four files exists; the two PNG widths and heights read from their headers (180 by 180 and 1200 by 630); `favicon.ico` starts with the icon header bytes; `favicon.svg` holds no script element and no external reference; `index.html` holds every tag, its `og:image` content equals `OG_IMAGE_URL`, and that address is the only absolute address in the file; the `MarkIcon` path data equals the `favicon.svg` path data; after the build, `dist/` holds the four files and `dist/_headers` still holds its one rule and one Content-Security-Policy line (as a build check in the way task 22.2 decides).
    - IF a spec 1 or spec 2 browser test in `e2e/` fails because of a new icon request, THEN stop and report it. Do not edit that test.
    - _Requirements: 1.1, 17.8, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 18.9_

- [ ] 21. README and product wording
  - [ ] 21.1 Update the README and add the wording scan (`README.md`, `src/config/wording.test.ts`)
    - Rewrite the first paragraph of `README.md` to say that Coldspot tests a spreadsheet's formulas with generated inputs, shows the smallest breaking input it found, tests a sheet and does not prove a sheet correct. Replace line 3 ("AI writes the sheet, Coldspot proves it.") with the tagline "AI writes the sheet, Coldspot tests it.". Say that a rule that holds means no break was found in the scenarios tried and that other inputs were not tried, and that the ghost is a marker on a map of the workbook and on the name of the broken cell, not drawn over the spreadsheet grid. Name the guided screens in the status row only for the tasks that are done, and claim no test result that has not run. Keep the source disclaimers. No em dash and no en dash.
    - Before the task ends, search `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/` and `.kiro/steering/` again for a line that says Coldspot proves, verifies or guarantees a sheet, and report what was found. `.kiro/steering/product.md` already reads the new tagline and is not edited here.
    - Unit tests: a test reads `README.md` and `.kiro/steering/product.md` with `node:fs` and fails on the old tagline sentence, on "proves", "proved" or "proven" used of Coldspot, on "verifies" or "guarantees" used of Coldspot, on an em dash or an en dash, and on a README first paragraph that lacks the statements of Requirement 19, criterion 1; it asserts the tagline "AI writes the sheet, Coldspot tests it." in `product.md` and in the README.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9_

- [ ] 22. CSP and source scans
  - [ ] 22.1 Write the source scan for the new code (`src/security/guidedScan.test.ts`)
    - Create the scan next to `rulesScan.test.ts`, using `src/testing/sourceScan.ts` unchanged. Scope: `src/app/screens`, `src/app/parts`, `src/app/guided`, `src/app/clipboard`, and the new files of `src/rules/view` and `src/rules/number` (task 1.3, 13.1, 13.4, 13.6, 10.1, 16.1, 16.3 and 16.5 files). Fail on a `style` prop or `style=` text, `setAttribute('style'`, `cssText`, a `.style.` assignment, a `<style>` element, `data:` text, an `http://` or `https://` literal outside `siteConfig.ts`, `xmlns`, `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`, `history.pushState`, `history.replaceState`, `location.hash`, `navigator.clipboard` outside `src/app/clipboard/copyText.ts`, and `Math.random` or `Date.now` in `src/rules/view`. `RuleResultView.tsx` is out of scope. `rulesScan.test.ts` and `csp.ts` are not edited. A negative test feeds the scanner a planted snippet for each rule and expects a failure, and a check that the scope is not empty.
    - Confirm by reading that the Vitest include picks up every new test file of this plan under `src/`, so `check_app` runs them through `npm test` and a failure gives exit code 1, and that `local-ci/gate.sh` is unchanged. Do not plant a failing test; spec 1's gate test covers exit code 1, so state that limit.
    - _Requirements: 6.12, 16.11, 16.12, 17.1, 17.4, 17.6, 17.7, 20.1, 20.2, 20.6_

  - [ ] 22.2 Write the rendered scan and the build scan
    - Create one helper under `src/testing/` that fails on a `style` attribute, a `<style>` element, a `data:` value in any attribute, an `src` or `href` that is not same-document or same-origin (Judge_Links aside), an event-handler attribute, a `script` element and an `svg` with an `xmlns` attribute. Call it from one test that renders every Screen state from literal props. Write the build scan of `dist/index.html` and `dist/**/*.css` (no `style=`, `<style`, `data:` or `url(http`, `_headers` with its one rule and one Content-Security-Policy line). Decide where it runs: call the build function that the `cspPlugin` tests use, or else place it in the Browser_Guided_Tests, and report the choice. `src/security/csp.ts` and `src/security/csp.test.ts` stay unchanged.
    - _Requirements: 3.7, 16.11, 17.1, 17.3, 18.8_

  - [ ] 22.3 Write property test that Workbook_Data stays on the page
    - **Property 24: Workbook_Data stays on the page**
    - **Validates: Requirements 17.6, 17.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: `arbWorkbookModel` with unique marker strings in file names, sheet names, cell values, Cell_Number_Formats and rule parameters. Steps: render every Screen, open a Finding_Detail, press "Copy the breaking input" with a fake clipboard, and drop a file on the Recheck_Row. Oracle: fakes for `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `console`, `safeLog`, the storage objects and `document.cookie`, each recording its arguments, searched for each marker; only the fake clipboard and the DOM may hold one. Extends spec 2 Property 31.

- [ ] 23. Checkpoint - Layouts, assets, wording and scans
  - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test`, `build` and `test:e2e`. Confirm that the spec 1 request tests in `e2e/` (spec 1 Requirement 16, criterion 11) still pass with the new font, stylesheet and icon files, unchanged. Confirm by reading that `local-ci/gate.sh` is unchanged and that `check_app` runs the new tests through `npm test`.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 24. Browser_Guided_Tests (Playwright with Chromium, written but not run by the Gate)
  - Folder, config and script: the tests live in `e2e-guided/`, outside `e2e/`, as spec 2's `e2e-rules/` does. Task 24.1 reads `playwright.rules.config.ts` and the `e2e-rules/` files and copies their pattern: it creates `playwright.guided.config.ts` (`{ ...base, testDir: 'e2e-guided' }`, Chromium only, one worker), adds the script `"test:e2e-guided": "playwright test --config playwright.guided.config.ts"` to `package.json`, and adds `e2e-guided` and the config to the `include` list of `tsconfig.json`, and keeps the folder outside the Vitest include. They run with `docker compose run --rm dev npm run test:e2e-guided`. `local-ci/`, `playwright.config.ts` and the `test:e2e` script stay unchanged, and the Gate reads and reports no result of them. No result is reported until a test has run; a test that has not run is listed as not run.
  - [ ] 24.1 Write the Guided_Run and request tests
    - Create the config, script and `tsconfig.json` include above, and `e2e-guided/guided-run.spec.ts` on the production build served by `e2e/server.ts`: press "Run the sample", reach the Overview, see one Ghost_Marker and no horizontal page overflow; record every request and assert that each is to the app's own origin and on an allowed list built from spec 1's list plus `/fonts/*` and the four icon paths by path only, without widening the origin rule, and that the Guided_Run sends only the sample request beyond the page's own files.
    - _Requirements: 5.1, 5.4, 5.9, 17.5, 20.3, 20.4_

  - [ ] 24.2 Write the screen size tests
    - Create `e2e-guided/layouts.spec.ts`: each Screen at 1280 by 800, 360 by 640 and 320 by 568 with `scrollWidth <= clientWidth`; the Run_Sample_Button inside the viewport on the Landing at 360 by 640; a bounding box of at least 44 by 44 for each button and Step_Track entry at 360; a computed font size of at least 16 px for each text field and select at 360; the Compare_Row stacked at 360; on the Say_Screen at 360 exactly one template card visible and the picker visible, choosing another radio shows that card and hides the first, "More kinds of rule" adds two choices, and the keyboard reaches the picker and the shown card's slots only; at 1280 all three first cards visible and the picker hidden; the map frame focusable and named.
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 13.6, 20.4_

  - [ ] 24.3 Write the CSP violation test
    - Create `e2e-guided/csp.spec.ts`: on every Screen in the production build, zero `securitypolicyviolation` events and no console message about a blocked resource, including the map patterns painted by `fill: url(#...)` (design open question 3 of part 3). IF the patterns do not paint, THEN report it and use the attribute fallback the design names, which also passes the policy.
    - _Requirements: 17.1, 17.2, 17.3, 20.4_

  - [ ] 24.4 Write the drag and file problem tests
    - Create `e2e-guided/files.spec.ts`: the drag-over state with a synthetic drag that carries a file, no state change for a drag with no file; each of the four File_Problems with files made by the test (a buffer over 10 MiB, a `.txt` file, a workbook with macros, a workbook with cells and no formulas), each with its text, its role and its Heat_Button.
    - _Requirements: 3.2, 3.3, 4.1, 4.2, 4.3, 4.4, 4.6, 20.4_

  - [ ] 24.5 Write the reduced motion, keyboard and recheck tests
    - Create `e2e-guided/motion-keyboard.spec.ts`: with `page.emulateMedia({ reducedMotion: 'reduce' })`, the computed `transition-duration` and `animation-duration` of the Drop_Zone, the Toast and the Checking_Screen are 0s, the Checking_Screen holds no spinner, and the Guided_Run still ends on the Overview; with no preference, durations are 0.2s or less. A path by keyboard alone from the Landing to the Finding_Detail and the copy button, with the clipboard permission granted in the test context. A recheck with a revised file carries the rules, runs one Check and ends on the Overview.
    - _Requirements: 3.8, 8.8, 12.8, 13.12, 16.9, 16.10, 20.4_

- [ ] 25. The Tracker formula-cell count
  - [ ] 25.1 Write the Tracker count test and compare it with 189
    - Create a test that imports `public/samples/commission-ai-built.xlsx` with spec 1's importer, runs `summarize` and `testableCount`, and asserts the exact number of Formula_Cells `n` of the sheet "Tracker", with the number written as a literal in the test. First run the import and read the count, then compare it with 189, the figure `docs/ghost-check-run.md` records from a browser run. IF the two differ, THEN stop, report both numbers, and write neither into the test or any requirement until the owner chooses. The test asserts no figure for the Testable_Count `t` of the Hero_Sample, and also checks that `testableCount` and `summarize` agree on `n` for every sheet.
    - _Requirements: 9.1, 9.4, 9.14_

- [ ] 26. Final checkpoint - Whole feature
  - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test`, `build` and `test:e2e`, and `docker compose run --rm dev npm run test:e2e-guided` and `test:e2e-rules`. Property tests also run in the Kiro IDE. Report what ran, what did not (name each Browser_Guided_Test that has not run), the sample-sheet figures as found, the Tracker count, and the limits in the design's "Limits of the tests" (no layout, CSP or media query in jsdom, no screen-reader check, no accessibility conformance claim). Confirm that `package.json` has no new dependency, that `package-lock.json` versions are unchanged, and that `local-ci/gate.sh` is unchanged. The Gate itself (`bash local-ci/gate.sh quick`) is run by the owner on the clean committed head.
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- All tasks are required, and none is marked with an asterisk. That includes every property test sub-task and every Browser_Guided_Test sub-task. The Browser_Guided_Tests are written by their tasks but are not run by the Gate, so a test that has not been run is reported as not run.
- Each of the 24 properties in the design has its own test task. Property to task: 1 is 1.4, 2 is 1.5, 3 is 1.7, 4 is 16.6, 5 is 1.8, 6 is 13.2, 7 is 13.3, 8 is 4.2, 9 is 4.3, 10 is 4.5, 11 is 9.5, 12 is 13.7, 13 is 13.8, 14 is 16.4, 15 is 16.2, 16 is 10.2, 17 is 13.5, 18 is 17.2, 19 is 9.2, 20 is 7.2, 21 is 7.4, 22 is 17.3, 23 is 3.3 and 24 is 22.3.
- The temporary bridge `src/app/LegacyBody.tsx` is a plan choice, not a design element. It keeps every behaviour of the old page reachable while the Screens are built one task at a time, so each task leaves the app working. Task 6.4 adds it and task 17.1 deletes it.
- `whyLine` and `resultGroups` are built in task 13.4, before the Overview, because the Overview is the first Screen that uses them. The Results_View reuses them.
- Tasks that need the owner's files stop when a file is missing: task 3.1 (fonts and licence in `public/fonts/`) and task 20.1 (the four files in `public/`).
- Tasks 16.8, 17.1 and 25.1 use the sample sheets and the owner's figures. A mismatch is a finding to report, and the test is not edited to match.
- The design's part 3 open question 5 (the `src/app/parts` folder in the scan) is answered by task 22.1, which scans it.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4", "1.5", "1.6", "1.8"] },
    { "id": 3, "tasks": ["1.7"] },
    { "id": 4, "tasks": ["2"] },
    { "id": 5, "tasks": ["3.1"] },
    { "id": 6, "tasks": ["3.2"] },
    { "id": 7, "tasks": ["3.3", "4.1"] },
    { "id": 8, "tasks": ["4.2", "4.4"] },
    { "id": 9, "tasks": ["4.3", "4.5"] },
    { "id": 10, "tasks": ["5.1"] },
    { "id": 11, "tasks": ["5.2", "6.1"] },
    { "id": 12, "tasks": ["6.2"] },
    { "id": 13, "tasks": ["6.3"] },
    { "id": 14, "tasks": ["6.4"] },
    { "id": 15, "tasks": ["7.1"] },
    { "id": 16, "tasks": ["7.2", "7.3"] },
    { "id": 17, "tasks": ["7.4"] },
    { "id": 18, "tasks": ["8"] },
    { "id": 19, "tasks": ["9.1"] },
    { "id": 20, "tasks": ["9.2", "9.3"] },
    { "id": 21, "tasks": ["9.4"] },
    { "id": 22, "tasks": ["9.5", "10.1"] },
    { "id": 23, "tasks": ["10.2", "10.3"] },
    { "id": 24, "tasks": ["11"] },
    { "id": 25, "tasks": ["12.1"] },
    { "id": 26, "tasks": ["13.1"] },
    { "id": 27, "tasks": ["13.2", "13.4"] },
    { "id": 28, "tasks": ["13.3", "13.5", "13.6"] },
    { "id": 29, "tasks": ["13.7", "13.9"] },
    { "id": 30, "tasks": ["13.8", "13.10"] },
    { "id": 31, "tasks": ["14.1"] },
    { "id": 32, "tasks": ["14.2"] },
    { "id": 33, "tasks": ["15"] },
    { "id": 34, "tasks": ["16.1", "16.3"] },
    { "id": 35, "tasks": ["16.2", "16.5"] },
    { "id": 36, "tasks": ["16.4", "16.6", "16.7"] },
    { "id": 37, "tasks": ["16.8"] },
    { "id": 38, "tasks": ["17.1"] },
    { "id": 39, "tasks": ["17.2", "17.3"] },
    { "id": 40, "tasks": ["18"] },
    { "id": 41, "tasks": ["19.1"] },
    { "id": 42, "tasks": ["20.1"] },
    { "id": 43, "tasks": ["21.1"] },
    { "id": 44, "tasks": ["22.1"] },
    { "id": 45, "tasks": ["22.2"] },
    { "id": 46, "tasks": ["22.3"] },
    { "id": 47, "tasks": ["23"] },
    { "id": 48, "tasks": ["24.1"] },
    { "id": 49, "tasks": ["24.2", "24.3", "24.4", "24.5"] },
    { "id": 50, "tasks": ["25.1"] },
    { "id": 51, "tasks": ["26"] }
  ]
}
```
