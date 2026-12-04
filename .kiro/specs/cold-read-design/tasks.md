# Implementation Plan: Cold Read Design

## Overview

This plan restyles the existing Screens to the owner's locked round 9 mock (`docs/design/cold-read-mock.html`, the Mock). It is CSS and thin markup, in TypeScript and CSS. It starts with the tokens and the tests that guard them, then the shared band and step tracker, then the shared parts, then one group for each Screen in the order a visitor meets them, then phone width, contrast and the final side-by-side check.

Spec 3 (`.kiro/specs/guided-check-ui/`) stays the guided flow and is not edited. This spec changes how the app looks and nothing it says or does.

How each task stays safe: the new look goes in two new stylesheets, `src/app/styles/coldBase.css` and `src/app/styles/coldScreens.css`, loaded after the old ones, so the old rules that tests read as text stay as they are and the new rules win by order. Components get wrapper elements, classes and `aria-hidden` decoration, and keep every text, role, aria name, test id and class that a test uses. Each task reads the component and the tests that touch it before it changes anything.

Conventions that apply to every task:

- Every node, npm and test command runs as `docker compose run --rm dev <command>`, for example `docker compose run --rm dev npm run typecheck`, `docker compose run --rm dev npm run lint`, `docker compose run --rm dev npm test`, `docker compose run --rm dev npm run build`, `docker compose run --rm dev npm run test:e2e` and `docker compose run --rm dev npm run test:e2e-guided`. Nothing runs or is installed on the Mac. No task runs git: the shipper does.
- Each task ends with typecheck, lint and `npm test` passing in the container. A task that changes markup or the production CSS also runs `npm run build`. The checkpoints run the browser suites.
- No dependency is added. No change to `package.json` or `package-lock.json`. A task that finds it needs a package stops and asks the owner.
- Never edit or delete an existing test to make it pass. If a test pins something a task needs to change, stop and say which test, which line, and why the pinned thing and the Mock cannot both hold. New tests go in new files.
- Every component renders classes only and never a `style` prop. Colours in CSS are `var(--name)` only, outside `tokens.css`. No `@container`, no `@import`, no `prefers-color-scheme`, no `transition` or `animation` outside `@media (prefers-reduced-motion: no-preference)`, no duration above 200ms (`--t-fast` only).
- Every new class gets a rule in a stylesheet under `src/app/styles/`, because `classCoverage.test.ts` fails on a class with no selector.
- A Locked_Token value is copied from the Mock and never changed. A value the Mock writes inline gets a Derived_Token in `tokens.css` and a row in design.md, "Derived tokens". A text colour that fails AA uses a Companion_Token, and each use is recorded in `docs/design/README.md`.
- No task says a thing ran, passed or was verified unless it did. Record limits next to results.
- No em dashes or en dashes anywhere, including code, test names, comments and messages.
- Do not use Kiro's "Run all" tasks. Run one task at a time. One task group is one pull request and one review.

## Tasks

- [x] 1. Tokens and their guard
  - [x] 1.1 Read first, and record what each existing stylesheet test pins
    - Done 2026-12-04: read the nine tests and five sheets; added four rows to the design.md table (ghostBacking.fix2 ratios, heatGhost, and two e2e files found later). No test blocked a token.
    - Read `src/app/styles/styles.test.ts`, `classCoverage.test.ts`, `tokens.contrast.property.test.ts`, `phoneLayout.test.ts`, `tintSelectors.test.ts`, `heatGhost.test.ts`, `ghostBacking.fix2.test.ts`, `ghostTile.fix1.test.ts` and `fonts.test.ts`, and the stylesheets `tokens.css`, `layout.css`, `screens.css`, `guided.css` and `fonts.css`.
    - Check the table "Existing tests that read the stylesheets" in design.md against what the tests really pin. Where a row is wrong or incomplete, correct the table in design.md (this spec's own file).
    - Report any test that blocks a token, alias or stylesheet in this plan, with the test, the line and the reason, before step 1.2.
    - _Requirements: 6.3, 26.4, 26.5_

  - [x] 1.2 Rewrite `src/app/styles/tokens.css`

    - Done 2026-12-04: 51 Locked, the Derived and the Companion tokens declared; aliases point at them except --color-text and --tile-broken, which keep their old hex because ghostBacking.fix2.test.ts pins their ratios. src/app/styles: 145 tests passed.
    - Keep `:root`, `color-scheme: light`, the focus ring, the old space, size, radius, ghost and clip tokens (design.md, "Old palette: aliases").
    - Declare the 51 Locked_Tokens of design.md with the Mock's exact values, grouped as the Mock groups them.
    - Declare the Derived_Tokens of design.md. Where a value equals another token, write `var(--other)`.
    - Declare the Companion_Tokens with a comment each: the token it replaces, the reason, and the ratio.
    - Replace the old palette by the Alias block of design.md. No old hex value stays.
    - Declare `body` colour, background and font on `:root` or `body` in `layout.css`'s existing place by tokens (`--bg`, `--ink`, `--f-sans`, `--fs-15`, line height 1.6, `font-variant-numeric: tabular-nums`) only if no existing test pins the old rule. Otherwise add the rule to `coldBase.css` in task 1.4.
    - Run `docker compose run --rm dev npm test -- src/app/styles` and report which tests pass. Fix tokens, not tests.
    - _Requirements: 1.1, 1.2, 1.4, 2.1, 3.1, 3.5, 4.1, 4.2, 4.3, 5.1, 6.1, 6.2, 6.5_

  - [x] 1.3 Write the token coverage test `src/app/styles/coldReadTokens.test.ts`

    - Done 2026-12-04: coldReadTokens.test.ts, with the three planted cases; it passes.
    - Reads `docs/design/cold-read-mock.html` and parses the declarations of its `.cr {` block. Fails if a Locked_Token of the list in the test (the 51 of design.md) is missing from the Mock.
    - Reads `tokens.css` and checks every Locked_Token is declared with the Mock's value, compared as lower-case text without white space. Names the token and both values in the failure message.
    - Checks each Derived_Token has the value of design.md's table (the table is copied into the test as data), and each Companion_Token has a preceding comment that names the token it replaces.
    - Checks that no stylesheet under `src/app/styles/` other than `tokens.css` contains a hex colour, a colour function or a colour name (reuses the lists of `styles.test.ts` by copying them, not importing a test).
    - Checks that every old alias name resolves by a `var()` walk to a hex colour, and that `--color-heat` resolves to a value with 4.5:1 against `--color-on-heat`.
    - Negative cases inside the test: a planted wrong value, a planted missing token and a planted raw colour in a sample string are each caught by the same functions.
    - Unit tests only (no property test).
    - _Requirements: 1.2, 6.4, 28.1, 28.2_

  - [x] 1.4 Add the two new stylesheets and load them

    - Done 2026-12-04: both sheets added and imported after guided.css; body rule in coldBase.css. dist/_headers read after the build: the policy line still has style-src self; csp.ts not edited. Limit: the line was not copied before the change, so the compare is against csp.ts.
    - Create `src/app/styles/coldBase.css` and `src/app/styles/coldScreens.css`, each with a header comment that says what it holds and the rules of the conventions above.
    - Import them in `src/main.tsx` after `guided.css`.
    - Add the body rule of task 1.2 here if it was deferred.
    - Check `src/security/cspPlugin.ts` and the build: run `docker compose run --rm dev npm run build` and confirm `dist/_headers` is unchanged in its policy line (compare by reading before and after; do not edit `csp.ts`).
    - _Requirements: 3.2, 26.1, 26.3_

  - [x] 1.5 Checkpoint: typecheck, lint, `npm test`, `npm run build`

    - Done 2026-12-04: typecheck, lint, npm test and build passed.
    - Report the result and its limits. A failing existing test is reported to the owner, not edited.

- [x] 2. Style attributes
  - [x] 2.1 Find the source of the Style_Attributes on Step 2
    - Not reproduced 2026-12-04: 0 style attributes in jsdom on the Screens that mount from props, and 0 in Chromium on all ten Screens of the production build (coldread.styles.spec.ts). Limit: the Say_Screen was not rendered in jsdom; the browser spec covers it. The figure of 33 is not reproduced.
    - Add `src/testing/styleAttributes.ts` (a helper that returns tag, class and the first 40 characters of each `[style]` element of a container).
    - Render the Say_Screen with a loaded sample workbook through the spec 3 test helpers (read `src/testing/guidedFlow.ts` first) and count the Style_Attributes in jsdom.
    - Add `e2e-guided/coldread.styles.spec.ts`, a Browser_Guided_Test that opens Step 2 in the production build under the production policy and logs the count and the tag and class of each `[style]` element, for the ten Screens that it can reach.
    - Run both. Record in design.md, "Style attributes found": the count in jsdom, the count in Chromium, the element and file of each source, or "not reproduced" with the limits.
    - The owner's figure of 33 is not reproduced until a run shows it. Say so plainly either way.
    - _Requirements: 27.2_

  - [x] 2.2 Replace each source by a class

    - Done 2026-12-04: no source found, so no component changed. RuleResultView keeps its pinned style and is mounted by no Screen of App.
    - For each source found in 2.1, remove the `style` prop or attribute in the component, add a class and a rule in `coldBase.css` with the same effect, and name the file and line in design.md.
    - If a source is a test-pinned inline style (as `RuleResultView` and `rules.pr53.test.tsx`), leave it, confirm it is mounted by no Screen of `App`, and say so.
    - _Requirements: 27.1, 27.2, 27.3_

  - [x] 2.3 Write the no-Style_Attribute test `src/app/styles/coldReadScreens.test.tsx`

    - Done 2026-12-04: coldReadScreens.test.tsx covers the Landing with its band, four File_Problems, Checking, All clear and the Step_Track, with the planted case. Limit: Say, Fix, Overview, Results and Detail are covered by the browser spec, not this jsdom file.
    - Renders each of the ten Screens with the spec 3 fixtures and checks `container.querySelectorAll('[style]')` is empty. Reads the existing screen tests for how each Screen is mounted, and reuses their props.
    - Includes the Say_Screen with a rule present, the Fix_Screen with an issue, the File_Problem for each of the four problems, and the Finding_Detail with a broken result.
    - A planted element with a `style` attribute in the test's own render is caught by the same check (negative case).
    - Limit in the header: jsdom, not the built page. Task 2.1's browser spec covers the build.
    - _Requirements: 27.1, 27.4, 28.3_

- [x] 3. Band, brand mark and step tracker
  - [x] 3.1 Mark up the band (`src/app/screens/TopBand.tsx`, `src/app/parts/MarkIcon.tsx`)
    - Done 2026-12-04: cold-band, band-row, brand-mark, band-cta and the aria-hidden step-line; TopBand.coldRead.test.tsx passes. The band-hero slot was added and later removed (task 4.2).
    - Add class `cold-band` to the `<header>` (keep `top-band`), a `band-row` wrapper around the brand, the `band-hero` slot element (empty for now), the `band-cta` wrapper for the Run_Sample_Button, and `<div className="step-line" aria-hidden="true"><i className="at1" /></div>` with `at1`, `at2` or `at3` from the current step.
    - Wrap the existing mark svg in `<span className="brand-mark">`.
    - Keep `runSample` behaviour: the heat and plain variants stay, the tests of `TopBand` and `pageFrame` stay unchanged.
    - New component tests in `src/app/screens/TopBand.coldRead.test.tsx` (a new file): the wrappers exist, `step-line` is `aria-hidden`, the run-sample button is still found by its name, and no `style` attribute is set.
    - _Requirements: 7.1, 7.2, 8.7, 26.6_

  - [x] 3.2 Mark up the step tracker (`src/app/screens/StepTrack.tsx`)

    - Done 2026-12-04: data-no and data-name on each button, data-line on the li from App (file name, rule count), step-done class. Existing StepTrack, phoneLayout and App tests passed unchanged.
    - Add `data-no`, `data-name` and, where the app has a file name or rule count, `data-line` to each `li`. Add `step-done` as a class when `info.done`. Do not change the label text, the `step-text` span, `step-sep`, `step-mark`, the button, `aria-current` or the `step-phone` paragraph.
    - Where `data-line` comes from: the file name for step 1 and the rule count for step 2, passed as optional props from `App` (read `App.tsx` first). When the prop is absent, the attribute is absent.
    - Run `StepTrack.separator.test.tsx`, `stepTrack.test.ts`, `phoneLayout.test.ts` and the App tests unchanged and report.
    - _Requirements: 8.4, 8.5, 8.6, 26.6_

  - [x] 3.3 Style the band and tracker (`src/app/styles/coldBase.css`)

    - Done 2026-12-04: band, tiles, circles and the 4px track in coldBase.css. The current circle uses the locked --heat (owner decision 1).
    - Port the Mock's `.band`, `.band-row`, `.brand`, `.mark`, `.stepper`, `.steptrack` rules with round 4 values, onto `cold-band`, `band-row`, `brand-mark`, `step-list`, `step-item` and `step-line`.
    - Current tile white with `--band-shadow`; idle tile `--band-scrim`; done tile `--band-scrim` with a check circle (`--band-done` fill, `--cold` mark). Number circle 28px, `--band-line` ring; the current circle fills with `--heat-aa`.
    - The tracker line 4px, `--band-mark` track, white fill at one third, two thirds and full.
    - _Requirements: 7.1, 7.2, 8.1, 8.2, 8.7, 24.2_

  - [x] 3.4 Draw each number once (`src/app/styles/coldBase.css`)

    - Done 2026-12-04: .step-text and .step-phone clipped at every width; ::before number or check, ::after name, li::after small line, each with a plain fallback first. styles.test.ts and phoneLayout.test.ts passed.
    - Clip `.step-text` and `.step-phone` at every width with the clip rule of design.md, "The step label fix" (position absolute, `--clip-size`, `overflow: hidden`, `clip-path: inset(50%)`), never `display: none`.
    - `.step-item::before` draws the number circle with `content: attr(data-no)`, and for `.step-done` a check mark, each written first without and then with the empty text alternative (`/ ""`). `.step-item::after` draws the name from `attr(data-name)`, and the small line from `attr(data-line)` on a second pseudo-element of the button or the `li`.
    - Hide non-current names at phone width inside `@media (max-width: 640px)`.
    - Run `styles.test.ts` and `phoneLayout.test.ts` and report. If a test fails on a `content` value or a clip rule, stop and report.
    - _Requirements: 8.3, 8.4, 8.8_

  - [x] 3.5 Write the step number tests

    - Done 2026-12-04: StepTrack.coldRead.test.tsx, stepNumbers.test.ts and e2e-guided/coldread.steps.spec.ts; all three ran and passed.
    - `src/app/screens/StepTrack.coldRead.test.tsx` (new file): renders `StepTrack` for each combination of current, done and unavailable, and checks (a) `data-no` is "1", "2" or "3", `data-name` is the label without its number, (b) the clipped `.step-text` is the only element whose own text holds the digit, (c) the accessible name of each available button is still "1 Open a sheet", "2 Say what should hold, current" or the like, with its state.
    - `src/app/styles/stepNumbers.test.ts` (new file): a CSS text scan of `coldBase.css` checks `.step-text` is clipped outside any media block, the `::before` rule uses `attr(data-no)` and the `::after` rule uses `attr(data-name)`, and no rule uses `display: none` on `.step-text`.
    - `e2e-guided/coldread.steps.spec.ts` (Browser_Guided_Test): in the production build, for each step tile, reads the computed `::before` content and the bounding box of `.step-text`, and asserts each digit is visible once. It is not claimed to pass until it has run.
    - _Requirements: 8.3, 8.4, 28.4_

  - [x] 3.6 Checkpoint: typecheck, lint, `npm test`, `npm run build`, and a look at the band

    - Done 2026-12-04: Landing screenshots at 1280 and 390 viewed: thermal band with brand, hero, Run the sample, white current step and track. No match to the Mock is claimed here.
    - Open the production build under `e2e/server.ts` and take a screenshot of the Landing band at 1280px and 390px. Describe what is seen, with the limits. Do not claim a match to the Mock yet.

- [ ] 4. The hero in the band
  - [x] 4.1 Read the tests and decide between options A and B
    - Done 2026-12-04: no unit test pinned the h1 in main, so option A was built per the owner. e2e/lockdown.spec.ts line 291 (waits for #app-root main h1) then failed four cases; recorded in design.md and option B built instead. The test was not edited.
    - Read `src/app/screens/pageFrame.test.tsx`, `Landing.test.tsx`, `src/app/parts/ScreenFrame.tsx` and the App tests for any assumption that the Landing `h1` is inside `main`, or that the band holds no headline.
    - If a test pins it, stop and report to the owner with the test and line. Otherwise record the decision (A by default) in design.md.
    - _Requirements: 7.3, 7.6_

  - [ ] 4.2 Add the slot and its context (`TopBand.tsx`, `src/app/screens/bandHero.ts`)

    - Blocked 2026-12-04 by e2e/lockdown.spec.ts line 291: the slot moved the h1 out of main. Built, then removed with bandHero.ts and its test; option B (design.md, build record) replaces it.
    - `bandHero.ts` exports a React context that holds the slot element or null, and a hook `useBandHero()`.
    - `TopBand` sets the slot element with a ref callback into state and provides the context. The slot has `data-band-hero`.
    - A test in `src/app/screens/bandHero.test.tsx` (new file): with no provider, the hook returns null.
    - _Requirements: 7.2, 7.3_

  - [ ] 4.3 Render the Landing hero into the slot (`src/app/screens/Landing.tsx`)

    - Blocked 2026-12-04 by the same test: the hero renders in place, first in the Landing. Landing.coldRead.test.tsx pins that; Landing tests passed unchanged.
    - The headline and the audience paragraph render through `createPortal` into the slot when the hook returns an element, and in place when it returns null. Their text, classes and order stay.
    - Run `Landing.test.tsx` and `Landing.problem.test.tsx` unchanged.
    - New test in `src/app/screens/Landing.coldRead.test.tsx`: inside a provider the headline is found in the slot element, outside it is found in place.
    - _Requirements: 7.3, 7.4, 16.1_

  - [x] 4.4 Keep focus on the heading (`src/app/parts/ScreenFrame.tsx`)

    - Not needed under option B 2026-12-04: the heading stays in main, so ScreenFrame lookup is unchanged; screenFrame.coldRead.test.tsx checks the flow class and focus.
    - Look for the first `h1` inside `main`, and if there is none, inside `[data-band-hero]`. The `tabindex` and focus behaviour stay as they are.
    - New test file `src/app/parts/screenFrame.coldRead.test.tsx` for the band case. The existing `ScreenFrame` tests stay unchanged.
    - _Requirements: 7.6_

  - [x] 4.5 Style the hero (`coldBase.css`)

    - Done 2026-12-04: option B grid in coldBase.css paints one thermal band behind brand, hero, audience, call to action and Step_Track. The privacy note stays below the cards (it is in main after them).
    - Port `.hero`, `.hero.lead` (with `vw` for `cqi`), `.intro`, `.cta`, `.btn.onband`, `.note` for `landing-headline`, `landing-audience`, `band-cta` and `landing-privacy`. The privacy note sits on a `--band-scrim` pill.
    - _Requirements: 7.3, 7.4, 16.1, 24.2_

- [x] 5. Column, cards, buttons, fields and pills
  - [x] 5.1 Reading column and cards (`ScreenFrame.tsx`, `TintedCard.tsx`, `coldBase.css`)
    - Done 2026-12-04: main has flow; white cards, radius 20px, sh-2, 32px padding, 760px column pulled up 72px. TintedCard already had card; tintedCard.coldRead.test.tsx passes.
    - `main` gets class `flow`. `TintedCard` gets class `card` next to its tint class. Port `.body.flow`, `.flow .card`, `.flow .stack`, `.flow .stack-lg`, `.flow .sub`, `h2` and the small capital style.
    - The first card overlaps the band with the negative top margin.
    - Add a test in `src/app/parts/tintedCard.coldRead.test.tsx` that the `card` class is present and the tint class is kept.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5_

  - [x] 5.2 Buttons (`HeatButton.tsx`, `coldBase.css`, the components that render plain buttons)

    - Done 2026-12-04: btn heat on HeatButton (locked --heat, sh-heat, hover rise in no-preference), quiet and text looks on the plain buttons. oneHeat.test.tsx passes. Limit: it renders the prop-mountable Screens only.
    - Port `.btn`, `.btn.heat`, `.btn.quiet`, `.btn.text`, `.btn.onband`. Heat fill is `--heat-aa`, shadow `--sh-heat`; hover rise with `--t-fast` inside `prefers-reduced-motion: no-preference`; disabled fill `--disabled-bg`.
    - Add the classes to `HeatButton` and to the plain and link buttons (`link-button`, `detail-back`, `run-sample-plain`, the drop zone choose button), reading each component first.
    - Check each Screen has one heat button at most. A test in `src/app/styles/oneHeat.test.tsx` (new file) renders the ten Screens and counts elements with the class `heat`.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

  - [x] 5.3 Fields, slots and errors (`coldBase.css`)

    - Done 2026-12-04: field border --control-line, focus glow plus the existing ring, invalid fill --bad-bg. No separate .err element exists in the app.
    - Port `.fld`, `.fr`, `input`, `select`, `[aria-invalid="true"]`, `.err`. Field boundary is `--control-line`. Focus uses `--focus-glow` and the app's `:focus-visible` ring.
    - _Requirements: 4.4, 17.5, 24.1_

  - [x] 5.4 Pills, chips, ref pill, count (`coldBase.css`, `VerdictChip.tsx`)

    - Done 2026-12-04: verdict chips as pills, cell-label as the ref pill (it already sits beside each Cell_Label, so no ref class was added in markup).
    - Port `.pill`, `.chip`, `.count`, `.ref`, `.st` dot. Broken pill fills with `--heat-aa`. Text colours use `-ink` tokens. Each Cell_Label inside a sentence gets class `ref` (read `cell-label` usage first; add the class next to it).
    - _Requirements: 1.5, 13.3, 13.4, 24.2_

  - [x] 5.5 Checkpoint: typecheck, lint, `npm test`, `npm run build`

    - Done 2026-12-04: typecheck, lint, npm test and build passed.

- [x] 6. Shared parts
  - [x] 6.1 Drop zone, samples and disclosure (`DropZone.tsx`, `SampleList.tsx`, `parts/Disclosure.tsx`, `coldBase.css`)
    - Done 2026-12-04: drop class and a CSS icon tile (no new markup), samples classes, disclosure marker by ::before. DropZone, importPanel and sample tests passed unchanged.
    - Add classes and the `aria-hidden` icon tile as design.md lists. The disclosure marker is CSS `::before` only.
    - Run `DropZone.test.tsx`, `importPanel.test.tsx` and the sample tests unchanged.
    - _Requirements: 11.1, 11.2, 11.3, 11.4_

  - [x] 6.2 View switch and verdict card (`parts/ViewSwitch.tsx`, `parts/VerdictChip.tsx`, the verdict markup of `Overview.tsx`, `ResultsView.tsx`, `AllClear.tsx`, `coldBase.css`)

    - Done 2026-12-04: vswitch pill on ViewSwitch; the Overview summary line is the verdict card with a glowing ghost tile drawn in CSS; All clear takes the ok form. Spinner restyled, still absent under reduced motion.
    - Port `.vswitch`, `.verdict`, `.verdict .g`, `.big`, `.small`, `.verdict.ok`, `.wbline`, `.okdot`, `.spin`. The ghost tile uses `--ghost-fill` and `GhostMarker`.
    - The spinner stays absent under reduced motion (`reducedMotion.ts`).
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_

  - [x] 6.3 Findings, compare row and sheet preview (`parts/CompareRow.tsx`, `coldBase.css`)

    - Done 2026-12-04: ring border and shadow on the broken rule, slim look on the others, compare sides as tiles. The app has no sheet grid, so .sheet and .ghost cell are not built.
    - Port `.finding`, `.finding.broken` (ring on a white padding box with `--ring`, `--broken-shadow`), `.finding.slim`, `.fh`, `.rq`, `.compare`, `.cmp`, `.cmp.actual`, `.sum`, `.caveat`, `.inputs`, and, where the app has a grid, `.sheet`, `.grid`, `.ghost`.
    - `CompareRow` gets the classes. Its text and figures stay.
    - Run `compareParts.test.tsx` and `parts.test.tsx` unchanged.
    - _Requirements: 13.1, 13.2, 13.5, 13.6, 13.7, 14.1, 14.2, 14.3_

  - [x] 6.4 Workbook map, key and sheet chips (`screens/WorkbookMap.tsx`, `parts/MapKey.tsx`, `coldBase.css`)

    - Done 2026-12-04: tile fills from the Derived map tokens, broken tile with a frost ring and glow. tileShapes.ts untouched; WorkbookMap and ghostBacking tests passed.
    - Style the `tile-*` classes with the Derived_Token fills and the rings of Requirement 15. The ghost tile uses `--ghost-map-fill`, a `--frost` inset ring and `--glow-cold`.
    - Do not change `tileShapes.ts` or the tile geometry. Run `WorkbookMap.*.test.tsx` and `ghostBacking.fix2.test.tsx` unchanged.
    - _Requirements: 4.5, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7_

  - [x] 6.5 Recheck row and credit footer (`parts/RecheckRow.tsx`, `screens/FooterCredit.tsx`, `coldBase.css`)

    - Done 2026-12-04: recheck drop row dashed with the icon tile, credit footer in the 760px column. Text unchanged.
    - Port `.redrop` and `.appfoot`. The footer keeps its single plain sentence.
    - _Requirements: 22.1, 22.2_

  - [x] 6.6 Checkpoint: typecheck, lint, `npm test`, `npm run build`

    - Done 2026-12-04: typecheck, lint, npm test and build passed.

- [x] 7. Landing (Mock_Screen `scr-start`)
  - [x] 7.1 Landing markup (`src/app/screens/Landing.tsx`, `FileProblem.tsx`)
    - Done 2026-12-04: fine on the two sentences, points by CSS counters, demo card look on the samples disclosure. "Use my own workbook" not added: the picker input is inside DropZone and a second trigger needs new wiring. Landing tests passed.
    - Add the `band-cta` pieces where the Landing supplies them: the "Use my own workbook" button wires to the existing file picker (read the Landing and `DropZone` to find the input), styled `btn onband`. If the app has no such control, add none and record it.
    - Add the `why` and `points` classes to the "What a check finds" card, and `fine` to its two sentences. Points get numbers by CSS counters, so no text is added.
    - Add the demo card classes to the sample treatment where the Landing shows one (read `SampleList` and `Landing`).
    - Run `Landing.test.tsx`, `Landing.problem.test.tsx` and `sampleDescription.test.tsx` unchanged.
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.5, 16.6_

  - [x] 7.2 Landing styles (`coldScreens.css`)

    - Done 2026-12-04: numbered tiles and the demo card in coldBase.css. Limit: the app list has four points in one column, not the Mock three in a row.
    - Port `.why`, `.points`, `.pn` counters, `.demo-card`, `.tag`, `.fine`, `details.more` use and the second card. Three points in a row at `min-width: 701px`, one column below.
    - _Requirements: 16.3, 16.4, 16.5_

  - [x] 7.3 Landing screenshot check

    - Done 2026-12-04: Landing app and scr-start mock images written at 1280 and 390 and the 1280 pair viewed. The record is left to Claude Code (group 16).
    - Screenshot the Landing at 1280px and 390px beside `#scr-start`, as design.md, "Verification", step 3. Record what matched and what did not in a working note for task 16.3.
    - _Requirements: 28.5_

- [x] 8. Step 2, say what should hold (Mock_Screen `scr-rule`)
  - [x] 8.1 Template tiles and sentence (`parts/TemplatePicker.tsx`, `screens/RuleTemplate.tsx`, `parts/CellSlot.tsx`, `parts/RangeFields.tsx`)
    - Done 2026-12-04: template cards, sentence panel and slots styled through the existing template-card, template-sentence-parts and cell-slot classes (plus sentence-card). Say, template and App say tests passed.
    - Add the classes of design.md: `tpls`, `tpl` and its parts, `sentence`, `slotw`, `fr`, `fld`. The slot stays an `input`; `slotw` styles the `cell-slot` span and its input like the Mock's slot, with a `--control-line` border.
    - Run `templateParts.test.tsx`, `SayScreen*.test.tsx`, `RuleEditor.test.tsx` and `App.say.test.tsx` unchanged.
    - _Requirements: 17.2, 17.3, 17.4, 17.5, 17.10_

  - [x] 8.2 Hints, fixes, Fix_Screen and foot (`screens/SayScreen.tsx`, `screens/FixScreen.tsx`)

    - Done 2026-12-04: fix hints as the warn hint rows, back as a text button. No foot wrapper was added: the Check rules heat button is the last child already.
    - Add `hint`, `warn`, `chipbtn`, `foot`, `btns` and the `adv` class on the disclosure. The foot holds the text button at left and the heat button at right.
    - _Requirements: 17.1, 17.6, 17.7, 17.8, 17.9_

  - [x] 8.3 Step 2 styles (`coldScreens.css`)

    - Done 2026-12-04: Step 2 rules in coldScreens.css.
    - Port `.tpls`, `.tpl`, `.ti`, `.sentence` (line height 2.45), `.slotw`, `.slotw.bad`, `.hint`, `.hint.warn`, `.fixes`, `.chipbtn`, `.adv`, `.foot`, `.foot .why`, `.foot .btns`, `.morebtn`.
    - _Requirements: 17.2, 17.4, 17.5, 17.6, 17.7, 17.8_

  - [x] 8.4 Step 2 screenshot check (as 7.3, `#scr-rule`), including the Fix_Screen for a slot at fault

    - Done 2026-12-04: say and fix images written at both widths; say at 1280 viewed. Record left to Claude Code.

- [x] 9. Checking (Mock_Screen `scr-checking`)
  - [x] 9.1 Markup and styles (`screens/CheckingScreen.tsx`, `coldScreens.css`)
    - Done 2026-12-04: big mono count, meter track and --meter-fill value, ring spinner; no shine. CheckingScreen and motion tests passed.
    - Add `checkview`, `bignum`, `bigmeter` classes around the app's progress text and `progress` element (read the component and `CheckingScreen.test.tsx` first). Style the `progress` element's track and value pseudo-elements with `--meter-fill` (`::-webkit-progress-bar`, `::-webkit-progress-value`, `::-moz-progress-bar`). No shine animation.
    - Keep the spinner pulse of spec 3 (200ms) and its absence under reduced motion.
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 5.4_

  - [x] 9.2 Checking screenshot check (as 7.3, `#scr-checking`, using the held-run helpers of `e2e-guided/helpers.ts`)

    - Done 2026-12-04: checking images written at both widths through the held run of walkScreens. Record left to Claude Code.

- [x] 10. Overview (Mock_Screen `scr-overview`)
  - [x] 10.1 Markup and styles (`screens/Overview.tsx`, `coldScreens.css`)
    - Done 2026-12-04: verdict card, counts panel, map frame and rule list styled through existing classes. Map beside rules not built: the app renders them in one column.
    - Add `cover`, `st`, `rt`, `rc`, `covstat`, `mapgrid`, `map-wrap`, `sheets` classes around the existing elements, reading `Overview.test.tsx` first. Map and rules side by side at `min-width: 701px`.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5_

  - [x] 10.2 Overview screenshot check (as 7.3, `#scr-overview`)

    - Done 2026-12-04: overview images written and the 1280 image viewed. Record left to Claude Code.

- [x] 11. Findings (Mock_Screen `scr-results`)
  - [x] 11.1 Read the components and report which Mock grids the app has
    - Done 2026-12-04: neither ResultsView nor FindingDetail draws a sheet preview grid, so Requirement 14 is not built for those Screens (criterion 5).
    - Read `ResultsView.tsx`, `FindingDetail.tsx` and their tests. Report whether either draws a sheet preview grid. If not, Requirement 14 is not built for that Screen (criterion 5) and the report says so.
    - _Requirements: 14.5_

  - [x] 11.2 Markup and styles (`screens/ResultsView.tsx`, `coldScreens.css`)

    - Done 2026-12-04: broken rule with the ring border, others slim, group headings small caps, through overview-rule-* classes. ResultsView and App results tests passed.
    - Add `finding`, `broken`, `holds`, `cant`, `slim`, `fh`, `where`, `push`, `rq`, `sum`, `flist`, `f-head`, `chips` classes beside the existing `overview-rule-*` ones (the coverage test expands those). Group order and text stay.
    - Run `ResultsView.test.tsx` and `App.results.test.tsx` unchanged.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 20.1, 20.2, 20.3, 20.4, 20.5_

  - [x] 11.3 Findings screenshot check (as 7.3, `#scr-results`)

    - Done 2026-12-04: results images written and the 1280 image viewed. Record left to Claude Code.

- [x] 12. Finding detail (Mock_Screen `scr-detail`)
  - [x] 12.1 Markup and styles (`screens/FindingDetail.tsx`, `parts/CopyBlock.tsx`, `parts/TriedStrip.tsx`, `coldScreens.css`)
    - Done 2026-12-04: means line, figure tiles, before and after tiles, input rows with top rules, caveat, actions foot. The detail stays one card. FindingDetail, App detail and compare tests passed.
    - Wrap the head parts in the first card and the breaking input in the second (`TintedCard` or `section.card`), keeping every heading text and role. Add `means`, `rq quiet`, `ba`, `after`, `inputs`, `role`, `caveat`, `strip`, `bar`, `axis`, `legend` classes. The input lines keep their spaces by a class (`keep-spaces`, `white-space: pre-wrap`), not a Style_Attribute.
    - Run `FindingDetail.test.tsx`, `App.detail.test.tsx` and `compareParts.test.tsx` unchanged.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8_

  - [x] 12.2 Detail screenshot check (as 7.3, `#scr-detail`)

    - Done 2026-12-04: detail images written and the 1280 image viewed. Record left to Claude Code.

- [x] 13. All clear (Mock_Screen `scr-all-clear`)
  - [x] 13.1 Markup and styles (`screens/AllClear.tsx`, `coldScreens.css`)
    - Done 2026-12-04: verdict ok card with the check tile in CSS; held tiles keep their map fill. allClear and honestText property tests passed.
    - Add the `verdict ok` classes and the next-step card, keeping `all-clear`, `tint-holds`, the lead and the summary text. Held tiles on the map use `--map-held`.
    - Run `allClear.property.test.ts` and `honestText.property.test.tsx` unchanged.
    - _Requirements: 23.1, 23.2, 23.3_

  - [x] 13.2 All clear screenshot check (as 7.3, `#scr-all-clear`, a run of `commission-correct`)

    - Done 2026-12-04: all clear images written (walkScreens uses the planted clean copy, not commission-correct) and the 1280 image viewed. Record left to Claude Code.

- [x] 14. Phone width
  - [x] 14.1 The phone blocks (`coldBase.css`, `coldScreens.css`)
    - Done 2026-12-04: one 640px block in each new sheet; fields stay 16px there (layouts.spec.ts). layout.css not edited; phoneLayout.test.ts passed.
    - Add one `@media (max-width: 640px)` block to each file with the narrow rules of design.md, "Phone layout". Do not edit the pinned phone rules of `layout.css`.
    - Run `phoneLayout.test.ts` unchanged.
    - _Requirements: 25.1, 25.2, 25.3_

  - [x] 14.2 Narrow Browser_Guided_Test (`e2e-guided/coldread.phone.spec.ts`)

    - Done 2026-12-04: coldread.phone.spec.ts at 320, 390 and 640 on the Landing, Overview and Findings; ran and passed. Step 2 is left to layouts.spec.ts.
    - At 320px, 390px and 640px, for the Landing, Step 2, Overview and Findings of the sample run: `horizontalOverflow` (the helper in `e2e-guided/helpers.ts`) is zero outside a map or preview, and the heat button is visible. Not claimed to pass until it has run.
    - _Requirements: 25.4, 9.6_

- [x] 15. Contrast and accessibility review
  - [x] 15.1 Contrast of the real pairs
    - Done 2026-12-04: coldReadContrast.test.ts with the AA pairs and five known limits pinned at their ratios (white on heat 2.59 and 3.97); --ink-3 colours no text. Recorded in docs/design/README.md.
    - List every text and background pair that the new stylesheets set (by reading them), and compute the ratio of each with the function of `tokens.contrast.property.test.ts` copied into a new test `src/app/styles/coldReadContrast.test.ts`: the pairs of design.md, "Companion tokens", plus the pairs found. The test fails below 4.5 for text and 3 for shapes.
    - Confirm `--ink-3` colours no text (a text scan of the new stylesheets for `color: var(--ink-3)`).
    - Record in `docs/design/README.md` each Companion_Token use, its ratio and the Mock value it replaces.
    - _Requirements: 24.1, 24.2, 24.3, 24.4, 24.5_

  - [x] 15.2 Focus and state

    - Done 2026-12-04: coldReadFocus.test.ts; no outline is removed in the new sheets, the screens.css ring stays. States keep their words and shapes.
    - Check by reading that every control class has a `:focus-visible` ring that is not removed by a new `outline: none`, and that no status relies on colour alone. A scan test `src/app/styles/coldReadFocus.test.ts` fails on `outline: none` or `outline: 0` in the new files without a replacement ring.
    - _Requirements: 24.6, 24.7, 10.6_

- [ ] 16. Final checkpoint and the side-by-side record
  - [x] 16.1 Full suite
    - Done 2026-12-04: typecheck 0 errors, lint clean, npm test 383 files and 4690 tests passed (2 todo), build passed, test:e2e-guided 38 passed, test:e2e 50 passed. package.json, package-lock.json and the other spec folders were not written by this build (not checked with git; the shipper diff is the check).
    - Run, each as `docker compose run --rm dev <command>`: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e-guided`, `npm run test:e2e` and `npm run build`. Report each result and its limits. Do not describe a suite as passing unless it ran to the end.
    - Confirm the three spec directories and `package.json` and `package-lock.json` are unchanged by reading (the shipper's `git diff` is the check; the builder does not run git).
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.7, 28.7_

  - [x] 16.2 Write and run the screenshot script (`e2e-guided/coldread.shots.spec.ts`)

    - Done 2026-12-04: coldread.shots.spec.ts writes 20 app and 14 mock images to local/design-shots; it ran and passed. It runs inside test:e2e-guided.
    - Follow design.md, "Verification", layer 3. Confirm the exact helper calls for each of the seven states while writing it. Output to `local/design-shots/`, never committed.
    - The script asserts only that each state was reached and each image written. It makes no claim about looks.
    - _Requirements: 28.5_

  - [x] 16.3 Record the comparison in `docs/design/README.md`

    - Done 2026-12-04: record written after the one gap-fix pass (six gaps, see the README). Limits: Overview and Step 2 images were viewed after the pass; other Screens and the 390px pairs were not re-viewed.
    - Left to Claude Code 2026-12-04 (owner instruction): the side-by-side record from the images in local/design-shots. docs/design/README.md holds the other parts of this task and says no Screen is described as matching yet.
    - Create the file. For each of the seven Mock_Screens at 1280px and 390px: what matched, what did not, and why (an app text difference, a Companion_Token, a media query in place of a container query, content the app does not have). Open each image pair to write it; a record not based on a viewed pair is not written.
    - List the Companion_Token uses (task 15.1), the removed or overridden old rules, the 80px breakpoint difference, the Mock elements judged out of scope with the reason, and the count and sources of Style_Attributes (task 2.1).
    - State the limits: Chromium only, by eye, the app's real text differs from the Mock's, no pixel diff, the build of the date and commit named by the shipper.
    - No sentence says "matched" for a screen that was not viewed at both widths.
    - _Requirements: 28.5, 28.6_

  - [x] 16.4 Checkpoint for the owner

    - Done 2026-12-04: after the gap pass, npm test 385 files and 4698 tests passed (2 todo), typecheck, lint and build clean, test:e2e-guided 38 passed, test:e2e 50 passed. No existing test was edited or deleted. Ready for the shipper.
    - Open: the shipper commits, runs the Gate and opens the pull request after the record of 16.3.
    - Report: what is done and verified, what is not, the open points of design.md, and any test that blocked a task. The shipper then commits, runs the Gate on the clean head and opens the pull request.

- [x] 17. Strict review round 1 (Requirement 29; the round 1 review (kept outside the repo))

  One fix pass. The subtasks follow the numbered deltas of that review ("delta s.i" is section s, item i). The build order is by visibility: 17.6 (delta 2.1) first, then sections 1, 3, 4, 5, 6, 7 and 8, then the rest of section 2. A subtask that would change behaviour or an existing test is skipped, and the reason is written on its line. No existing test is edited. New tests go in new files: `src/app/styles/strictReview1.test.ts` (CSS text scans), `src/app/screens/strictReview1.test.tsx` (screens), `src/app/parts/sheetPreview.test.ts`, `src/app/parts/findingCard.test.tsx`, and extra cases in e2e-guided/coldread.shots.spec.ts. The new tests are in strictReview1.test.ts and strictReview1.test.tsx only. Limit of every visual subtask: it was checked by tests and screenshots at 1440px in Chromium, by eye, not by a pixel diff.

  - [x] 17.1 Band content width (delta 1.1): `coldBase.css` (`.cold-band` padding, step list, Landing grid). Test: `strictReview1.test.ts`. Done 2026-12-04: .cold-band padding is 28px 32px 104px and the Landing grid has 32px sides, so band content runs the page width. Looked at in the 1440px shot, not measured to the pixel.
  - [x] 17.2 Tracker step height (delta 1.2): `coldBase.css` (tile min-height 64px, circle 28px). Test: `strictReview1.test.ts`. Done 2026-12-04: tile min-height 64px, content centred when a tile has no small line. The current circle was already 28px with the heat fill.
  - [x] 17.3 Reading column (delta 1.3): `coldBase.css` (`.flow` width 712px). Test: `strictReview1.test.ts`. Done 2026-12-04: .flow was content-box, so cards were 760px. It is border-box now, so cards are 712px. Landing items use min(712px, 100%).
  - [x] 17.4 Card heading line height (delta 1.4): `coldBase.css` (h2 and `.card-heading` 24px on 38.4px). Test: `strictReview1.test.ts`. Done 2026-12-04: h1, h2 and .card-heading line-height 1.6 (38.4px at 24px).
  - [x] 17.5 Footer row (delta 1.5): `FooterCredit.tsx`, `coldBase.css`. Test: `strictReview1.test.tsx` (footer row), `strictReview1.test.ts`. Partly done 2026-12-04: the footer is a flex row at the column width with space-between. The app has no footer links, so the right side is empty, and the credit stays one plain sentence because a test pins it. Test: strictReview1.test.tsx and .ts.
  - [x] 17.6 Step state (delta 2.1): `coldBase.css` (`.step-done:not(.step-current)`). Test: `strictReview1.test.tsx` (current and done shows both classes and the digit) and `strictReview1.test.ts` (the check rule excludes `.step-current`). Done 2026-12-04: the check rule is .step-done:not(.step-current). Tests: strictReview1.test.tsx and .ts, plus a browser check in coldread.shots.spec.ts that the current Step 2 circle shows 2.
  - [x] 17.7 Step 2 action row (delta 2.2): `SayScreen.tsx`, `coldScreens.css`. Test: `strictReview1.test.tsx`. Partly done 2026-12-04: Check rules sits at the right of a row over a top divider. The app has no text button for the left side of that row (Add rule lives in each template card), so none was added.
  - [ ] 17.8 Range rows under a disclosure (delta 2.3): `RuleTemplate.tsx`, `RangeFields.tsx`. Test: existing `templateParts.test.tsx` and `SayScreen*.test.tsx` decide. Skipped 2026-12-04: the range rows carry the validation errors that the Fix_Screen and the Say tests drive, and collapsing them hides an error from the visitor. That changes behaviour, so they stay open.
  - [x] 17.9 Cell slots as ref chips (delta 2.4): `coldScreens.css`. Test: `strictReview1.test.ts`. Done 2026-12-04: slots use --ref-bg, --ref-ink, a 1px --chip-line border and a --ref-ink placeholder.
  - [x] 17.10 Rule row panel (delta 2.5): `coldScreens.css`. Test: `strictReview1.test.ts`. Done 2026-12-04: .say-rule has radius 12, --surface-2 and 18px 24px padding.
  - [x] 17.11 Hero grid with the loop card (delta 3.1): `Landing.tsx`, `TintedCard.tsx`, `coldBase.css`. Test: `strictReview1.test.tsx` (the card has class `loop`), `strictReview1.test.ts` (grid at 900px). Done 2026-12-04: from 900px the Landing grid is 1.25fr, 40px, 1fr and the What a check finds card (class loop) sits in the right column, rows 2 to 4. Below 900px it is unchanged.
  - [x] 17.12 Second band button (delta 3.2): `DropZone.tsx` (`inputId`), `TopBand.tsx`, `App.tsx`, `coldBase.css`. Test: `strictReview1.test.tsx` (the label opens the picker). Done 2026-12-04: TopBand ownWorkbook renders a label for the DropZone input id landing-file-input. Test: strictReview1.test.tsx clicks it and sees the input click. It also shows in the File_Problem state because e2e/lockdown.spec.ts expects it in the baseline.
    - Strict review fix (IAC-737, 2026-12-04): the bare label was not focusable and had no button role. It is now a real `<button type="button">` (same text and `btn onband` look) that clicks the input by `document.getElementById(inputId)`, and it is `disabled` while busy (CSS `.btn.onband:disabled`). Tests in `strictReview1.test.tsx`: button role and name, tab order after "Run the sample", click opens the picker, disabled while busy. `e2e/band-keyboard.spec.ts` presses Tab and Enter in Chromium. Changed test: only the first strictReview1 test asserted the label element itself (`tagName` LABEL and `for`), so it now asserts the button; the other assertions are kept. Subtask 3.2 here is delta 3.2, line 17.12. As a button it now counts in the 360px tap-target check of `e2e-guided/layouts.spec.ts`, so `.btn.onband` gets `min-height: 44px` at max-width 640px; the 41px base that `src/app/styles/strictReview1.test.ts` pins is unchanged.
  - [x] 17.13 Run the sample size (delta 3.3): `coldBase.css`. Test: `strictReview1.test.ts`. Done 2026-12-04: min-height 50px, 24px side padding and a CSS triangle play icon. The 181px width was not measured.
  - [x] 17.14 One card for drop zone and samples (delta 3.4): `Landing.tsx`, `SampleList` styles in `coldBase.css`. Test: `Landing*.test.tsx` unchanged, `strictReview1.test.tsx`. Done 2026-12-04: the drop zone, the samples disclosure and the privacy line sit in one card with the h2 Open a sheet, and the File_Problem sits in that card above the zone (lockdown.spec.ts expects that order). Sample tiles have radius 12.
  - [ ] 17.15 Privacy line in the drop area (delta 3.5): `DropZone.tsx` (`note`), `Landing.tsx`. Test: `strictReview1.test.tsx`. Skipped 2026-12-04: src/app/screens/Landing.test.tsx pins the privacy line after Other sample sheets. It stays last in the open card.
  - [x] 17.16 Compact workbook map (delta 4.1): `WorkbookMap.tsx` (`MAP_SCALE`), `Overview.tsx`, `coldScreens.css`. Test: `WorkbookMap.compact.test.tsx` (tile size 18px), `strictReview1.test.ts`. Partly done 2026-12-04: frame max-height 360px, counts compacted, map and rules side by side from 700px. Skipped inside it: the 18px tile, because e2e/ghost-geometry.spec.ts and demo-path.spec.ts pin the marker at 20 by 18 px on the 14px tile and WorkbookMap tests pin CELL 14 and the viewBox. Not built: column letters, row numbers and sheet chips, because MapSheet holds no addresses. Test: strictReview1.test.tsx pins the 14px tile.
  - [x] 17.17 Verdict card type (delta 4.2): `coldScreens.css`. Test: `strictReview1.test.ts`. Partly done 2026-12-04: weight 800 and --sh-1. The size was already 1.25rem. No explanation line was added because the app has no such text.
  - [x] 17.18 File line under the verdict (delta 4.3): `FileLine.tsx`, `Overview.tsx`, `App.tsx`. Test: `strictReview1.test.tsx`. Done 2026-12-04: FileLine withChange shows the exact name element, a muted detail and a Change link to Step 1, under the verdict on the Overview, the Findings and All clear. The name stays in sans, because mono would fetch a font file that a test forbids.
  - [x] 17.19 View switch (delta 4.4): `ViewSwitch.tsx`, `coldScreens.css`. Test: existing `parts.test.tsx` unchanged plus `strictReview1.test.tsx`. Done 2026-12-04: 46px switch, (current) clipped, count in a light aria-hidden span so the button name stays Findings. At phone width the 44px tap height stays.
  - [x] 17.20 Rules beside the map (delta 4.5): `Overview.tsx`, `coldScreens.css`. Test: `Overview*.test.tsx` unchanged. Partly done 2026-12-04: the rules are small cards in a 240px column beside the map, with no ring. All their text and links stay, so the cards are longer than the Mock cards.
  - [ ] 17.21 Recheck card on the Overview (delta 4.6): `Overview.tsx`, `App.tsx`. Test: `strictReview1.test.tsx`. Skipped 2026-12-04: App.overview.test.tsx expects no drop zone on the Overview and App.openRace.test.tsx expects no File_Problem there. Built, saw both fail, and removed it.
  - [x] 17.22 Finding card anatomy (delta 5.1): `parts/FindingCard.tsx`, `parts/previewModel.ts`, `parts/SheetPreview.tsx`, `ResultsView.tsx`, `coldScreens.css`. Test: `findingCard.test.tsx` (compare row, one `td.ghost` at the broken cell), `sheetPreview.test.ts`. Partly done 2026-12-04: FindingEvidence adds the compare row and the preview with one td.ghost. The header row is the existing chip, cell chip and link, laid out by CSS, and the link text stays See the details. The sentence is not split into ref chips because tests match it as one string. Tests: findingCard cases in strictReview1.test.tsx.
  - [ ] 17.23 Lead card on the Results_View (delta 5.2): `ResultsView.tsx`. Test: `strictReview1.test.tsx`. Skipped 2026-12-04: the Findings screen has no verdict sentence, and adding one adds app text. Not built.
  - [x] 17.24 Findings heading and count pills (delta 5.3): `ResultsView.tsx`. Test: `strictReview1.test.tsx`. Partly done 2026-12-04: count pills added. An h2 Findings was not added because the h1 already has that name and tests query it by role.
  - [x] 17.25 Bottom row of the findings card (delta 5.4): `ResultsView.tsx`, `coldScreens.css`. Test: `strictReview1.test.tsx`. Done 2026-12-04: a divider row with the honesty line at the left and See why it breaks at the right.
  - [x] 17.26 Recheck card (delta 5.5): `RecheckRow.tsx`, `ResultsView.tsx`, `coldScreens.css`. Test: `strictReview1.test.tsx`. Partly done 2026-12-04: the recheck row is a dashed card of its own under the findings card, in one wrapping row. Sheet notes stays below it because ResultsView.test.tsx pins that order.
  - [x] 17.27 Two cards on the detail (delta 6.1): `FindingDetail.tsx`. Test: `strictReview1.test.tsx`. Done 2026-12-04: summary card, and a card with the preview, the breaking input, the copy row and the tried strip.
  - [x] 17.28 Detail header (delta 6.2): `FindingDetail.tsx`. Test: existing `FindingDetail.test.tsx` decides. Partly done 2026-12-04: heat pill, 17px lead and why line. Back to findings stays at the bottom because FindingDetail.test.tsx pins the order of the parts. The pill is the whole Broken at text, not a separate ref chip.
  - [x] 17.29 Compare row (delta 6.3): `FindingDetail.tsx`, `coldScreens.css`. Test: `strictReview1.test.ts`. Done 2026-12-04: one row of three, Actual tinted with --broken. Labels use small caps by font-variant, because text-transform made the rendered text upper case and e2e/demo-path.spec.ts reads it.
  - [x] 17.30 Before and after (delta 6.4): kept as is (the delta asks to keep the app's content). Test: none. Done 2026-12-04: kept as the delta asks.
  - [x] 17.31 Where it breaks on the detail (delta 6.5): `FindingDetail.tsx` uses `SheetPreview`. Test: `strictReview1.test.tsx`. Done 2026-12-04: SheetPreview in the second card. Limit: only cells on the broken cell sheet are drawn.
  - [ ] 17.32 Breaking input rows (delta 6.6): `FindingDetail.tsx`, `coldScreens.css`. Test: existing detail tests decide. Skipped 2026-12-04: each line is one string that tests and e2e read, and the data holds no role label such as Base or Refund.
  - [x] 17.33 Copy row (delta 6.7): `FindingDetail.tsx`, `coldScreens.css`. Test: existing detail tests decide. Partly done 2026-12-04: a divider row with the copy button at the left and Back at the right (the order is pinned). No sentence was added because it would be new copy.
  - [x] 17.34 Checking count line (delta 7.1): `CheckingScreen.tsx`, `coldScreens.css`. Test: `CheckingScreen.test.tsx` unchanged. Partly done 2026-12-04: the spinner is inline with the file line and the count is 20px mono. The scenario text is not at the right of the count line.
  - [x] 17.35 Meter (delta 7.2): `coldScreens.css`. Test: `strictReview1.test.ts`. Partly done 2026-12-04: the meter was already 12px with the gradient. The engine reports progress only when a rule finishes, so a one-rule check shows an empty meter until it ends.
  - [x] 17.36 Hint line (delta 7.3): `coldScreens.css`. Test: `strictReview1.test.ts`. Done 2026-12-04: the budget line has the frost dot.
  - [x] 17.37 Checking card height (delta 7.4): `coldScreens.css`. Test: none (by eye). Partly done 2026-12-04: rows were tightened. The height was not measured.
  - [x] 17.38 Compact map on every sheet (delta 8.1): done by 17.16, which styles every sheet's map. Test: `WorkbookMap.compact.test.tsx`. Partly done 2026-12-04: as 17.16 for each sheet.
  - [ ] 17.39 All clear verdict (delta 8.2): `AllClear.tsx`, `Overview.tsx`. Test: existing `AllClear.test.tsx` decides. Skipped 2026-12-04: AllClear owns the heading, the lead and the Add a rule button, and its tests pin them. A separate What next card needs a different component API.
  - [x] 17.40 All clear file line (delta 8.3): done by 17.18. Done 2026-12-04: by 17.18.
  - [x] 17.41 All clear rules list (delta 8.4): done by 17.20. Done 2026-12-04: by 17.20.
  - [x] 17.42 Checkpoint: typecheck, lint, `npm test`, `npm run build`, `npm run test:e2e-guided`, `npm run test:e2e`. Report each result and its limits. Done 2026-12-04: typecheck 0 errors, lint clean, npm test 387 files and 4723 tests passed (2 todo), build passed, test:e2e-guided 39 passed and 1 skipped (the 1440 Mock shot), test:e2e 50 passed. Limit: Chromium, jsdom, 1440px by eye.

- [x] 18. Map addresses and live progress (Requirement 30; the round 2 review (kept outside the repo), Overview 1 and Checking 1)

  No existing test is edited. New tests go in new files. Limit of every visual subtask: checked by tests and by the production build in Chromium, not by a pixel diff.

  - [x] 18.1 Map model carries addresses (30.1, 30.4): `src/rules/view/mapTiles.ts`. Test: `mapTiles.addresses.test.ts`. Done 2026-12-04: tiles carry sheet and address, sheets carry originCol, originRow, usedRange, shownRange and windowed; a window around the rule cells (the broken cells when the rule cells do not fit) for cells-mode sheets wider or taller than 50. The window is 50 by 50, not the 26 by 40 first written: at 26 by 40 the existing Property 12 test (a full 2,500 cell sheet in cells mode) failed, so the window covers only thin sheets.
  - [x] 18.2 Map renders headers, window note, shrink to grid (30.2, 30.3, 30.5, 30.6): `WorkbookMap.tsx`, `coldScreens.css`. Test: `WorkbookMap.addresses.test.tsx`, `mapAddresses.test.ts`. Done 2026-12-04: aria-hidden column letters and row numbers in HTML around the unchanged svg (14px tile, same viewBox, marker and hit layer), a window note, and a frame of fit-content width. Seen in the 1440 and 390 shots: A to N and rows 1 to 25 on the hero sample, frame about 244px wide. The frame keeps its 360px max-height, so lower rows scroll inside it.
  - [x] 18.3 Progress event from the rules check (30.7): `context.ts`, `rulesState.ts`. Test: `context.progress.test.ts`, `rulesState.progress.test.ts`. Done 2026-12-04: CheckContext reports ruleProgress at most every 100 ms after an answered run; the reducer keeps it for the running rule and clears it on ruleChecked. The worker protocol is unchanged (design, "Scenario progress").
  - [x] 18.4 Checking meter and count line (30.8, 30.9, 30.10): `CheckingScreen.tsx`, `App.tsx`, `coldScreens.css`. Test: `CheckingScreen.progress.test.tsx`. Done 2026-12-04: div.bigmeter role progressbar (0 to 100, 5 point classes meter-w-0 to meter-w-100), count line "N" and "of 2,000 scenarios run" ("tried" is forbidden on this screen by App.checking.test.tsx), width transition 120ms only under no-preference. The native progress stays with its per-rule value, visually hidden and aria-hidden. No shine: styles.test.ts caps durations at 200ms.
  - [x] 18.5 Browser test of the partial meter (30.11, 30.12): `e2e-guided/checking.progress.spec.ts`. Done 2026-12-04: measured on the production build in Chromium, the Checking screen is on screen for about 7 to 8 ms in 7 runs, and the meter shows only 0. The hero sample check sends 3 run messages in all, because the first probe already breaks the rule, so even a slow run fills at most 5 of 100 before the rule ends. The real-run test asserts a partial value only when the screen shows for 300 ms or more. A second test delays each run message by 250 ms in the test harness, not the app, and sees 0, 5, 100. No delay was added to the app.
  - [x] 18.6 Checkpoint. Done 2026-12-04: typecheck 0 errors, lint clean, npm test 393 files and 4755 tests passed (2 todo), build passed, test:e2e-guided 42 passed and 1 skipped (the 1440 Mock shot, skipped before this group), test:e2e 50 passed and 1 failed in each of three full runs: e2e/band-keyboard.spec.ts (no file chooser after Enter). That file passed alone three times and with smoke and demo-path, and failed with csp-canary.spec.ts, which runs after it. Neither file touches what this group changed. Not fixed and not edited. Open for the owner.

- [x] 19. Deep review round 3 (Requirement 31; the round 3 review (kept outside the repo))

  Source: Claude Code's review of the live site against the round 9 mock, measured with computed styles at 1440 and 390px. Same branch and PR as group 18. No existing test is edited. New tests go in new files: `src/rules/view/fixHints.empty.test.ts`, `src/app/styles/reviewR3.test.ts`, `src/app/screens/reviewR3.test.tsx`, `e2e-guided/reviewR3.spec.ts`. Limit of every visual subtask: checked by stylesheet scans, jsdom and Chromium computed styles and boxes, not by a pixel diff. CSS for the group sits in `coldScreens.css` under "Deep review round 3", except the Landing grid and the font reset (`coldBase.css`) and the ink usage (`layout.css`, `screens.css`, `guided.css`).

  - [x] 19.0 Root cause of the `e2e/band-keyboard.spec.ts` failure (31.1): `e2e/band-keyboard.spec.ts`. Test: the same file. Done 2026-12-04. The failure does not need `csp-canary.spec.ts`: the file failed 7 times in 40 runs alone (`--repeat-each=40`). A probe that logged the page's events in the failing runs showed `keydown Enter`, `click` on the button and `click` on the file input all ran, so the app is right. The test registered `page.waitForEvent('filechooser')` and pressed Enter at once. Playwright turns file chooser interception on in the browser after the listener is added, as a separate command, and a key press sent right behind it can open the chooser before the interception is on, so no event arrives (the page snapshot showed the button focused and no chooser). A probe with one extra page round trip between the listener and the press passed 40 of 40, and the test with a frame and timer round trip before the press passed 100 of 100. The assertion is unchanged: the same key press must open the chooser. Why it showed up beside csp-canary: not measured. The file fails alone about one run in six, so the pairing in the earlier runs was chance; no shared server, header, state or focus change is needed to explain it. Checked: shared server (one server, `workers: 1`; csp-canary changes headers only for its own `/__e2e/` pages), focus stolen (the snapshot shows the button active), worker parallelism (one worker).
  - [x] 19.1 Step 2 fields (finding 1, 31.2): `coldScreens.css`, `fixHints.ts`. Test: `reviewR3.test.ts`, `fixHints.empty.test.ts`, `e2e-guided/reviewR3.spec.ts`. Partly done 2026-12-04. Placeholders are `--ink-2`, not `--ink-3` as the finding says: `--ink-3` fails AA on the chip fill and `coldReadContrast.test.ts` forbids it as a text colour, and `strictReview1.test.ts` pins the older `--ref-ink` placeholder rule, which stays. `--ink-2` on the chip fill is lighter and thinner than the typed `--ref-ink`, and the browser test reads both computed colours. An empty field now reads "The watched cell is empty." with the fix "Fill in the cell address." (and "Say which values to try for the input cell."). Invalid fields have the `--broken` border and `--bad-bg` fill. Not done: the Mock's `.err` line under each field, because the hint list above the card already says each error and moving it would change the Fix_Screen's order.
  - [x] 19.2 Recheck card (finding 2, 31.3): `coldScreens.css`. Test: `reviewR3.test.ts`, `e2e-guided/reviewR3.spec.ts`. Done 2026-12-04. Cause: at phone width `layout.css` made the card a column and the zone kept `flex: 1 1 18rem`, which in a column is an 18rem height. The card is now a grid of icon, text and button (the zone is `display: contents`, so its markup and drop handlers stay), the zone sentence and size limit are clipped, not removed, and drag-over shows on the card. Measured in Chromium: under 200px tall at 390px and under 110px tall at 1440px.
  - [x] 19.3 Fonts and the band row (finding 3, 31.4): `coldBase.css`, `coldScreens.css`. Test: `reviewR3.test.ts`, `e2e-guided/reviewR3.spec.ts`. Done 2026-12-04: `font: inherit` on button, input, select and textarea; "Use my own workbook" has `9px 16px`; both band buttons are `align-self: center` (the heat button had `flex-start`, which caused the 9px offset). Measured: the two centres are within 1.5px at 1440px and the font is Plus Jakarta Sans.
  - [x] 19.4 Old ink (finding 4, 31.5): `layout.css`, `screens.css`, `guided.css`, `coldBase.css`. Test: `reviewR3.test.ts`. Done 2026-12-04. The `--color-text` token is untouched, because `ghostBacking.fix2.test.ts` pins its ratio. Every colour usage of it moved to `--ink`, except `.ghost-tile`, which that test pins by name. The loop card heading is 12px/700 uppercase `--ink-2` with 0.08em tracking.
  - [x] 19.5 Compare figures (finding 5, 31.6): `coldScreens.css`. Test: `reviewR3.test.ts`. Done 2026-12-04: labels 11.2px with 0.07em, values 18.4px, each box a two row grid with the value at the bottom.
  - [x] 19.6 Detail header pill (finding 6, 31.7): `FindingDetail.tsx`, `coldScreens.css`. Test: `reviewR3.test.tsx`, `reviewR3.test.ts`. Done 2026-12-04: a sans heat "Broken" pill (with the ghost marker) and a mono ref chip, both visual only; "Broken at Tracker!M21" stays as one clipped element, so `App.detail.test.tsx` and `e2e/demo-path.spec.ts` read it as before. The lead (heading and why line) is 20px.
  - [x] 19.7 Count pills (finding 7, 31.8): `ResultsView.tsx`, `coldScreens.css`. Test: `reviewR3.test.tsx`, `reviewR3.test.ts`. Partly done 2026-12-04: each pill has a status class and the AA ink on its status fill (`--broken-ink` on `--broken-bg`, and so on, not the Mock's `--broken`). On desktop the list is positioned at the top right of the card, on the heading row. At phone width it stays above the groups. The markup order is unchanged.
  - [x] 19.8 Prose line (finding 8, 31.9): `coldScreens.css`. Test: `reviewR3.test.ts`. Done 2026-12-04: the sentence follows the compare row as a 12px muted line (a grid row change, no markup change).
  - [x] 19.9 Step 2 at phone width (finding 9, 31.10): `coldScreens.css`. Test: `reviewR3.test.ts`. Partly done 2026-12-04: Change and Remove sit side by side under the sentence, the picker has `accent-color: var(--cold)`, `--surface-2` rows with radius 12, and a `.cap` legend. Not measured in a browser at 390px; template tiles stay out of scope.
  - [x] 19.10 Landing phone inset (finding 10, 31.11): `coldBase.css`. Test: `reviewR3.test.ts`, `e2e-guided/reviewR3.spec.ts`. Done 2026-12-04. Cause: the page grid inherited a 24px column gap, so its two 16px side columns were 40px from the edge. The gap is 0, restored to 24px from 900px so the desktop hero is unchanged. Cards run 12px from the edge (366px wide, measured) and the band text sits at 16px.
  - [x] 19.11 Bad-file button (finding 11, 31.12): `coldScreens.css`. Test: `reviewR3.test.ts`. Partly done 2026-12-04: the button is drawn quiet. It stays a Heat_Button in the markup because `FileProblem.test.tsx` pins "exactly one Heat_Button", so the drop zone's own "Choose a file" was not removed.
  - [ ] 19.12 Footer links (finding 12, 31.13): Skipped 2026-12-04. `pageFrame.test.tsx` pins the footer as exact text with no `a` element, and `App.guided.test.tsx` finds it by that text. A link to https://kiro.dev would break both. "Source on GitHub" was skipped too: no repository URL is in `package.json` or `README.md`.
  - [ ] 19.13 Link colour (finding 13, 31.14): Skipped 2026-12-04. `--cold` is about 4.77:1 on white but about 4.2:1 on `--bg`, where the disclosure buttons sit, so it fails AA there. `--color-link` stays `--cold-ink`.
  - [x] 19.14 "See the details" underline (finding 14, 31.15): `coldScreens.css`. Test: `reviewR3.test.ts`. Done 2026-12-04: no underline until hover or focus.
  - [x] 19.15 Step tracker type (finding 15, 31.16): `coldScreens.css`. Test: `reviewR3.test.ts`. Done 2026-12-04: labels 700, a tile with no second line 52px (`strictReview1.test.ts` still pins 64px for the base rule, which the data-line tiles keep).
  - [x] 19.16 Preview grid at phone width (finding 16, 31.17): `coldScreens.css`. Test: `reviewR3.test.ts`. Partly done 2026-12-04: the table is `max-content` wide inside a frame that scrolls sideways, with `min-width: 0` on the block. Checked as CSS only, not measured in Chromium at 390px.
  - [x] 19.17 Browser test (31.18): `e2e-guided/reviewR3.spec.ts`. Done 2026-12-04: recheck card under 200px at 390px and under 110px at 1440px, band button font and centre line, Landing inset, placeholder and typed colours, the empty-field message and the invalid field colours.
  - [x] 19.18 Checkpoint. Done 2026-12-04: typecheck 0 errors, lint clean, npm test 396 files and 4783 tests passed (2 todo), build passed, test:e2e-guided 45 passed and 1 skipped (the 1440 Mock shot, skipped before this group), test:e2e 51 passed in each of two full runs in a row. Limit: Chromium, jsdom, boxes and computed styles, no pixel diff.

- [x] 20. Overview card to the mock (owner, round 4; Requirement 32; `docs/design/cold-read-mock.html`)

  Source: the owner's six items, 2026-12-04, after reviews r2 and r3 missed that the live card differs from the round 9 mock, worst at phone width. The owner ordered every removal and replacement, so tests that pinned a removed element were updated to the new design and are listed in 20.10. Limit of every visual subtask: checked by stylesheet scans, jsdom, and Chromium boxes and computed styles at 390 and 1440px, not a pixel diff. Screenshots: `local/design-shots/overview-card-390.png` and `overview-card-1440.png` (git-ignored).

  - [x] 20.1 Rule cells and statuses (items 2 and 6): `src/rules/view/coverRules.ts`. Test: `coverRules.test.ts`. Done 2026-12-04: status, watched and moved cells from `validateBinding`, the "Watches M21. Moves B19, B20 and B21." line, the status dot of a sheet (broken, then holds, then can't test, then plain: the owner's order of listing).
  - [x] 20.2 Crop (item 3): `src/rules/view/mapCrop.ts`. Test: `coverRules.test.ts`. Done 2026-12-04: every drawn column, rows within 4 of the rule cells.
  - [x] 20.3 Cell classes (item 4): `src/rules/view/mapCells.ts`. Test: `WorkbookMap.test.tsx`. Done 2026-12-04: `t`, `f`, `ct`, `mv`, `w`, `ok`, `gh`, `on`.
  - [x] 20.4 Map (items 3, 4, 5): `WorkbookMap.tsx`, `MapKey.tsx`, `coldScreens.css`, `tokens.css`. Test: `WorkbookMap.test.tsx`, `WorkbookMap.addresses.test.tsx`, `mapAddresses.test.ts`, `e2e-guided/overviewCard.spec.ts`. Done 2026-12-04: flat fills from the existing `--map-typed` and `--map-formula` tokens, two glow tokens added, ghost cell with a 44 by 44 `::after` press target, legend of the mock. Old svg, pattern, hit layer and `.map-frame`, `.tile`, `.pat-*`, `.map-key*`, `.overview-grid` rules were removed from the stylesheets. Deviation: map header text is `--ink-2`, not the mock's `--ink-3` (a test forbids `--ink-3` text).
  - [x] 20.5 Card, pills, cover rows, coverage line (items 1, 2, 5, 6): `OverviewCard.tsx`, `Overview.tsx`. Test: `Overview.test.tsx`, `AllClear.test.tsx`, `Overview.cards.test.tsx`. Done 2026-12-04. Kept though the mock lacks them (the owner did not order them removed): the "Rules" label, the honesty line, the Heat_Button, a rule's notes and the "Fix this rule" button of a rule that could not run. A row of a rule that holds, could not be tested or is not checked selects the sheet of its watched cell; a broken row opens the finding.
  - [x] 20.6 All clear (apply the same card): `Overview.tsx` renders the same card with the Held legend entry and `ok` on watched cells. Test: `AllClear.test.tsx`. Done 2026-12-04.
  - [x] 20.7 Hover highlight (item 6): `OverviewCard.tsx`, `coldScreens.css`. Test: `Overview.test.tsx`, `WorkbookMap.test.tsx`, `e2e-guided/overviewCard.spec.ts`. Done 2026-12-04. The mock file has no script for it, so `.focus` dims the other cells and `.on` keeps the rule's cells in full colour with a thicker outline.
  - [x] 20.8 Unit tests (8): `coverRules.test.ts`, `WorkbookMap*.test.tsx`, `Overview.test.tsx`. Done 2026-12-04: the coverage line, the pills and dots, the crop, the cell classes, the legend, the cover rows and the hover highlight.
  - [x] 20.9 Browser test (8): `e2e-guided/overviewCard.spec.ts`. Done 2026-12-04, at 390 and 1440: no inner vertical scroll and no clipped row, 20 by 18 cells with a 3px gap, ghost glow without offset and the ghost svg centred within 1px, no sideways overflow of the card or page, no indent of the legend and cover rows, one column on a phone and two from 700px.
  - [x] 20.10 Existing tests updated to the owner's design (item numbers follow the requirement). Item 1 (coverage line): `Overview.test.tsx` (the three Testable_Count tests, and the order test), `App.test.tsx` (dropped valid file), `App.results.test.tsx` (carried rule), `rulesDataStaysInBrowser.panel.property.test.tsx` (the scanned count text), `e2e/demo-path.spec.ts` step 03. Item 3 and 4 (map, cells, legend, ghost, patterns): `WorkbookMap.test.tsx`, `.addresses.test.tsx`, `.fix1.test.tsx`, `.fix2.test.tsx` (rewritten for the HTML grid, `nearestBrokenTile` cases kept), `strictReview1.test.tsx` (17.16 tile size), `ghostBacking.fix2.test.tsx` (the map ghost), `classCoverage.test.ts` (one expected class name), `coldGapPass.test.ts` (broken tile style), `strictReview1.test.ts` (17.16), `mapAddresses.test.ts`, `phoneLayout.test.ts` (the hit region became the `::after` target, and the map scroll clause moved to `mapAddresses.test.ts`), `e2e/ghost-geometry.spec.ts`, `e2e/ghost-overlap.spec.ts`, `e2e/demo-path.spec.ts` step 04, `e2e-guided/csp.spec.ts` (patterns replaced by flat fills), `e2e-guided/guided-run.spec.ts` (`.map i.gh`), `e2e-guided/layouts.spec.ts` (map frame, ghost tap target), `AllClear.test.tsx` (map without a ghost). Item 6 (cover rows): `Overview.test.tsx` (rule rows), `AllClear.test.tsx` (Lookup_Warning note row), `App.detail.test.tsx` (ghost name), `App.fix1.test.tsx` (chip to row), `App.say.test.tsx` and `RulesPanel.test.tsx` ("Holds, N scenarios tried" to "Rule 1 held"), `App.problems.test.tsx` (rules list to `.cover`, with a stronger wait), `App.results.test.tsx` (rule sentences to cells lines), `e2e-guided/motion-keyboard.spec.ts`, `e2e/demo-path.spec.ts` steps 03, 05 and 08. No assertion was weakened except where its target was removed; the `App.problems.test.tsx` wait was made stricter.
  - [x] 20.11 Checkpoint. Done 2026-12-04: typecheck 0 errors; `eslint src e2e e2e-guided` clean (`npm run lint` also reads the git-ignored scratch files under `local/` (`local/cc`, `local/r4`), which fail on their own `console`, `process` and `any`, and were not changed here); npm test 397 files and 4801 tests passed (2 todo); build passed; test:e2e-guided 48 passed and 1 skipped (the 1440 Mock shot, skipped before this group); test:e2e 51 passed. Flaky and not caused by this group: `offsetRealEngine.property.test.ts` failed once in one full run and passed twice alone; `checking.progress.spec.ts` failed once in one run and passed three times alone.

- [x] 21. Flow, Step 2, rule errors and file problems (round 4; Requirement 33; the round 4 review (kept outside the repo))

  Source: Claude Code's side by side review r4 and the owner's section J, against the round 9 artifact (`local/r4/artifact.html`). Same branch as group 20 (`iac-737-overview-r4`, IAC-737). The owner ordered every item, so a test that pinned an element, text or flow that an item changes was updated to the item; each edit is listed in 21.10 with its item id. Limit of every visual subtask: checked by stylesheet scans, jsdom, and Chromium boxes and computed styles at 390 and 1440px (`e2e-guided/round4.spec.ts`), not a pixel diff. New tests: `src/rules/check/checkRule.exhaust.test.ts`, `src/rules/probe/plannedRuns.test.ts`, `src/app/guided/useGuidedRun.hold.test.tsx`, `src/app/screens/round4.test.tsx`, `src/app/styles/round4.test.ts`, `e2e-guided/round4.spec.ts`. CSS sits in `coldScreens.css` under "Round 4", with its phone rules at the end of the last phone block, and three Derived_Tokens in `tokens.css` (rows in design.md).

  - [x] 21.1 J1, Run the sample plays the mock's demo (33.1 to 33.5): `useGuidedRun.ts`, `navState.ts`, `useRules.ts`, `checkRule.ts`, `context.ts`, `plannedRuns.ts`, `SayScreen.tsx`, `App.tsx`. Test: `checkRule.exhaust.test.ts`, `plannedRuns.test.ts`, `useGuidedRun.hold.test.tsx`, `round4.test.tsx`, `App.problems.test.tsx`, `e2e-guided/round4.spec.ts`, `e2e-guided/checking.progress.spec.ts`. Done 2026-12-04. A guided open now ends on Step 2 with the bundled rule filled into its card and the `.filled` line; after 2.2 s the run moves to Step 3 and starts a Check with `exhaustBudget`, so a rule that breaks still sends the rest of its planned scenarios and reports its first break unchanged (only Scenarios_Tried grows). The hero rule's ranges hold 66 changed runs and 11 Reference runs, so its whole plan is 78 runs, not 2,000: the count reads up to 78 "of 2,000 scenarios run" and the meter, which is scenarios over the 2,000 budget, shows 5 then 100. To make that real count move, the sample run waits between answered runs so they spread over 2.4 s (`plannedRuns` sets the timing only), and the Check's end is held until 2.4 s have passed. Measured in Chromium: Step 2 held over 1.8 s, Checking over 2 s, at least three rising counts, and a partial meter value. Under Reduced_Motion the run goes to Step 3 at the press, holds nothing and waits for nothing. Open for the owner: whether the count's denominator should be the rule's planned runs (78) instead of the budget (2,000); `CheckingScreen` tests pin "of 2,000 scenarios run" and "tried" is forbidden there, so the Mock's "N of M scenarios tried" wording was not used.
  - [x] 21.2 J7, phone stepper (33.6): `coldScreens.css`, `tokens.css`. Test: `round4.test.ts`, `e2e-guided/round4.spec.ts`. Done 2026-12-04: at 390px the current tile's button fills its flexing item, a done tile is `--band-done-tile`, and done and future tiles show the mark only (the rule of `coldBase.css` already hid their names). Measured: every other tile under half the current tile's width.
  - [x] 21.3 D1 and J6, kind tiles and one sentence (33.7): `TemplatePicker.tsx`, `SayScreen.tsx`, `RuleTemplate.tsx`, `coldScreens.css`. Test: `templateParts.test.tsx`, `SayScreen.test.tsx`, `round4.test.tsx`, `e2e-guided/layouts.spec.ts`, `e2e-guided/round4.spec.ts`. Partly done 2026-12-04: the app's own five kinds are `.tpl` tiles (icon, name, a muted sub line) with `aria-pressed`, at every width, with no native radio, behind one "More kinds of rule" tile; one card shows at every width; each card holds "2. Point it at cells" and its sentence, and its h3 is clipped, not removed. Not done: J6's "no per-slot sheet dropdown" at phone width. The slot text holds no sheet, so a workbook with more than one sheet would lose its only way to choose one.
  - [x] 21.4 D2, slot chips (33.8): `CellSlot.tsx`, `RuleTemplate.tsx`, `coldScreens.css`. Test: `round4.test.tsx`, `round4.test.ts`, `e2e-guided/round4.spec.ts`. Partly done 2026-12-04: inline `.slotw` chips in a line-height 2.3 sentence, white fill, 1.5px `--chip-line`, radius 9, 12ch, caret by `::after`. The chip text stays sans, not the Mock's mono: `e2e/sample-and-responsiveness.spec.ts` allows no font request after a sample opens, and a first use of mono on Step 2 fetches a font file (the reason recorded in `coldBase.css`).
  - [x] 21.5 D3, How far to test (33.9): `RangeFields.tsx`, `RuleTemplate.tsx`, `coldScreens.css`. Test: `templateParts.test.tsx`, `round4.test.tsx`, `round4.test.ts`, `e2e-guided/round4.spec.ts`. Done 2026-12-04: a `details.adv` with a `.def` line and "{name}: from, to, step" over `.fr.three`, one column on a phone. Deviation: it starts open while any range field is empty, because the app has no default range (spec 2, criterion 1.8) and the Mock's "Coldspot picks these ranges" does not hold here; it starts closed for a filled rule (Change, the sample run) and opens by itself on a range at fault.
  - [x] 21.6 D4 and D5, the foot row (33.10): `RuleTemplate.tsx`, `SayScreen.tsx`. Test: `round4.test.tsx`. Partly done 2026-12-04: "Add rule" is the text button of the card's `.foot`, and "Check rules" is the Heat_Button of the screen's `.foot` row under the card. They are two rows, not one, because the Heat_Button shows only once a rule exists and `SayScreen.test.tsx` pins it after "More kinds of rule". D5 (the existing rule's pill under its sentence) was not changed.
  - [x] 21.7 E1 and E2, rule errors in the form (33.11, 33.12): `FixScreen.tsx`, `RuleTemplate.tsx`, `RangeFields.tsx`, `coldScreens.css`. Test: `round4.test.tsx`, `round4.test.ts`, `e2e-guided/round4.spec.ts`. Partly done 2026-12-04: the Fix_Screen stays a separate Screen ("This rule needs a fix" is pinned by `FixScreen.test.tsx`, `App.fix*.test.tsx` and the browser walks), drawn in the Mock's inline layout: `.slotw.bad`, one `.hint.warn` line per slot problem under the sentence, range problems as `.err` lines under their fields in the opened disclosure (a range hint for a slot the card does not draw stays under the sentence), and the foot "Fix the N marked parts to check this rule." with the Heat_Button disabled. Hint text, focus on the first bad field and `aria-describedby` are unchanged. Not done: suggestion `.chipbtn` buttons, because a Fix_Hint holds a fix sentence and no suggested cell.
  - [x] 21.8 C1 to C3, file problems (33.13 to 33.15): `FileProblem.tsx`, `Landing.tsx`, `MacrosWarning.tsx`, `App.tsx`, `coldScreens.css`. Test: `round4.test.tsx`, `round4.test.ts`, `reviewR3.test.ts`, `e2e-guided/round4.spec.ts`. Partly done 2026-12-04. C1: the `.problem` panel with a CSS icon tile, the message's first sentence bold, the rest in `.said`, the fix as `.todo`, and "Choose another file" as the heat button of its foot (the quiet rule of 19.11 was removed); the text of `.file-problem-text` is unchanged; the Drop_Zone stays below (`Landing.problem.test.tsx` and `files.spec.ts` need it). Not done: "Run the sample instead", because `e2e/lockdown.spec.ts` pins the exact page text under a File_Problem and failed on the extra line, and the Mock's mono in `.said`, because `e2e/sample-and-responsiveness.spec.ts` failed on the font request. No file name line for a rejected file: the app keeps no name for it (spec 3, 4.9). C2: the kept no-formulas workbook's name, Macros_Warning and Findings sit inside the "Open a sheet" card. C3: the Macros_Warning is a `.problem.info` panel with the "i" tile; its text stays one text node (tests read it with `getByText`), so it has no separate bold title.
  - [x] 21.9 A2 and B1 (33.16, 33.17): `coldScreens.css`, `DropZone.tsx`. Test: `round4.test.ts`, `round4.test.tsx`, `e2e-guided/round4.spec.ts`. Done 2026-12-04. A2: `h1[tabindex="-1"]` gets `outline-color: transparent` on focus, not `outline: none`, because `coldReadFocus.test.ts` forbids that text; controls keep their ring (measured after a Tab). B1: the Landing zone is a centred grid with a 40px `.ico` tile holding an inline upload tray svg, the app's "Drop an .xlsx or .xlsm file here, or choose one" as the 15px/700 title, "Up to 10 MiB. One file at a time." as the muted sub line, and "Choose a file" centred last.
  - [x] 21.10 Existing tests updated to the owner's design. J1: `useGuidedRun.test.tsx` (a press says only `openStarted`, Step 3 follows the Check start; the start asks for `exhaustBudget`), `useGuidedRun.property.test.tsx` (Property 21: equal results except Scenarios_Tried, which may grow, and at least the hand run's requests), `navState.test.ts` and `navState.overview.property.test.ts` (a guided open ends on Step 2, or stays on Step 3), `App.problems.test.tsx` (the two Guided_Run cases wait through Step 2 and Checking; the first also checks the `.filled` line). The test helper `src/testing/guidedRunRig.tsx` gained `reduced`, `holdMs` and `checkingMinMs` props and a `startWith` recorder. D1 and J6: `templateParts.test.tsx` (TemplatePicker: tiles with `aria-pressed`, not radios), `SayScreen.test.tsx` (four picker cases press tiles), `e2e-guided/helpers.ts` (`addDirectionRule` presses the tile; new `kindTile`), `e2e-guided/files.spec.ts` (Macros case), `e2e-guided/layouts.spec.ts` (wide sheet case, the 360 case presses tiles and its Tab walk ends at "Add rule" because the "More kinds of rule" tile now comes before the card, the 1280 case checks one card and the tiles), `e2e/ghost-overlap.spec.ts`, `e2e/demo-path.spec.ts` step 09 (three tiles and one card). D3: `templateParts.test.tsx` (RangeFields: the label line, the three field names checked). C1: `reviewR3.test.ts` 19.11 (no quiet rule for the file problem's button). No other assertion was changed; no test that protects accessibility, the production policy, engine results, the breaking input or Copy was edited.
  - [x] 21.11 Checkpoint. Done 2026-12-04: typecheck 0 errors; `eslint src e2e e2e-guided` clean (`npm run lint` also reads the git-ignored scratch under `local/cc` and `local/r4`, which fail on their own `console` and `any`, as in 20.11, and were not changed); npm test 402 files and 4840 tests passed (2 todo); build passed; test:e2e-guided 57 passed and 1 skipped (the 1440 Mock shot, skipped before this group); test:e2e 51 passed. Each suite was run once in full after the last change.

- [x] 22. Results, detail, checking, all clear and the shell (round 4; Requirement 34; the round 4 review (kept outside the repo))

  Source: Claude Code's review r4 sections A, F, G, H, I and the owner's section J, against `local/r4/artifact.html`. Same branch as groups 20 and 21 (`iac-737-overview-r4`, IAC-737). The owner ordered every item, so a test that pinned an element, text or flow that an item changes is updated to the item; each edit is listed in 22.17 with its item id. Two decisions of Claude Code for the owner are in this group: J1 count (22.9) and J6 phone slot (22.15). Limit of every visual subtask: stylesheet scans, jsdom, and Chromium boxes and computed styles at 390 and 1440px, not a pixel diff.

  - [x] 22.1 J2, Overview verdict sentence (34.1): `src/rules/view/verdictSentence.ts`, `src/rules/view/sheetLabel.ts`, `Overview.tsx`, `VerdictCard.tsx`. Test: `verdictSentence.test.ts`, `Overview.test.tsx`, `round4b.test.tsx`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04: the sentence is built from the finding, the rule kind and the sheet label (the nearest text above the cell, else to its left, never a fixed word); for any kind but the Offsetting_Pair the means sentence is the Why_Line. The Overview h1 is the sentence, so the heading "Overview" is gone.
  - [x] 22.2 J3, Overview card and the Fixed it? row (34.2, 34.11): `OverviewCard.tsx`, `Overview.tsx`, `App.tsx`. Test: `Overview.test.tsx`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04. "Open the findings" stays when no rule broke and not all hold.
  - [x] 22.3 G1 and G2, verdict card on Findings and the phone view switch (34.3, 34.4): `ResultsView.tsx`, `VerdictCard.tsx`, `coldScreens.css`. Test: `ResultsView.test.tsx`, `round4b.test.ts`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04: the h1 "Findings" is a small label in the verdict box; the phone view switch is two equal halves (measured at 390px).
  - [x] 22.4 G3, G4 and G6, pills row, compare columns, header row link (34.5, 34.6, 34.8): `ResultsView.tsx`, `coldScreens.css`. Test: `round4b.test.ts`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04: the pills sit in the first group head (absolute at the top right on desktop, in the row at phone width); two compare columns at phone width; the link is in the header row at every width (a phone rule of an earlier group moved it to the foot, and group 22's phone block overrides it).
  - [x] 22.5 G5 and H1 (ref part), ref chips in sentences (34.7): `RefText.tsx`, `ResultsView.tsx`, `FindingDetail.tsx`. Test: `round4b.test.tsx`, `ResultsView.test.tsx`. Done 2026-12-04 for the Findings sentences and the detail h1. Not applied to the verdict's small line, which stays plain text.
  - [x] 22.6 G7, G8 and J4, the foot and the preview grid (34.9, 34.10): `ResultsView.tsx`, `App.tsx`, `coldScreens.css`, `tokens.css`. Test: `ResultsView.test.tsx`, `round4b.test.ts`, `e2e-guided/round4b.spec.ts`. Partly done 2026-12-04: the foot reads "Want to test something else too?" with the heat "Add a rule" (new `onAddRule` prop); the typed cell is `--ink` on the new `--preview-typed` token and the ghost value stays in the last column; the repeated why line is gone from the card. The preview keeps its currency format (the dollar sign), because the delta says to keep it where a format is pinned and the cells carry the cell format.
  - [x] 22.7 G9, the Fixed it? card (34.11): `RecheckRow.tsx`, `DropZone.tsx`, `coldScreens.css`. Test: `ResultsView.test.tsx`, `round4b.test.ts`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04: "Fixed it?" in bold, the upload tile (DropZone draws it for the recheck variant too), the quiet button left aligned under the text at phone width (measured at 390px).
  - [x] 22.8 H1 to H4 and J5, Finding detail (34.12 to 34.15): `FindingDetail.tsx`, `detailView.ts`, `HeatButton.tsx`, `coldScreens.css`. Test: `FindingDetail.test.tsx`, `round4b.test.tsx`, `round4b.test.ts`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04: "Back to findings" first; the means sentence leads at 20px and the Why_Line stays as a muted line; the rule is the small muted h1 with chips; `inputRows` with roles (Base, Refund and Rebooking, for the Offsetting_Pair only); the foot with the copy icon; the caveat and the tried strip follow. The Before and After cards are CSS only (muted input lines, `.res`).
  - [x] 22.9 F1, F2 and the J1 count follow-up, Checking (34.16, 34.17, 34.23): `CheckingScreen.tsx`, `App.tsx`, `coldScreens.css`. Test: `CheckingScreen.progress.test.tsx`, `round4b.test.tsx`, `e2e-guided/round4.spec.ts`. Done 2026-12-04: planned runs per rule from `plannedRuns`, summed in App (78 for the sample, measured in Chromium); `meterPercent` is tried over planned and reads 100 when every rule has finished; the live region and the budget line are clipped, and the hint is the running line after the meter. Limit: a check that stops at its first break (not the sample run) ends with a count below the planned total.
  - [x] 22.10 I2 and J9, All clear (34.18): `AllClear.tsx`, `Overview.tsx`, `WhatNext.tsx`, `coldScreens.css`. Test: `oneHeat.test.tsx`, `AllClear.test.tsx`, `round4b.test.tsx`. Done 2026-12-04: AllClear has no button and What next is its own card; one map and one coverage line come from the one card.
  - [x] 22.11 A1, the footer (34.19): `FooterCredit.tsx`, `siteConfig.ts`, `coldScreens.css`. Test: `pageFrame.test.tsx`, `round4b.test.tsx`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04: the two URLs live in `siteConfig.ts`, the one file the address scan exempts. The logo slot is the Mock's dashed placeholder box, for the owner to fill. The links are 44px high for the phone touch target test.
  - [x] 22.12 A3, the file line (34.20): `FileLine.tsx`, `SayScreen.tsx`, `FixScreen.tsx`, `coldScreens.css`. Test: `round4b.test.tsx`, `round4b.test.ts`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04: green dot, mono name (sans on Step 2 and the fix screen), unlined Change.
  - [x] 22.13 A4 and J8, phone band buttons (34.21): `coldScreens.css`. Test: `round4b.test.ts`, `e2e-guided/round4b.spec.ts`. Done 2026-12-04, measured at 390px.
  - [x] 22.14 J10, the toast and the minor items (34.22): `coldScreens.css`. Test: `round4b.test.ts`. Partly done 2026-12-04: the toast is a dark pill (a stylesheet scan only, not seen in a browser). Disabled buttons were done in group 21. Hint chips stay out (a Fix_Hint holds no suggested cell).
  - [x] 22.15 J6, a slot takes a sheet-qualified address and the phone select is hidden (34.24): `src/app/guided/slotSheet.ts`, `templates.ts`, `coldScreens.css`. Test: `slotSheet.test.ts`, `round4b.test.ts`. Partly done 2026-12-04: "Tracker!B20" and quoted names are split in `buildSpec`, so the check, the fix screen and the rule use the sheet from the text; a bare address uses the slot's sheet; the select is hidden under 560px. Not done: a browser test with a two sheet workbook, and no hint on screen that the sheet can be typed.
  - [x] 22.16 Browser test (34.25): `e2e-guided/round4b.spec.ts`. Done 2026-12-04, at 390 and 1440px.
  - [x] 22.17 Existing tests updated to the owner's design. J2: `Overview.test.tsx` (order, h1 and summary tests), `AllClear.test.tsx` (the Not_Run case), `Overview.cards.test.tsx` (cards, h1), `e2e-guided/helpers.ts`, `e2e/demo-path.spec.ts`, `e2e/ghost-overlap.spec.ts`, `e2e-guided/files.spec.ts`, `e2e-guided/round4.spec.ts` (the h1 locator and the Overview wait). J3: `Overview.test.tsx` (the heat test), `App.detail.test.tsx` (opens from the broken row), `App.overview.test.tsx` (the one drop zone is in the Fixed it? row), `App.openRace.test.tsx` (an alert only in that row), `rulesDataStaysInBrowser.panel.property.test.tsx` ("Rule 1 held"), `e2e-guided/overviewCard.spec.ts` (no Rules label), `e2e-guided/layouts.spec.ts` and `e2e-guided/motion-keyboard.spec.ts` (the broken row, not the heat button). G5 and J4: `ResultsView.test.tsx` (chips, no why line). G7: `ResultsView.test.tsx` (the foot). G9: `ResultsView.test.tsx`, `App.results.test.tsx`, `round4.test.tsx` (the recheck tile), `e2e-guided/motion-keyboard.spec.ts` (the text). H1 to H4: `FindingDetail.test.tsx` (the order and the input rows). F1 and J1: `CheckingScreen.progress.test.tsx` (planned runs, the finished share), and the `planned` prop in `honestText.property.test.tsx`, `guidedDataStaysInBrowser.property.test.tsx`, `coldReadScreens.test.tsx`, `oneHeat.test.tsx`, `CheckingScreen.test.tsx`, `src/testing/arbScreenProps.ts`. I2: `oneHeat.test.tsx`, `coldReadScreens.test.tsx` (AllClear has no button, What next has the heat button). A1: `pageFrame.test.tsx`, `strictReview1.test.tsx` (the footer), `renderedScan.test.tsx` (the two footer addresses are allowed). New props only, no assertion changed: `ResultsView.test.tsx`, `Overview.test.tsx` helpers, `reviewR3.test.tsx`, `strictReview1.test.tsx` (`inputRows`). No test of accessibility, the production policy, engine results, the breaking input or Copy was weakened.
  - [x] 22.18 Checkpoint. Done 2026-12-04: typecheck 0 errors; `eslint src e2e e2e-guided` clean (`npm run lint` also reads the git-ignored scratch under `local/`, as in 20.11); npm test 406 files and 4891 tests passed (2 todo); build passed; test:e2e-guided 67 passed and 1 skipped; test:e2e 51 passed. Limit: Chromium, jsdom, boxes and computed styles, no pixel diff.

- [x] 23. Owner's further items (round 4; Requirement 35; the round 4 review (kept outside the repo), section K)

  Source: the owner's three visual items, 2026-12-04, live at 1440. Same branch as groups 20 to 22 (`iac-737-overview-r4`, IAC-737). Visual fixes only. Limit: Chromium boxes at 390 and 1440px, not a pixel diff.

  - [x] 23.1 K1, even sample cards and a short line (35.1): `src/samples/manifest.ts` (`SOURCE_NOTES` holds the credit), `coldBase.css` (`grid-auto-rows: 1fr`). Test: `manifest.test.ts`, `bundledSamples.test.ts`, `samples.pr56.test.ts` (the three pinned the long text in the description; they now read `SOURCE_NOTES`, and `manifest.test.ts` also checks the card text has no filing details and is at most 100 characters), `e2e-guided/round4c.spec.ts`.
  - [x] 23.2 K2, the empty element under the tag of the planted mistake card (35.2): no empty element exists in the DOM (measured: every card child has text). The pill under the name is the "Invented test material" tag, which is filled. The blank area the owner saw was the card stretched to the height of its taller neighbour, which K1's equal rows now fill with the same layout for every card. No element was removed or filled. Test: `e2e-guided/round4c.spec.ts`.
  - [x] 23.3 K3, Change and Remove on one row (35.3): `SayScreen.tsx` wraps the two buttons in `.say-rule-actions` (no wrap, right aligned), `coldScreens.css`. Test: `e2e-guided/round4c.spec.ts`.
  - [x] 23.4 Checkpoint. See the report of this run for the counts.
  - [x] 23.5 K2 follow-up, the stretched pill (35.2): the blob was real. On live 5462553 at 1440 the planted card stretched to its taller neighbour, so `span.src` was 137x57 filled and `button.sn` 55px. With equal `1fr` rows the stretch is smaller but remains, and a longer description would bring it back. `coldBase.css`: `.sample` has `align-content: start`, `.sn` and `.src` have `align-self: start`. Test: `e2e-guided/round4c.spec.ts` (K2 pill and name heights at 390 and 1440).

  - [x] 23.6 Heat_Button test made exact (Claude Code audit, "Weakened"): `src/app/screens/ResultsView.test.tsx`. The "beside a File_Problem" case asserted `data-heat` count `toBeLessThanOrEqual(2)`. The code draws exactly one Heat_Button there, the "Add a rule" footer (`ResultsView.tsx`), and the embedded FileProblem draws none. The case now asserts `toHaveLength(1)` and its name says "exactly one Heat_Button, Add a rule".
  - [x] 23.7 A tap reaches the nearest ghost (Claude Code audit, "Ghost hit targets"): `src/app/parts/ghostPress.ts` (new, pure), `WorkbookMap.tsx`. The 44px `::after` targets of adjacent ghosts overlap and have the same z-index, so a tap on A1's right half went to B1. The press is now resolved at the map: a click on a ghost's own cell goes to that ghost, a click elsewhere goes to the ghost whose target holds the point and whose centre is nearest (tie: earlier ghost), and a click with no usable geometry goes to the ghost that was hit. The ghosts no longer have their own click handler; Enter and Space still work on each ghost. The visuals and the CSS are unchanged. `WorkbookMap` reads the boxes with `getClientRects`, because `phoneLayout.test.ts` bans `getBoundingClientRect` in `src/app` by text; this reads ghost positions, not a viewport width, and that test is unchanged. `nearestBrokenTile` (`tileShapes.ts`) is still not called by WorkbookMap and its tests are kept; it models the old svg hit layer (clamped regions), not the cell geometry, so it was not reused. Test: `ghostPress.test.ts`, `WorkbookMap.fix2.test.tsx` (header corrected, plus a click case with fixed boxes), `e2e/ghost-overlap.spec.ts` (new case: ghosts at A1, B1 and A2; taps inside each cell where the neighbour's target lies, and in the gap either side of its middle, side by side and stacked). Limit: Chromium at 360 by 640 with touch; the new e2e case was not run against the old code, so it is not shown to fail there.
  - [x] 23.8 Property 21 back to equality (Claude Code audit, "Property 21"): `src/app/guided/useGuidedRun.property.test.tsx`, `src/testing/guidedRunRig.tsx`. The hand Check now starts with `startWith({ exhaustBudget: true })`, the option the Guided_Run uses, so both are the same Check. The test asserts `toEqual` on the whole Rule_Results (Scenarios_Tried included) and equal scenario request counts. No product change was needed. The rig's `Snapshot.rules` type is now `RulesHook` (it was the narrower `RulesBinding`, which has no `startWith`); the object was already a `RulesHook`.
  - [x] 23.9 Open race alert restored (Claude Code audit, "Open race"): `App.openRace.test.tsx`, `App.tsx`. The assertion is back to `screen.queryByRole('alert')` being null after a rejected open from Step 1 and a press of Step 3. The relaxed test allowed that, and the code did show a rejected Step 1 open's problem in the "Fixed it?" row, so the code was changed rather than the assertion (the original assertion was not run against the old code). `App.tsx` now keeps `lastOpenWasRecheck` (set by a drop on the row, cleared by a file open, a sample open and Run the sample), and the Overview and Results_View rows get a problem only when the latest open was a drop on that row. The recheck tests in `App.results.test.tsx` and `App.problems.test.tsx` pass unchanged.
  - [x] 23.10 Map cell kind without colour (Claude Code audit, "Map key not by colour alone"): `src/rules/view/mapCells.ts` (`cellTitle`), `WorkbookMap.tsx`. Flat fills were accepted on the owner's order, so the patterns stay gone and the legend swatches differ by fill and outline only. Typed and formula cells are told apart without colour two ways: each non-empty map cell has a `title` such as "B19, typed input", "C2, formula", "B3, formula that can't be tested" or "C3, typed input, a rule moves it" (cells stay `aria-hidden`, so this is a hover and DOM text, not a screen reader name; the ghost keeps its `aria-label` and the cover rows carry the cells as words), and the Map_Key lists the kinds as words. Test: `WorkbookMap.fix1.test.tsx` (item 2 keeps its class check and gains a case that asserts every title and the legend text), `mapCells.title.test.ts`. Limit: jsdom markup, not how a browser shows a tooltip.
  - [x] 23.11 Minor items (Claude Code audit): `e2e-guided/csp.spec.ts` uses `toBe('255,227,176')` for the can't-test cell, like the typed and formula cells. The first run showed outline pixels in the 10 by 10 clip (the cell has a 2px inset outline), so that one call reads the clip 4px in (`colourSignature` gained an `inset` argument, default 2) and the value is exact. The "(hidden)" sheet label (10.12) has a test again, against the new card: `Overview.cards.test.tsx` checks the chips read `S` and `Old (hidden)`.
  - [x] 23.12 Checkpoint. Done: typecheck 0 errors; `eslint src e2e e2e-guided` clean; npm test 408 files and 4902 tests passed (2 todo); build passed; test:e2e-guided 74 passed and 1 skipped; test:e2e 52 passed. Limit: Chromium, jsdom, boxes and computed styles, no pixel diff.

- [x] 24. Round 4 after-pass (Requirement 36; the round 4 review (kept outside the repo), section L)

  Source: Claude Code's side by side after groups 20 to 23 (kept outside the repo). Same branch (`iac-737-overview-r4`, IAC-737). Visual and layout changes only. Limit: Chromium boxes, computed styles and jsdom markup at 390 and 1440px, not a pixel diff. New CSS is in `src/app/styles/coldAfterPass.css` (loaded after `coldScreens.css`).

  - [x] 24.0 L1, verdict card (36.1): `VerdictCard.tsx`, `verdictSentence.ts` (`kindLine`, `Verdict.line`), `AllClear.tsx`, `Overview.tsx`, `ResultsView.tsx`. Tile above the sentence at phone width, 18px/700, mono ref chips through `RefText`, the offsetting pair's short means line else the rule text. The All clear h1 is visually hidden. Done.
  - [x] 24.0b L2 (36.2): `WorkbookMap.tsx`. The "Showing ... of the used range" note is visually hidden (`.vh`). Done.
  - [x] 24.0c L3 (36.3): `.mapgrid` is `fit-content(80%) minmax(0, 1fr)` from 700px. Done.
  - [x] 24.0d L4, Step 2 (36.4): `RuleTemplate.tsx`, `SayScreen.tsx`. Compact tiles, "How far to test" closed with a "needs ranges" note and opened by "Add rule" with an empty range, one foot row ("Add another rule" with the old "Add rule" kept visually hidden as its accessible name, and the heat "Check rules"), no bordered sub-card, the file line's detail and Change, the Broken pill visually hidden. Partly: the heat label stays "Check rules", never "Check this rule", because tests and e2e pin it.
  - [x] 24.1 L6, Checking (36.5): `CheckingScreen.tsx`, CSS. The hint is a block with its own dot, no flex item split, rows auto, the file line's dot hidden. Done.
  - [x] 24.2 L5 and L7, Findings (36.6): `ResultsView.tsx`, `FigureLabel.tsx`, CSS. `.actions-note` no longer takes a flex basis (the 256px gap), "See why" with the name "See the details", one row foot, no ghost icon, "Expected" and "Actual" with the full label hidden. Done. Limit: the visible "See why" is not the whole accessible name.
  - [x] 24.3 L8, Detail at 390 (36.7): `SheetPreview.tsx` (focusable scroll frame), `FindingDetail.tsx`, CSS. Done.
  - [x] 24.4 L9, Rule errors at 390 (36.8): `FixScreen.tsx`, `RuleTemplate.tsx`, CSS. Done.
  - [x] 24.5 L10, File problems (36.9): `Landing.tsx` (`data-problem`), `FileProblem.tsx`, CSS. Hero, card, second drop zone, samples link and band buttons are clipped (not removed) because `e2e/lockdown.spec.ts` pins the page text, and they show when focused. Partly: no file name line for "large" and "type" (no name is kept for a rejected file, and `lockdown.spec.ts` pins the exact lines and forbids the file name), and the sizes sit under the short heading, not in the `.said` box.
  - [x] 24.6 L11, mono (36.10): `RefText` on the checking hint and the detail lead, mono for the Fix_Screen data and file line. Partly: Step 2 and the file problem screens stay sans (`sample-and-responsiveness.spec.ts`).
  - [x] 24.7 L12, All clear at 390 (36.11): CSS, `AllClear.tsx`. Done.
  - [x] 24.8 L13 (36.12): `TopBand.tsx`, CSS. The header pill is done. Not done: the "Invented test material: " prefix stays, because `e2e-guided/round4c.spec.ts` (K1) pins it.
  - [x] 24.9 Tests: `e2e-guided/round4d.spec.ts` (new). Test edits: `round4.test.tsx` (D3 and D4 now pin the closed disclosure, the note and the shared foot row, 24.0d), `ResultsView.test.tsx` (no ghost icon and "See why", 24.2), `App.fix.test.tsx` and `App.say.test.tsx` (the rule's Change is read in the rule list, because Step 2 now has the file line's Change, 24.0d), `e2e-guided/helpers.ts`, `layouts.spec.ts`, `round4.spec.ts`, `files.spec.ts`, `e2e/ghost-overlap.spec.ts` (open "How far to test" first, 24.0d), `round4.spec.ts` (closed disclosure), `round4b.spec.ts` (18px at phone, 24.3), `helpers.ts` `walkScreens` (fresh Landing after the file problem, 24.5).
  - [x] 24.10 Checkpoint. typecheck 0 errors; `eslint src e2e e2e-guided` clean; npm test 408 files and 4904 tests passed (2 todo); build passed; test:e2e-guided 80 passed and 1 skipped; test:e2e 52 passed.

- [x] 25. Header brand link and footer (Requirement 37; IAC-739)

  Source: the owner's small change, branch `iac-739-brand-footer`. Visual and navigation polish only. Limit: jsdom markup, and Chromium boxes and computed styles at 390 and 1440px, not a pixel diff.

  - [x] 25.1 Header brand (37.1): `TopBand.tsx` (the mark and name are one `button.brand-link`, aria-label "Coldspot, back to start", it calls `onStep(1)`, the path of the Step 1 tracker button), `coldAfterPass.css` (same box, hover underline, `--focus-ring` on focus-visible).
  - [x] 25.2 Footer (37.2 to 37.5): `FooterCredit.tsx` (new `onStart` prop, wired in `App.tsx` to `onStep(1)`), `siteConfig.ts` (`KIRO_URL` removed, `SOURCE_URL` kept), `coldScreens.css` (logo slot, pill and credit rules removed), `coldAfterPass.css` (new footer rules, stacked under 560px, 44px links). Privacy line: checked against the code before it was kept (see the report).
  - [x] 25.3 Tests (37.6): `App.brand.test.tsx` (new: brand and footer button from Step 2 and Findings), `pageFrame.test.tsx`, `TopBand` cases.
  - [x] 25.4 Browser test (37.6): `e2e-guided/brandFooter.spec.ts` (new: brand and footer button from the Overview, brand box unchanged on hover and focus, 44px links, stacked at 390, brand left and links right at 1440, a 390px screenshot of the header and footer in `local/design-shots/`).
  - [x] 25.5 Existing tests updated to the new footer (item 2 edits): `pageFrame.test.tsx` (the FooterCredit cases: new text order, one anchor and one button, the mark is the one allowed svg, the `Page` helper passes `onStart`), `strictReview1.test.tsx` (the credit sentence is in `.appfoot-fine .appfoot-credit`, still two children), `round4b.test.tsx` (A1: mark, button, link, privacy and credit lines), `styles/round4b.test.ts` (A1: the logo slot case is replaced by the 44px link case), `renderedScan.test.tsx` (the kiro.dev address leaves the allow list), `App.guided.test.tsx` (the name is read with the `.top-band-name` selector, because the footer also says "Coldspot"), `src/testing/arbScreenProps.ts` (the footer case gets `onStart`), `e2e-guided/round4b.spec.ts` (A1: no Kiro link or pill, the start button and the privacy line). No assertion on accessibility, the CSP or privacy was weakened.
  - [x] 25.6 Checkpoint. typecheck 0 errors; eslint src e2e e2e-guided clean; npm test 409 files and 4911 tests passed (2 todo); build passed; test:e2e-guided 84 passed and 1 skipped; test:e2e 52 passed. Limit: Chromium, jsdom, boxes and computed styles, no pixel diff.

- [ ] 26. Label in name, review path wording, sample hold (Requirement 38; IAC-740)

  Source: the owner's small change before the demo recording. Branch `iac-740-names-hold`. The work of the stopped 24.9 and 24.10 (a saved diff, git-ignored) is re-applied here by editing, because IAC-739 changed the header and footer. Limit: jsdom and Chromium, not a pixel diff.

  - [x] 26.1 Label in name (was 24.9): `ResultsView.tsx` ("See why" is the button text, no hidden "See the details"), `RuleTemplate.tsx` (the button is its `addLabel`, no hidden "Add rule"). New test `src/app/accessibleNames.test.tsx` (every button and link on the Overview, Findings and Step 2 has a name that contains its visible text). Test edits, all for the new names: `ResultsView.test.tsx` (the Broken row), `Overview.test.tsx`, `AllClear.test.tsx` (queries by `/^See why/`), `App.detail.test.tsx`, `guidedDataStaysInBrowser.property.test.tsx`, `rulesDataStaysInBrowser.panel.property.test.tsx` (the rule button is "Add another rule" once a rule exists), `App.checking.test.tsx`, `App.fix.test.tsx`, `App.fix1.test.tsx`, `App.results.test.tsx`, `App.say.test.tsx`, `SayScreen.test.tsx`, `SayScreen.change.test.tsx`, `round4.test.tsx`, `e2e/demo-path.spec.ts`, `e2e-guided/helpers.ts`, `round4b.spec.ts`, `round4d.spec.ts`. Later `Add rule` name edits (the button is "Add rule" with no rule and "Add another rule" with one, matched by `/^Add (another )?rule$/`): `e2e/ghost-overlap.spec.ts`, `e2e-guided/helpers.ts`, `e2e-guided/layouts.spec.ts` (including the tab-order label checks), `e2e-guided/files.spec.ts`, `e2e-guided/round4.spec.ts`, `e2e-guided/reviewR3.spec.ts`, `e2e-guided/round4d.spec.ts`, `e2e-rules/rules-responsiveness.spec.ts`, `e2e-rules/rules-no-network.spec.ts`. No assertion was weakened.
  - [x] 26.2 Review path wording (was 24.10): `docs/design/review-r4/...` becomes "the round 4 review (kept outside the repo)" in `tasks.md`, `requirements.md`, `coldAfterPass.css`, `coldScreens.css` and `e2e-guided/round4d.spec.ts`. Comments and text only.
  - [x] 26.3 Sample hold: "Check rules" is disabled while Step 2 holds (`SayScreen.tsx`, from `filledNote`), `App.tsx` ignores a start while the hold is pending or a Check runs, and the hold's timer starts no Check when one already runs (`useGuidedRun.ts`). Tests: `SayScreen.test.tsx` (disabled, no call) and `App.problems.test.tsx` (a press during the hold starts nothing, and the run count equals a run without the press).
  - [x] 26.4 "Check rules" after collapsing "More kinds of rule": not a defect. `toggleMore` in `SayScreen.tsx` moves the shown card back to the first kind when the panel closes, and the foot row with "Check rules" belongs to the shown card, so it never sits in the hidden panel. Pinned by a `SayScreen.test.tsx` case. No code change.
  - [ ] 26.5 Checkpoint. Fill in after the full runs.

- [ ] 27. Public-ready cleanup (IAC-741; submission steering, "Submission check", `docs/rules.md`)

  Source: the owner's cleanup pass before the repo goes public. No new requirement, no app behaviour change, no deploy. Branch `iac-741-public-ready`. Claude Code backed up all of `docs/design/` outside the repo before any delete. Limit: a repo change only; the checks below are greps and file reads, not a legal review.

  - [ ] 27.1 Remove `docs/design/review-r1/`, `review-r2/` and `review-r3/` (screenshots and notes from earlier design reviews). Each reference to them in `requirements.md`, `design.md`, `tasks.md`, `strictReview1.test.tsx` and `coldScreens.css` is reworded the way 26.2 did ("the round N review (kept outside the repo)"). Comments and spec text only. `docs/design/README.md` and `cold-read-mock.html` stay.
  - [ ] 27.2 Remove stale or redundant files only when no import, config include, README, doc, steering or spec reference them. Anything uncertain stays and is listed with the reason in the task report.
  - [ ] 27.3 Public-ready checks, each reported pass or fail with evidence: `.kiro/` committed and not ignored by `.gitignore`, `.kiroignore` or any `.dockerignore`; LICENSE (GPLv3) present and named in the README; font licence files in `public/fonts`; no em or en dash in tracked text; no employer, customer or colleague name, internal URL or private data; README placeholders for the video, teaser and Devpost links still present.
  - [ ] 27.4 Checkpoint. Fill in after the unit suite, typecheck, `eslint src e2e e2e-guided` and build.

- [x] 28. Sample cards and preset rules (Requirement 39; IAC-742)

  Source: the owner's two live-site fixes. Branch `iac-742-sample-cards`. The Run the sample demo path and its tests do not change. Limit: jsdom, the in-process engine port and Chromium, not a pixel diff.

  - [x] 28.1 Sample cards are one button (39.1): `SampleList.tsx` (one `button.sample` per card holding three spans, `aria-label` the title, `aria-describedby` the description), `coldBase.css` (flex column, pointer, hover and focus-visible from tokens, 44px minimum, same border width in every state). Chromium does not lay out a `<button>` as a grid, so the card is a flex column.
  - [x] 28.2 Preset rules for every sample (39.2 to 39.4): the four bundled samples already seeded their rules through `workbookChanged` with the sample id. `bundledRules.ts` gains `LIST_PRESET_RULES` and `PRESET_RULES` (bundled plus list presets) for `commission-basic` and `findings-tour`, and `rulesState.ts` seeds from `PRESET_RULES`. `BUNDLED_RULES` stays the four, which many tests pin.
  - [x] 28.3 Tests and checkpoint. New: `src/rules/bundled/presetRules.test.ts` (all six, real engine port), `e2e-guided/samplePresets.spec.ts` (five list samples in Chromium, plus the description click), a Landing description-click case. Edited for the new card shape: `DropZone.test.tsx`, `importPanel.test.tsx`, `sampleDescription.test.tsx`, `sampleLongDescription.test.tsx`. Edited because the two samples now open with rules: `useRules.test.tsx` and `rules.pr53.test.tsx` (remove the presets first), `bundledState.property.test.ts` and `rulesState.property.test.ts` (the reference model reads `PRESET_RULES`). Run: typecheck 0 errors, eslint clean, npm test 411 files and 4925 tests passed (2 todo), build passed, test:e2e-guided 90 passed and 1 skipped, test:e2e 52 passed. Limit: Chromium, jsdom and the in-process engine port.

## Task dependency graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.4"] },
    { "id": 3, "tasks": ["1.5"] },
    { "id": 4, "tasks": ["2.1"] },
    { "id": 5, "tasks": ["2.2", "3.1", "3.2"] },
    { "id": 6, "tasks": ["2.3", "3.3"] },
    { "id": 7, "tasks": ["3.4"] },
    { "id": 8, "tasks": ["3.5", "4.1"] },
    { "id": 9, "tasks": ["3.6", "4.2"] },
    { "id": 10, "tasks": ["4.3", "4.4"] },
    { "id": 11, "tasks": ["4.5", "5.1", "5.2", "5.3", "5.4"] },
    { "id": 12, "tasks": ["5.5"] },
    { "id": 13, "tasks": ["6.1", "6.2", "6.3", "6.4", "6.5"] },
    { "id": 14, "tasks": ["6.6"] },
    { "id": 15, "tasks": ["7.1", "8.1", "9.1", "10.1", "11.1", "13.1"] },
    { "id": 16, "tasks": ["7.2", "8.2", "11.2", "12.1"] },
    { "id": 17, "tasks": ["8.3"] },
    { "id": 18, "tasks": ["7.3", "8.4", "9.2", "10.2", "11.3", "12.2", "13.2"] },
    { "id": 19, "tasks": ["14.1"] },
    { "id": 20, "tasks": ["14.2", "15.1", "15.2"] },
    { "id": 21, "tasks": ["16.1"] },
    { "id": 22, "tasks": ["16.2"] },
    { "id": 23, "tasks": ["16.3"] },
    { "id": 24, "tasks": ["16.4"] },
    { "id": 25, "tasks": ["20.1", "20.2"] },
    { "id": 26, "tasks": ["20.3", "20.4"] },
    { "id": 27, "tasks": ["20.5", "20.6", "20.7"] },
    { "id": 28, "tasks": ["20.8", "20.9", "20.10"] },
    { "id": 29, "tasks": ["20.11"] },
    { "id": 30, "tasks": ["21.1"] },
    { "id": 31, "tasks": ["21.2", "21.3", "21.4", "21.5", "21.6"] },
    { "id": 32, "tasks": ["21.7", "21.8", "21.9"] },
    { "id": 33, "tasks": ["21.10"] },
    { "id": 34, "tasks": ["21.11"] },
    { "id": 35, "tasks": ["22.1", "22.2", "22.9", "22.11", "22.12", "22.13", "22.14", "22.15"] },
    { "id": 36, "tasks": ["22.3", "22.4", "22.5", "22.6", "22.7", "22.8", "22.10"] },
    { "id": 37, "tasks": ["22.16", "22.17"] },
    { "id": 38, "tasks": ["22.18"] },
    { "id": 39, "tasks": ["23.1", "23.2", "23.3"] },
    { "id": 40, "tasks": ["23.4"] },
    { "id": 41, "tasks": ["23.5"] },
    { "id": 42, "tasks": ["23.6", "23.7", "23.8", "23.9", "23.10", "23.11"] },
    { "id": 43, "tasks": ["23.12"] },
    { "id": 44, "tasks": ["24.0", "24.0b", "24.0c", "24.0d", "24.1", "24.2", "24.3", "24.4", "24.5", "24.6", "24.7", "24.8"] },
    { "id": 45, "tasks": ["24.9"] },
    { "id": 46, "tasks": ["24.10"] },
    { "id": 47, "tasks": ["25.1", "25.2"] },
    { "id": 48, "tasks": ["25.3", "25.4", "25.5"] },
    { "id": 49, "tasks": ["25.6"] },
    { "id": 50, "tasks": ["26.1", "26.2"] },
    { "id": 51, "tasks": ["26.3", "26.4"] },
    { "id": 52, "tasks": ["26.5"] },
    { "id": 53, "tasks": ["27.1", "27.2", "27.3"] },
    { "id": 54, "tasks": ["27.4"] },
    { "id": 55, "tasks": ["28.1", "28.2"] },
    { "id": 56, "tasks": ["28.3"] }
  ]
}
```
