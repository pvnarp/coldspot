# Implementation Plan: Rules Check

## Overview

The design is written in TypeScript, so every task uses TypeScript (strict, no `any`, explicit return types on exports). The plan builds the feature from the bottom up: the rule types, the two small changes to spec 1 code that the later work needs, the pure modules (addresses, number display, sentences, binding validation), probe generation, comparison and narrowing, the Check orchestrator, the rules state and view builders, the bundled rules and sample workbooks, the Rules_Panel, the privacy and Gate checks, and last the tests that need the sample sheets or a real browser. Each group ends with a checkpoint where the design gives a natural break.

These tasks run after spec 1 groups 1 to 24 are built. Group 28 of this plan waits for spec 1 group 25 (the browser harness), and task 29.1 waits for spec 1 task 27.2. Spec 1 is `.kiro/specs/workbook-import-formula-runner/`. Its merged spec files are not edited by this plan. Tasks of this plan change spec 1 CODE only through the five changes CR-1 to CR-5 of the design: CR-1 in task 2.1, CR-2 in task 2.2, CR-3 in tasks 3.1 and 23.4, CR-4 in tasks 22.1 and 22.2, and CR-5 in task 3.2. CR-D1 (keeping number format codes in the Workbook_Model) and CR-D2 (a batch scenario call) are deferred in the design and have no tasks here. Until CR-D1 is built, no cell has a number format, so every number shows as a Plain_Number.

Conventions that apply to every task:

- Every node, npm and test command runs as `docker compose run --rm dev <command>`. Nothing runs or is installed on the Mac. Dependencies are pinned to exact versions, and this plan adds none.
- Tests are required. Never edit or delete a test to make it pass. If a test looks wrong, stop and say why.
- Property-based tests use fast-check with at least 100 runs and carry the tag `Feature: rules-check, Property N: <title>`. Kiro runs property-based tests only in the IDE. The same suites also run in the container with `docker compose run --rm dev npm test`, which is what the Gate uses.
- Browser tests (Playwright with Chromium): Chromium is in the dev image and spec 1 has `e2e/smoke.spec.ts`, but the rules browser tests wait for spec 1 group 25 (the harness, with its production build and test server). They are written in group 28, and they must not be reported as passing until they have actually run. The Gate does not run them: they live in their own folder `e2e-rules/` with their own Playwright config and their own npm script `test:e2e-rules`, so the `test:e2e` run of `check_app` (`testDir: 'e2e'`) never sees them (owner decision 2026-11-25, "Own folder and script").
- No task says a thing ran, passed or was verified unless it did. Record limits next to results.
- No em dashes or en dashes anywhere, including code, test names and messages.
- Do not use Kiro's "Run all" tasks. Run one task at a time.
- Test generators and doubles go under `src/testing/`, which spec 1 already uses for test helpers. The design names them (`arbRule`, `arbBinding`, `arbCellIndex`, `arbFaultyRule`, `arbProbeRange`, `arbSheetFunction`, `arbEventSequence`, `arbFormatCode`, `arbNumber`, `FakeScenarioPort`) but gives them no file.
- Independent oracles are written inside the test files and do not import the code under test.
- Tasks that need the four sample workbooks say so in their text. They cannot be run before the sheets are built, and they must not be reported as passing until they ran.

## Tasks

- [ ] 1. Check the starting point and define the rule types
  - [x] 1.1 Confirm that spec 1 is built and record the facts this plan relies on
    - Read, do not change: `src/client/workbookState.ts`, `src/client/WorkbookService.ts`, `src/client/EngineClient.ts`, `src/log/safeLog.ts`, `src/worker/protocol.ts`, `src/samples/manifest.ts`, `src/app/App.tsx`, `src/app/SampleList.tsx`, `src/model/address.ts`, `src/model/rejections.ts`, `src/engine/lookup/order.ts`, `src/model/isPlainData.ts`, `src/testing/fakeWorker.ts`, `scripts/make-samples.ts`, `src/security/sourceScan.test.ts`, `src/security/importGraph.test.ts` and `src/security/dataStaysInBrowser.property.test.ts` (spec 1 tasks 22.3, 22.4 and 22.5), `src/testing/sourceScan.ts` and `src/testing/importGraph.ts` (the helpers those scans use), and `check_app` in `local-ci/gate.sh`.
    - Run `docker compose run --rm dev npm run typecheck`, `lint`, `test` and `build`, and report exactly what each printed. This plan starts after spec 1 groups 1 to 24 are built. If any task in those groups is not built, stop and name it.
    - Report: where the sheet name comparison function (`sheetKey`) lives (on main it is a private function of `src/engine/planLoad.ts`, not exported; `loadWorkbook` in `src/engine/loadWorkbook.ts` returns `sheetKeys`, a map from lower-cased sheet name to model sheet name); how `SampleId` is defined (a standalone union, or derived from the manifest entries); who creates the `EngineClient` today; how the `loaded(w)` event builds a `LoadedWorkbook`; whether `Fault` and `FaultCode` match the design's CR-5 starting point; whether the Vitest config includes `src/**/*.test.ts` and `*.test.tsx`; whether `check_app` runs `npm test`.
    - Do not run `bash local-ci/gate.sh quick` here. The owner runs it on a clean committed head.
    - _Requirements: 20.1, 20.3_

  - [x] 1.2 Define the rule types and constants (`src/rules/types.ts`)
    - Reopened for the money flag (guided-check-ui Requirement 11, IAC-627): add the optional field `money?: boolean` to the `offsettingPair` and `totals` variants of `RuleSpec`, as the design shows. Display only. The reopened spec 2 tasks 1.2, 19.1 and 20.4 must run first, before any guided-check-ui screen task.
    - Create `src/rules/types.ts` with the types and constants of the design's "Types and functions" and "Data Models": `CellInput`, `RangeInput`, `ProbeRangeInput`, `InputSpec`, `InputListEntry`, `RuleSpec` (non-empty tuples for the lists of Bounds and Totals), `RuleId`, `Rule` (no Expected_Status field), `PROBE_BUDGET` (2000), `EQUALITY_TOLERANCE` (0.000001), `CheckConfig`, `defaultCheckConfig`, `ResolvedCell`, `ResolvedProbe`, `ResolvedInput`, `ResolvedBlock`, `ResolvedBinding`, `Slot`, `Scenario`, `RuleStatus`, `NotNarrowedNote`, `NOT_NARROWED_TEXT` (the three exact sentences of the glossary), `ExpectedValue`, `BrokenDetail`, `CantTestDetail`, `NotRunDetail`, `RuleResult`.
    - Placement: `Observed`, `BindingReasonCode` and `BindingIssue` are used by these result types. Declare them in `src/rules/types.ts` and re-export them from `src/rules/compare/observed.ts` and `src/rules/binding/validate.ts`, where the design places them, so no import cycle forms. Report this placement.
    - Unit tests: the three note sentences equal the glossary text exactly; `defaultCheckConfig` has `probeBudget` 2000 and `narrowingCap` 2000; sample specs and results pass `isPlainData`; type tests with `@ts-expect-error` lines show that a Bounds or Totals spec with an empty input list does not compile and that `Rule` has no `expectedStatus` key.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 5.6, 9.1_

- [x] 2. Spec 1 code changes: the loaded workbook (CR-1, CR-2)
  - [x] 2.1 Keep the Workbook_Model on the loaded workbook (CR-1)
    - In `src/client/workbookState.ts`, add `model: WorkbookModel` to `LoadedWorkbook`, set by the `loaded(w)` event from the model that `WorkbookService` already passed to `EngineClient.load`. Do not touch the other `LoadedWorkbook` in `src/engine/loadWorkbook.ts`. Make `importRejected` and `partial(m)` leave `current` unchanged, so the same object and the same model stay.
    - Update `WorkbookService` only as far as it must to pass the model to the `loaded` event (the `imported.model` it already hands to `EngineClient.load`).
    - Unit tests: `loaded` stores the model; a rejected open and a partial open keep the same `LoadedWorkbook` object with the same `model` (identity, not equality); an engine failure drops it; the model is plain data (`isPlainData`).
    - Spec 1 tests that pin the old shape: every existing spec 1 test that builds a `LoadedWorkbook` literal stops compiling, helpers and inline literals alike, for example the inline `workbook: { summary, findings }` of the `loaded` event in `src/app/findingsBanner.test.tsx` (around line 216; read it to confirm). Give each literal the new `model` field. If a test asserts the old shape of a loaded workbook (an exact `{ summary, findings }` equality, found by the typecheck and the test run), update that assertion to the new shape. The owner approved this on 2026-11-25 ("Yes, update them", IAC-620 round 1; AGENTS.md rule 7). Change nothing else in those tests, and report each edit with its file.
    - _Requirements: 3.4, 3.6, 3.7, 4.6, 4.7, 4.8_

  - [x] 2.2 Record which sample is loaded (CR-2)
    - Add `sampleId?: SampleId` to `LoadedWorkbook`, set by `WorkbookService.open` from its `source` and left absent for a file, whatever the file's bytes or name.
    - Unit tests: a sample open sets the id; a file open leaves it absent; a file with the same bytes and name as a sample leaves it absent; a rejected or partial open keeps the previous value; a new load replaces it.
    - Changes to existing spec 1 tests (spec 1's 20.11 example and Property 36): spec 1's tests in `src/client/WorkbookService.samePath.property.test.ts` expect equal `WorkbookState` values for a sample and a file with the same bytes and name. CR-2 makes the two states differ by `sampleId`. This task changes every sample-versus-file state comparison in that file the same way: the shared helper `expectOnePath` (around line 206, used by the fixed-seed coverage test and by Property 36), the 20.11 example "sample and file are one path" (around line 232), the partial-load example (around line 248) and the damaged-bytes example (around line 259). Read the file to confirm each line first. Each comparison leaves `sampleId` out of the compared state (a small helper that drops `current.sampleId`), and each case that loads a workbook (`current` not null) also asserts that `sampleId` is set for the sample and absent for the file; a rejected case has no loaded workbook and so no `sampleId` to assert. The checks on load messages, records and call counts stay as they are. The owner approved this on 2026-11-25 ("Compare without sampleId", IAC-620 item 1, and "Yes, same rule", round 1), so it is an allowed edit of existing assertions under AGENTS.md rule 7. Change nothing else in the file, and report each edit.
    - _Requirements: 3.5, 5.2, 5.4, 5.8_

- [x] 3. Spec 1 code changes: the service and the fault type (CR-3, CR-5)
  - [x] 3.1 Verify that the workbook service owns the one engine client and exposes `runScenario` (CR-3)
    - On main, `WorkbookService` already creates the `EngineClient` (`options.engine ?? new EngineClient()`) and already has `runScenario(request: ScenarioRequest): Promise<ScenarioOutcome>`, which forwards to the client, lets `ScenarioRejectedError` and `EngineFailureError` pass through, and rejects with `ScenarioRejectedError({ code: 'no_workbook' })` once disposed or in an unsupported browser. `open` takes `{ kind: 'files', files }` or `{ kind: 'sample', id }` and passes the model and the notices to `engine.load`. Read the service to confirm each, and change it only where a check fails. Expose what the page needs to read `phase` and the loaded workbook through the existing state binding if it is not already readable. The rules check never creates a second client.
    - Unit tests with spec 1's fake worker, added only where spec 1's tests do not already cover the point (name the spec 1 test that does): `runScenario` reaches the same client that `open` loaded into; a rejected scenario rejects with `ScenarioRejectedError`; an engine failure during `runScenario` applies spec 1's discard rule through the reducer and rejects with `EngineFailureError`; no second client or worker is created.
    - The mount of `<RulesPanel/>` in `App.tsx`, which CR-3 also names, is task 23.4.
    - _Requirements: 8.3, 15.4_

  - [x] 3.2 Widen the fault type for the rules code (CR-5)
    - In `src/model/rejections.ts`, where `FaultCode` is defined, add the code `'rules_exception'`. In `src/worker/protocol.ts`, which re-exports `FaultCode`, add the code to `FAULT_CODES` and add the category `'rules'` to `FaultCategory` and `FAULT_CATEGORIES` (and so to `Fault`). In `src/log/safeLog.ts`, accept them in `logFault`.
    - Unit tests: `logFault({ category: 'rules', code: 'rules_exception' })` writes exactly one record made only of the category and the code; handing it an object with extra fields still writes only those two; existing categories and codes behave as before.
    - Spec 1 tests that pin the old lists: update `src/worker/protocol.test.ts` ("lists exactly the fault codes and categories of the design", around line 239) so the exact code list ends with `'rules_exception'` and the category list is `['engine', 'import', 'protocol', 'rules']`; update `src/log/safeLog.test.ts` ("has the log codes of the design table", around line 151) so the log codes are the new `FAULT_CODES` plus the six more and the count is 14, not 13. Read both tests to confirm the lines and shapes first. If another exact list of codes or categories fails because of this change, update it the same way and report it. The owner approved these updates on 2026-11-25 ("Yes, update them", IAC-620 round 1; AGENTS.md rule 7). Change nothing else in those tests, and report each edit.
    - _Requirements: 17.4_

- [x] 4. Checkpoint - Rule types and spec 1 changes
  - Run `typecheck`, `lint` and `test` in the container (`docker compose run --rm dev npm run <script>`). State which spec 1 tests were updated (tasks 2.1, 2.2 and 3.2), if any.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Addresses, cell labels and the cell index (`src/rules`)
  - [x] 5.1 Implement range expansion (`src/rules/address/expand.ts`)
    - Create `expandRange(sheetKey: string, range: string)` and `expandList(...)` as the design gives them: row by row, left to right, canonical addresses, built on spec 1's `parseCellAddress`. A range is two valid addresses on one sheet joined by a colon, first corner not below and not to the right of the second. Return `invalid_address` for a reversed range or a range where none is allowed, and `too_many_cells` with the count above 1,000.
    - Unit tests: `B2` alone; `B2:C3` order; `$B$2:c3` canonical; reversed corners; `A1:B2:C3`; a range with a sheet prefix inside; 1,000 cells accepted and 1,001 rejected with the count; a single column of 1,000 cells.
    - _Requirements: 4.3, 4.4, 4.5_

  - [x] 5.2 Write property test for range expansion
    - **Property 6: Range expansion order and the cap**
    - **Validates: Requirements 4.3, 4.4, 4.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: corner pairs near the 1,000 limit and in both orders. Oracle: a nested loop reference. Shrinks to the smallest rectangle.

  - [x] 5.3 Implement the cell index (`src/rules/cellIndex.ts`)
    - Create `sheetKey`, `CellEntry`, `CellIndex` and `buildCellIndex(model: WorkbookModel): CellIndex` as in design Decision R2. Keys are `name.toLowerCase()` and the canonical address. A cell inside an array formula range is a `formula`. A cell beyond the used range is `empty`. A zero-length text constant is a `constant`. `entryAt` returns `undefined` only for an unknown sheet. The model is not changed. Known limit: a cell that a dynamic array formula spills into, with no cell of its own and outside every `arrayRange` (spec 1's FILTER fixture, cell `S!B4`), reads as `empty`, not `formula`, because the model does not hold it.
    - Unit tests: constants of each type, formulas, array range cells (including a cell with no entry of its own), an unannotated spill cell (no cell of its own, outside every `arrayRange`) reading as `empty`, empties, an unknown sheet, sheet names that differ only in case, integer-like sheet names, a model with no sheets.
    - Report: whether `sheetKey` here agrees with the sheet keys of spec 1. Spec 1's own `sheetKey` is private to `src/engine/planLoad.ts` and is not exported, so do not compare against it. Instead compare with the `sheetKeys` map that `loadWorkbook(model)` in `src/engine/loadWorkbook.ts` returns on its `LoadedWorkbook` (lower-cased sheet name to model sheet name): for generated models whose sheet names are pairwise distinct under `toLowerCase()`, the key set of `sheetKeys` equals the set of `sheetKey(name)` values of `buildCellIndex`, and each key maps back to the same model name through `sheetNameOf`. Names that collide under `toLowerCase()` are left out, since `planLoad` fails those sheets before `loadWorkbook` sees them.
    - _Requirements: 4.1, 4.6, 4.7, 4.8_

  - [x] 5.4 Implement Cell_Label (`src/rules/sentence/cellLabel.ts`)
    - Create `cellLabel(cell: ResolvedCell): string`, `parseCellLabel(label: string): ResolvedCell | undefined` and `joinLabels(labels: readonly string[]): string`. A sheet name with any character that is not a letter, digit or underscore is written in single quotes with each apostrophe doubled. `joinLabels` keeps the given order and writes "A", "A and B" or "A, B and C". Do not reuse spec 1's `listNames`, which sorts.
    - Unit tests: `Sheet1!E12`; `'My Sheet'!E12`; a name with an apostrophe; a non-ASCII letter name; an underscore name; join of 1, 2, 3 and 6 labels; order kept when the labels are not alphabetical.
    - _Requirements: 2.2, 2.7_

  - [x] 5.5 Write property test for Cell_Label
    - **Property 2: Cell_Label round trip and list joining**
    - **Validates: Requirements 2.2, 2.7**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: random names and addresses, lists of 1 to 6 labels. Oracle: the round trip `parseCellLabel(cellLabel(c))` equals `c`, and a string reference for joining. Shrinks to the shortest name or list.

- [x] 6. Number display (`src/rules/number`)
  - [x] 6.1 Implement Plain_Number (`src/rules/number/plain.ts`)
    - Create `formatPlainNumber(n: number): string` and `roundDecimalString(text: string, decimals: number): string` by the six steps of the design's "Plain_Number": shortest decimal text of the magnitude, exponent forms expanded by string moves, round half away from zero at six decimals, at least two decimals with trailing zeros beyond the second removed, thousands grouping, hyphen-minus only when the rounded text is not all zeros.
    - Unit tests: 10052.89 reads `10,052.89`; 2.5 reads `2.50`; 0.1234567 reads `0.123457`; 1.2300004 reads `1.23`; -5000000 reads `-5,000,000.00`; -0.0000004 reads `0.00`; 1e-7; 1.5e21; a tie at the seventh decimal; 999999.9999995 carries into the integer part; 0 and -0.
    - Limit to state in the test header: rounding works on the shortest decimal text of the double, not on its exact binary value.
    - _Requirements: 2.9, 2.10, 2.11_

  - [x] 6.2 Write property test for Plain_Number
    - **Property 3: Plain_Number matches a decimal reference**
    - **Validates: Requirements 2.9, 2.10, 2.11**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: doubles, and numbers built from digit strings (exponent forms, ties at the seventh decimal, negatives that round to zero). Oracle: an independent `bigint` reference that scales the shortest decimal text by 10^6, divides half up on the magnitude, then applies grouping, padding and sign. Shrinks to the smallest magnitude that differs.

  - [x] 6.3 Implement number formats and the format source (`src/rules/number/format.ts`, `src/rules/number/source.ts`)
    - Create `NumberFormatSource`, `noNumberFormats` (returns `undefined` for every cell) in `source.ts`, and `parseNumberFormat(code)` and `displayNumber(n: number, formatCode: string | undefined): string` in `format.ts` by the grammar of the design's "Supported number formats": one section, a `$` or quoted prefix that may be absent, `0` or `#,##0`, one to six decimal zeros, and a `%` or quoted suffix that may be absent. `General` in any letter case, an empty code and a missing code mean no format. Anything else (`;`, `[`, `@`, `_`, `*`, `?`, `E+`, dates) falls back to a Plain_Number. Rounding reuses `roundDecimalString`. `%` moves the decimal point two places by string work. A negative number gets a hyphen-minus before the prefix, only when the rounded text is not all zeros.
    - Write text, booleans, "empty" and error codes as Requirement 2 criterion 12 says, in a small `displayValue(observed, formatCode)` helper in `format.ts`, so only numbers take a format.
    - Unit tests: each grammar case; `0.00`, `#,##0`, `$#,##0.00`, `0.0%`, `"EUR "0.00`; each rejected form falls back to the Plain_Number; `General`, `general`, `` and `undefined`; negative and rounded-to-zero values; `noNumberFormats.formatOf` for any cell.
    - _Requirements: 2.12, 2.14, 2.18_

  - [x] 6.4 Write property test for number formats
    - **Property 4: Formats apply only when supported**
    - **Validates: Requirements 2.12, 2.14, 2.15, 2.16, 2.17, 2.18**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: format codes from the grammar plus near misses (`;`, `[Red]`, `@`, `0.0000000`), and numbers. Oracle: a reference formatter that uses the Property 3 `bigint` reference. Shrinks to the shortest code. This test covers parsing, applying and the fallback. Which cell's format a displayed value takes (2.15 to 2.17) is also checked in Property 28 (task 20.5).

- [x] 7. Rule sentences (`src/rules/sentence/ruleSentence.ts`)
  - [x] 7.1 Add generators for resolved bindings
    - Create `src/testing/arbRules.ts` with `arbProbeRange` (decimals, negatives, large counts, load outside the range), `arbResolvedCell` (names with spaces, quotes, non-ASCII) and `arbBinding` (a `ResolvedBinding` of every kind, with random labels and numbers; an offsetting binding leaves the `loadDerived` key out when it has no derived amount, never sets it to `undefined`, and the generator produces both an absent and a positive derived amount). Later tasks add `arbCellIndex`, `arbRule` and `arbFaultyRule` to this file.
    - Unit tests: generated bindings satisfy the type's invariants (min not above max, resolution above 0, non-empty lists) and pass `isPlainData`.
    - _Requirements: 2.8_

  - [x] 7.2 Implement Rule_Sentence
    - Create `ruleSentence(binding: ResolvedBinding, fmt: NumberFormatSource): string` from the six fixed templates of Requirement 2, criteria 2 to 6, with the Sort_Block written as the first corner's Cell_Label, a colon and the second corner's address with no sheet. Bounds lower and upper are Display_Numbers in the Watched_Cell's format. Lists use `joinLabels` in Rule_Cell_Order.
    - Unit tests: one exact sentence per kind and pattern, including `Sheet1!A2:C20`, the Direction example `Sheet1!E12 should never go down when Sheet1!B2 goes up.`, a Totals sentence with three Row_Cells, a Bounds sentence with two Input_Cells and a format source that gives the Watched_Cell a format, and the same rule built twice.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8_

  - [x] 7.3 Write property test for Rule_Sentence
    - **Property 1: Rule_Sentence is the template, and deterministic**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: resolved bindings of every kind with random labels and numbers. Oracle: a template builder written separately in the test. Shrinks to the smallest rule that differs.

- [x] 8. Binding validation (`src/rules/binding`)
  - [x] 8.1 Add generators for cell indexes and rules
    - Extend `src/testing/arbRules.ts` with `arbCellIndex` (constants, formulas, empties, array ranges, several sheets), `arbRule` (a valid `RuleSpec` of every kind and pattern against a generated index) and `arbFaultyRule` (a valid rule with injected faults at random positions, several per item).
    - Unit tests: every sheet and cell that `arbRule` names exists in the generated index, `arbRule` output is plain data, and `arbFaultyRule` output differs from its valid source in at least one injected fault. The check that a valid rule validates and a faulty one does not is Property 7 (task 8.5).
    - _Requirements: 1.8, 4.16_

  - [x] 8.2 Implement reason codes and plain-words text (`src/rules/binding/reasons.ts`)
    - Create `BINDING_REASON_ORDER` (a list of `BindingReasonCode` in the order of Requirement 4, criteria 1 to 15) and `describeBindingIssue(issue: BindingIssue): string`. Each text names the item as written or by Cell_Label, and gives every reason in plain words, with the count and limit for `too_many_cells` and the constant type for `not_a_number`.
    - Unit tests: one text per reason code; an issue with two reasons lists both in `BINDING_REASON_ORDER`; no text holds a dash or the words "Error:" from a library.
    - _Requirements: 4.16_

  - [x] 8.3 Implement binding validation, part 1: sheets, cells and values (`src/rules/binding/validate.ts`)
    - Create `validateBinding(spec: RuleSpec, index: CellIndex): BindingResult` and the `ResolvedBinding` it returns. This part checks, for every parameter in the order of the `RuleSpec` fields: unknown sheet, invalid address, ranges only where accepted, too many cells, formula cell, empty cell, not a number, the Sort_Block cell reasons (formula, empty, error constant), and too few rows. A Sort_Block accepts number, text and boolean constants (Drafting assumption 1). Compute `loadDerived` for the Offsetting_Pair_Pattern; the key is left out of the binding when there is no Load_Derived_Amount, never set to `undefined`, so the binding passes `isPlainData`.
    - Lists of cells: a list (the Input_Cells of a Bounds_Rule, the Row_Cells and Input_Cells of a Totals_Rule) is a list of entries, and each entry names its own sheet (and, for an input list entry, its own probe). First a count pass over the list's entries: read each entry on its own sheet, keeping its sheet, its probe and its own issues, and using the rectangle size, not the cells. Then, only when the list's total is at most 1,000, expand each entry with `expandRange`, keeping which entry each cell came from. A list over the limit gives one too-many-cells issue with the total and builds no addresses (Requirement 4.5). Every bad entry gives its own issue; the validator does not stop at the first.
    - Create and export `BindingReasonCode` and `BindingIssue` here only as re-exports: `export type { BindingReasonCode, BindingIssue } from '../types'`. Task 1.2 declared them in `src/rules/types.ts` and promised this re-export from `binding/validate.ts`. Report this placement.
    - Unit tests: one case per reason, a range of three bad cells giving three issues in expansion order, a cell that fails two checks listed once with both reasons, an `A01` address on an unknown sheet giving both reasons, two entries of one list on different sheets with the same address staying two cells, two malformed entries giving two issues, entries that each fit but together exceed 1,000 cells giving one too-many-cells issue with the total, a Sort_Block of one row, a Sort_Block with a text constant accepted, an Input_Cell with a text constant rejected with its type, `loadDerived` absent (the key is not present, and the binding passes `isPlainData`) and positive.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9_

  - [x] 8.4 Implement binding validation, part 2: numbers and cross checks
    - In the same file, add: duplicate cell among Input_Cells or among Row_Cells, cell used twice (a watched cell or Total_Cell that is also an Input_Cell, or the Total_Cell that is also a Row_Cell), lower above upper, min above max, resolution not positive, negative refund amount, non-finite number (NaN, Infinity, -Infinity in any number of the binding), and probe range missing where one is needed. Check the whole binding, list each invalid item once with every reason that applies, in the order of the Rule's parameters, and give a valid rule its `ResolvedBinding`.
    - Unit tests: one case per reason; several faults at once on one cell; a Bounds rule with lower equal to upper accepted; a refund-amount min of 0 accepted and -1 rejected; every kind without its Probe_Range rejected with the cell named; a fully valid rule of each kind resolves.
    - _Requirements: 1.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16_

  - [x] 8.5 Write property test for binding validation
    - **Property 7: Binding validation lists every reason once, in order**
    - **Validates: Requirements 1.8, 4.1, 4.2, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: models with constants, formulas, empties and array ranges, then rules with injected faults at random positions (several per item), and valid rules. Oracle: a reference validator written separately in the test, which follows the model-only reading of design Decision R2 (a cell that a dynamic array formula spills into, with no cell of its own and outside every array range, is empty for the oracle too, as an unannotated spill cell); a missing Probe_Range where one is needed is rejected, and a valid rule resolves. Shrinks to the fewest faults.

- [x] 9. Checkpoint - Pure modules
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Seeded generator and Resolution_Grid (`src/rules/probe`)
  - [x] 10.1 Implement the seeded generator (`src/rules/probe/prng.ts`)
    - Create `seedFromRule(binding: ResolvedBinding): [number, number, number, number]` (a `cyrb128` hash of a canonical string of the kind, pattern and resolved parameters: canonical addresses, sheet keys, probe ranges, bounds, in rule order, keys sorted, numbers written with `String(n)`, no workbook value, no rule id, no time), `makeRng(seed): Rng` (`sfc32` after 12 discarded outputs) and `nextBelow(n: bigint): bigint` (a `bigint` of `bitLength(n) + 64` bits taken modulo `n`). Both algorithms are written in the repo, with no dependency. No `Math.random` and no `Date.now`.
    - Unit tests: fixed seeds give fixed first outputs; the same binding gives the same seed; changing any one parameter changes the seed; `nextBelow(1n)` is 0; `nextBelow` stays in range for `n` of 2, 3, 2^64 and 2^200.
    - _Requirements: 7.4_

  - [x] 10.2 Write property test for the seeded generator
    - **Property 10: The seeded generator is deterministic and in range**
    - **Validates: Requirements 7.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: rules and `bigint` bounds up to 2^200. Oracle: replay equality of the same seed, a different seed for any changed parameter (collisions aside), and the range check `[0, n)`. Shrinks to the smallest `n`.

  - [x] 10.3 Implement the Resolution_Grid (`src/rules/probe/grid.ts`)
    - Create `ResolutionGrid`, `buildGrid(range: ResolvedProbe, load: number): ResolutionGrid` and `buildRefundGrid(range: ResolvedProbe, loadDerived: number | undefined): ResolutionGrid` as in the design's "Resolution_Grid". The series is computed on decimal strings scaled to a common power of ten in `bigint`, never by a float sum. `buildGrid` adds max, the load value (even outside min to max) and zero when `min <= 0 <= max`. `buildRefundGrid` adds max and `loadDerived` when it exists, never a cell load, and never 0. `at(i)` is strictly ascending and `indexOf(at(i))` is `i` when the series points are distinct doubles; when two series points are the same double, `at` is non-decreasing and nothing throws. `indexOf(v)` gives `undefined` for a non-member, and `size` is a `bigint` that counts positions, not distinct values.
    - Unit tests: the planted range min 0, max 200,000, resolution 1 has 200,001 members with 100,000 and 100,001 adjacent; a 0.1 resolution has no float drift (`0.30000000000000004` is not a member); a negative min; a load outside the range joins; zero joins only when in range; a refund grid with and without `loadDerived`; two series points that are the same double leave a repeated member without throwing, and `size` still counts both positions (for example min 2^53, max 2^53 + 2, resolution 1 gives a `size` of 3 with two neighbouring positions holding one value).
    - _Requirements: 7.6, 7.7, 7.9_

  - [x] 10.4 Write property test for the Resolution_Grid
    - **Property 9: Resolution_Grid contents**
    - **Validates: Requirements 7.6, 7.7, 7.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: decimal ranges (0.1 steps, negative min, huge counts, load outside the range), plus degenerate ranges where two series points are the same double. Oracle: a list built with exact `bigint` decimals for small sizes; checks `size` (positions, not distinct values) and that a non-member gives `undefined`. For ranges whose series points are distinct doubles it also checks that `at` is strictly ascending and `indexOf(at(i))` equals `i`. For a degenerate range it checks only that `at` is non-decreasing, that no call throws, and that `indexOf` of a member returns an index whose `at` equals it (the design's limit stays, and no rejection is added). Shrinks to the smallest range.

- [x] 11. Probe generation (`src/rules/probe`)
  - [x] 11.1 Implement scenario spaces (`src/rules/probe/space.ts`)
    - Create the scenario space of each kind with its size, a way to list every distinct scenario, and a way to draw one: grid products for Direction, Bounds and Totals; row arrangements for the Resort_Pattern, counted as the `bigint` multinomial over classes of equal rows; (X, R) pairs for the Offsetting_Pair_Pattern, with R never 0. Add `ENUM_LIMIT = 4000`: at or below it, list all distinct scenarios, shuffle with a Fisher-Yates driven by the seeded generator, and take them until the budget ends; above it, draw and skip repeats with at most `20 x Probe_Budget` draws.
    - Unit tests: a space smaller than the budget is listed once each with no repeat; a space above `ENUM_LIMIT` hits the draw cap and stops; the same seed gives the same order; the multinomial for rows with duplicates; the pair space never holds R equal to 0.
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

  - [x] 11.2 Implement the required Probes (`src/rules/probe/required.ts`)
    - Create the required Probes of each kind in the exact orders of Requirement 7, criteria 6 to 9. Direction: min, max, and zero when in range (the load is the Baseline_Run). Bounds and Totals: for each Input_Cell in Rule_Cell_Order its min, max and zero when in range with all others at load, then every cell at min, then every cell at max. Resort: reversed rows, ascending by first column, descending by first column (a stable sort with spec 1's `compareValues`, numbers before text before booleans, text without letter case, ties keep load order), skipping any arrangement equal to the load one or one already used. Offsetting: X from the load value, min, max, zero when in range (skipping repeats), and for each X, R from `loadDerived` when it exists, the refund min when above 0, and its max.
    - Unit tests: the exact order for each kind on a small example; zero not repeated when it equals min; a skipped arrangement; `loadDerived` first; a refund min of 0 not used as R; duplicates removed.
    - _Requirements: 7.5, 7.6, 7.7, 7.8, 7.9_

  - [x] 11.3 Implement the probe stream and request builder (`src/rules/probe/plan.ts`)
    - Create `ProbeStream` (required Probes first, then drawn Probes from the space, each scenario once, the load scenario skipped) and `toRequest(binding, scenario, outputs): ScenarioRequest`. Only changed slots become Input_Assignments, at most one per cell. The offsetting scenarios assign all three cells (X, -R, +R), and the Reference scenario assigns X, 0 and 0. A Resort scenario assigns the load value of the cell at the same position in the permuted arrangement to each Sort_Block cell and never assigns a formula cell. The design names no file for `toRequest`; this task places it in `plan.ts`. Report that.
    - Unit tests: no assignment for an unchanged slot; one assignment per cell; the offsetting changed run and Reference run assignments; a Resort request moves constants only inside the block; the stream is deterministic for one binding; the stream ends when the space is used up.
    - _Requirements: 7.4, 7.5, 8.2, 8.5, 8.6_

  - [x] 11.4 Write property test for Resort arrangements
    - **Property 13: Resort arrangements are permutations of rows**
    - **Validates: Requirements 7.8, 8.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: Sort_Blocks of 2 to 8 rows with many duplicate rows. Oracle: row multiset comparison, and a separately written stable sort for the ascending and descending arrangements. Checks that every changed run assigns constants only inside the block, that no arrangement repeats or equals the load one, and that no formula cell is assigned. Shrinks to the fewest rows.

- [x] 12. Checkpoint - Probe generation
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Comparison, status and the run context (`src/rules/compare`, `src/rules/check`, `src/rules/wiring`)
  - [x] 13.1 Implement observed values and equality (`src/rules/compare/observed.ts`)
    - Create `toObserved(result: CellResult): Observed | 'cannotTest'` and `valuesEqual(a: Observed, b: Observed): boolean`. Numbers are equal when `Math.abs(a - b) <= EQUALITY_TOLERANCE`. Text and booleans compare exactly with letter case counted. Errors are equal when codes are equal. Different kinds are unequal, an empty value equals only an empty value, and zero-length text is text, not empty. A cannot-test result never becomes an `Observed`. Re-export `Observed` from `types.ts`.
    - Unit tests: a difference of exactly 0.000001 is equal and 0.0000011 is not; `"a"` against `"A"`; `true` against `1`; empty against `""`; two `#N/A` errors; `#N/A` against `#DIV/0!`; a cannot-test result maps to `'cannotTest'`.
    - _Requirements: 9.1, 9.2, 9.3, 9.4_

  - [x] 13.2 Implement the judging functions (`src/rules/compare/judge.ts`)
    - Create `judgeDirectionPair`, `judgeBounds`, `judgeTotals` and `judgeUnchanged` by Requirement 9, criteria 5 to 10. Direction: a pair breaks when the output at the higher value is below the lower's by more than the tolerance, and an error, text, boolean or empty output breaks the scenario with that value as the actual value. Bounds: below lower or above upper by more than the tolerance, and a non-number breaks. Totals: the sum of Row_Cells in rule order with an empty counting 0, a Row_Cell that is an error, text or boolean makes the scenario break with the first such Row_Cell named for "not calculable because", and a Total_Cell that is not a number breaks. Unchanged: a break when `valuesEqual(changed, reference)` is false, except two errors with the same code are equal.
    - Unit tests: each kind with a break, no break and a boundary case; an empty Row_Cell; an error Row_Cell naming the first; an Unchanged Reference error with the same code in the changed run; a Direction output that is text.
    - _Requirements: 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 13.8_

  - [x] 13.3 Implement status resolution (`src/rules/check/status.ts`)
    - Create `resolveStatus(f: { bindingFailed: boolean; rejected: boolean; cantTest: boolean; broken: boolean }): RuleStatus` with the precedence Not_Run, then Can't_Test, then Broken, then Holds. A rejection ranks as a failed binding.
    - Unit tests: all 16 combinations against a precedence table written in the test.
    - _Requirements: 12.1, 12.6, 12.12, 12.13, 12.14_

  - [x] 13.4 Implement the run context and the clock (`src/rules/check/context.ts`, `src/rules/wiring/clock.ts`)
    - In `context.ts`, create `PortResult`, `ScenarioPort`, `CheckEvent` (the `ruleStarted`, `ruleChecked`, `checkPaused` and `checkEnded` members of `RulesEvent`), `CheckDeps` (as in the design, plus a `checkId: number`), `CheckEnd`, `RunCache` (keyed by the request's sorted assignments and outputs), and a `CheckContext` whose `send(request)` returns the cached result without a run, checks `isCurrent` and waits on `untilNotLoading` before posting, awaits each run before the next (throwing an internal error if a second send starts first), yields to the page through `yieldToPage` when 50 ms have passed since the last yield, and counts probe runs, Reference runs and narrowing runs separately. In `wiring/clock.ts`, create the injected `clock` and `yieldToPage` (the only place that may use `performance.now` or `setTimeout`).
    - Report: the design signature `runCheck(deps, rules)` has no check id, and events need one; this task puts `checkId` in `CheckDeps`.
    - Unit tests with a fake clock and fake port: a cached request is not sent twice; a stale check sends nothing; a run while `phase` is loading waits; a second concurrent send throws; a yield happens at 50 ms and not before; counters stay separate.
    - _Requirements: 6.6, 7.3, 8.3, 8.5, 15.3_

  - [x] 13.5 Add the fake scenario port and sheet functions
    - Create `src/testing/fakeScenarioPort.ts` (`FakeScenarioPort`: answers from an `arbSheetFunction`, logs every request in order, can reject, fail the engine, return cannot-test at a chosen run, or answer late) and add `arbSheetFunction` (a piecewise table over the input slots giving numbers, errors, text or cannot-test, as plain data so it shrinks) to `src/testing/arbRules.ts`.
    - Unit tests: the same request gives the same answer; the log keeps order; each injected failure fires at the chosen run only; a table function shrinks to fewer rows in a hand-made counterexample.
    - _Requirements: 8.3_

  - [x] 13.6 Write property test for comparison
    - **Property 15: Comparison follows the rules**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 13.8**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: values near the tolerance, every kind, rows with empties and errors. Oracle: a reference judge written separately in the test (tolerance 0.000001 inclusive, exact text and booleans, equal error codes equal, different kinds unequal, error or non-number outputs break Direction, Bounds and Totals, an Unchanged Reference error with the same code does not break, an empty Row_Cell counts 0, the first non-number Row_Cell is named). Checks that a cannot-test value is never used in a comparison; that the rule then becomes Can't test is also checked in Property 23. Shrinks to the smallest values.

  - [x] 13.7 Write property test for status precedence
    - **Property 21: Status precedence**
    - **Validates: Requirements 12.1, 12.6, 12.12, 12.13, 12.14**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: all 16 combinations, and random traces: generated sequences of the facts a check can meet (a failed binding, a rejection, a cannot-test result, a break), folded into the four flags of `resolveStatus` by a fold written in the test. This task does not run `checkRule`; it uses only `resolveStatus` and the folded flags. (In the owner's order the held property tests run after group 27, so `checkRule` of group 16 exists by then.) Oracle: a precedence table (Not_Run, Can't test, Broken, Holds); a Not_Run from a rejection outranks anything found before it; each rule has exactly one status. Shrinks to the smallest trace.

- [x] 14. Narrowing (`src/rules/narrow`)
  - [x] 14.1 Implement the Smallness_Order and the best-scenario holder (`src/rules/narrow/smallness.ts`)
    - Create `ScenarioSize`, `OffsetSize`, `compareSmallness(a, b): -1 | 0 | 1` (changed count, then total distance, then the changed indexes compared lexicographically so the earlier cell wins, then `tryOrder`), `compareOffsetSmallness` (R, then distance of X from the load value, then `tryOrder`) and a `Best` holder that keeps the smallest breaking scenario offered to it. Number distance is `abs(value - load)` summed in Rule_Cell_Order. Text and boolean distance is 0 when equal to the load value and 1 otherwise. For the offsetting pair the load values are those of the Reference scenario of X.
    - Unit tests: each criterion decides in turn; ties in earlier fields fall through; text and boolean distance 0 and 1; `Best` keeps the smaller of two offers and the earlier tried on a full tie.
    - _Requirements: 11.2, 11.3, 11.4, 11.5_

  - [x] 14.2 Write property test for the Smallness_Order
    - **Property 19: Smallness_Order is a strict total order**
    - **Validates: Requirements 11.2, 11.3, 11.4, 11.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: random sizes with ties in each field. Oracle: antisymmetry, transitivity, and 0 only for the same `tryOrder`, by sort-and-check against a lexicographic key. Shrinks to a three-element counterexample.

  - [x] 14.3 Implement Direction narrowing (`src/rules/narrow/direction.ts`)
    - Create `findBreakingPair(points)` (the scan of N1 step 1: the first adjacent probed pair in ascending order whose output at the higher value is below the lower's by more than the tolerance, which has the lowest higher value) and `narrowPair(ctx: CheckContext, grid: ResolutionGrid, a: bigint, b: bigint): Promise<NarrowedPair>` by N1: take the member nearest the middle by index, keep `(a, middle)` when it breaks even if `(middle, b)` also breaks, otherwise `(middle, b)`, and repeat until the two are adjacent. If neither half breaks, or the middle output is not a number, stop with the note `pairNotNarrowed` and the narrowest pair known. Stop at the Narrowing_Cap with `capRanOut`. Narrowing runs count against the cap only when actually sent.
    - Unit tests with the fake port and table functions: a clean bisection to adjacent members; both halves breaking keeps the lower; one half breaking; neither breaking gives the note; the cap running out gives the narrowest known pair and the note; a cache hit costs nothing; the number of runs is at most `ceil(log2 gap)`.
    - The design names `findBreakingPair` only in prose (N1 step 1). Report that this task exports it.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.9, 10.10, 10.11_

  - [x] 14.4 Write property test for Direction bisection
    - **Property 17: Bisection keeps the lower half and terminates**
    - **Validates: Requirements 10.2, 10.3, 10.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: tables where both halves break, one half breaks, or neither (tolerance effects). Oracle: a separate bisection written over a list. Checks that each step tests `(a, m)` first, the gap at least halves, the loop ends in at most `ceil(log2 g)` steps, and no pair is reported unless it is a Breaking_Pair of values that were run. Shrinks to the smallest gap.

  - [x] 14.5 Implement shrinking for Bounds, Totals, Resort and non-number Direction breaks (`src/rules/narrow/shrink.ts`)
    - Create `shrinkScenario(ctx, binding, scenario, judge)` by N2: a reset pass that sets changed slots back to their load values from the last to the first and repeats until a pass keeps nothing; for the Resort_Pattern a swap pass that puts a load row back by swapping two rows and keeps the swap when the scenario still breaks; then a distance pass that bisects each changed numeric slot toward its load value in grid index space with no assumption of monotonicity. Offer every breaking scenario seen to the `Best` holder of task 14.1 and report the holder's scenario. Stop at the Narrowing_Cap with the note `capRanOut`. With `narrowingCap` 0 send nothing and give the note `noNarrowing`.
    - Unit tests with the fake port: a break that needs two of three changed cells; a break that stays after every reset; a Resort break reduced by swaps; a distance bisection that does not assume one crossing; the cap; a cap of 0; text and boolean slots take only the reset pass.
    - _Requirements: 10.6, 11.1, 11.2, 11.6, 11.10, 11.11_

  - [x] 14.6 Implement shrinking for the Offsetting_Pair_Pattern
    - In `shrink.ts`, add `shrinkOffsetting(ctx, binding, pair)` by N3: reduce R at fixed X by bisecting the refund grid index with a virtual index -1 for R equal to 0 that is never run; then reduce X toward the Base_Cell load value by bisecting in the Base_Cell grid index space with truncating division, sending the Reference for a new X first when it is not cached (it counts as a narrowing run); keep the smallest breaking pair under `compareOffsetSmallness` in the `Best` holder; report Base = X, Refund = -R, Rebooking = +R.
    - Unit tests with the fake port: R reduced to the grid minimum; X reduced toward the load value from above and below; a Reference for a new X sent once; the cap running out; a pair that cannot be reduced.
    - _Requirements: 8.5, 11.1, 11.5, 11.6, 11.11_

- [x] 15. Checkpoint - Comparison and narrowing
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 16. The check of one rule (`src/rules/check`, `src/rules/wiring`)
  - [x] 16.1 Implement the engine port adapter (`src/rules/wiring/enginePort.ts`)
    - Create the adapter from spec 1's `EngineClient` (through the service's `runScenario` of task 3.1) to `ScenarioPort`. `ScenarioRejectedError` becomes `{ kind: 'rejected', rejection }`, `EngineFailureError` becomes `{ kind: 'engineFailed' }`, and an outcome becomes `{ kind: 'outcome', outcome }`. This is the only file under `src/rules` that imports spec 1's client error classes.
    - Unit tests with spec 1's fake worker: each of the three results; a late answer from a terminated worker is dropped by spec 1 and never reaches the port.
    - _Requirements: 8.3, 15.3, 15.4_

  - [x] 16.2 Add the in-process engine port
    - Create `src/testing/inProcessEnginePort.ts`: a `ScenarioPort` over spec 1's real `FormulaEngine` behind its fake worker host, for the tests that need real evaluation (Properties 5, 25, 27 and the sample tests).
    - Unit tests: a small workbook loads and a run returns the expected values; a rejected request returns `rejected`; a run leaves the workbook unchanged.
    - _Requirements: 8.4_

  - [x] 16.3 Implement the check of one rule: validation, baseline and statuses (`src/rules/check/checkRule.ts`)
    - Create `checkRule(deps, rule): Promise<RuleResult | 'stale' | 'engineFailed'>`. Step one validates the binding with `validateBinding`, before any run. A failed binding gives Not_Run with the issues and no run. Step two sends the Baseline_Run (empty assignments, the watched cells: the Watched_Cell, or the Total_Cell then every Row_Cell). A rejection gives Not_Run with `describeRejection` text; `engineFailed` returns `'engineFailed'`; any cannot-test result gives Can't_Test with the cells and reasons in the order Total_Cell or Watched_Cell then Row_Cells and sends no probe. A Direction, Bounds or Totals rule whose Baseline_Run itself breaks reports the load values of its Input_Cells as the Breaking_Input, with the note `noNarrowing` when the budget is 0. Check `isCurrent` after every `await` and return `'stale'` when the revision changed. Count `scenariosTried`: the Baseline_Run, every probe run and every Reference run sent, never narrowing runs. Resolve the status with `resolveStatus`. An exception is not caught here (task 18.2).
    - Unit tests with the fake port: a failed binding sends nothing; a baseline rejection; a baseline cannot-test in a Row_Cell; a baseline break; a stale revision; `scenariosTried` for a clean run. The later cannot-test response needs a second request, so it is tested in task 16.4.
    - _Requirements: 4.17, 4.18, 4.19, 8.1, 12.2, 12.3, 12.4, 12.12, 12.14, 13.11_

  - [x] 16.4 Implement the Direction path
    - In `checkRule.ts`, add the Direction probes from `ProbeStream` through `ctx.send`. Probes continue to the end unless a probe gives an error value or a non-number, which stops the probes and sends the break to `shrinkScenario` (no "from" value). Otherwise find the lowest-higher-value Breaking_Pair with `findBreakingPair`, call `narrowPair`, and build `BrokenDetail` with `pair`, the expected value `notBelow` the output at the from value, and the actual value at the raised value. A stuck pair or a cap that ran out carries the matching note. Holds when no probe breaks. This is the first path that sends a request after the Baseline_Run, so it also adds the later cannot-test handling to the shared probe loop of `checkRule.ts`: a probe or narrowing run that returns `cannotTest` for a watched cell stops the loop, discards any break found so far, and gives Can't_Test with the cells and reasons in the order of task 16.3. The Bounds, Totals and Unchanged paths (tasks 16.5 to 16.7) use the same loop.
    - Unit tests with the fake port: the planted-shaped table (one breaking adjacent pair) gives the pair 100,001 from 100,000; a break only in a drawn probe; an error output; a text output; a cap of 0; no break gives Holds with the right `scenariosTried`; a later cannot-test response (a clean baseline, then a probe that returns cannot-test) gives Can't_Test, and does so also after a break was found earlier.
    - _Requirements: 7.6, 9.5, 9.9, 9.10, 10.1, 10.4, 10.6, 10.7, 10.8, 10.10, 10.11, 12.5, 13.5, 13.6_

  - [x] 16.5 Implement the Bounds and Totals paths
    - In `checkRule.ts`, add the probes for Bounds and Totals, stopping at the first break, then `shrinkScenario`. Bounds expected value `between {lower} and {upper}`. Totals expected value is the sum of the Row_Cells in the breaking scenario and the actual value is the Total_Cell, or `notCalculable` naming the first Row_Cell that is an error, text or boolean.
    - Unit tests with the fake port: a Bounds break at one cell; a Totals break; an empty Row_Cell counted as 0; an error Row_Cell; no break gives Holds; the shrunk result has fewer changed cells than the first break.
    - _Requirements: 7.7, 9.6, 9.7, 11.1, 13.7, 13.8_

  - [x] 16.6 Implement the Unchanged path for the Resort_Pattern
    - In `checkRule.ts`, add the Resort probes (the Reference is the Baseline_Run) stopping at the first break, then `shrinkScenario` with the swap pass. The expected value is the Reference and the actual value is the changed output.
    - Unit tests with the fake port: a break on one arrangement; a block with all rows equal (one arrangement, no probe); a space smaller than the budget tried once each; a break reduced by swaps.
    - _Requirements: 7.8, 8.6, 9.8, 11.1, 13.4_

  - [x] 16.7 Implement the Unchanged path for the Offsetting_Pair_Pattern
    - In `checkRule.ts`, add the offsetting probes. Send the Reference run (X, 0, 0) once per X immediately before the first changed run at that X, only when two runs of budget remain, cache it, reuse it for every R at that X (narrowing included), and count it once. Send the changed run (X, -R, +R). Compare with `judgeUnchanged` against the cached Reference. On a break call `shrinkOffsetting`. Report the Base_Cell, Refund_Cell and Rebooking_Cell values as the Breaking_Input.
    - Unit tests with the fake port: the exact run order for a small range including `loadDerived`; a Reference never sent twice; R never 0; a break at the first changed run needs no narrowing; the budget stopping before a Reference; a Holds run counts Reference runs once in `scenariosTried`.
    - _Requirements: 7.9, 8.2, 8.5, 9.8, 11.5, 14.2_

- [x] 17. Properties of the check of one rule
  - [x] 17.1 Write property test for a rejected binding
    - **Property 8: A rejected binding sends nothing**
    - **Validates: Requirements 4.17, 4.18, 4.19, 12.12, 12.14**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: rules with faults, and a port that rejects at a random run. Oracle: the port's call counter (no run for a failed binding, validation before the Baseline_Run, a rejection at any run gives Not_Run with no break and no Holds). Shrinks to the earliest rejecting run.

  - [x] 17.2 Write property test for probe order and budget
    - **Property 11: Probes never repeat and respect the budget and order**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 7.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: rules of every kind with small and large spaces, budgets 0 to 50. Oracle: the request log of the fake port and a separately written required-order list. Checks that requests are pairwise different, probe and Reference runs are at most the budget, required Probes come first in the order of Requirement 7, a space smaller than the budget is tried completely once, and `scenariosTried` equals the runs sent (Baseline_Run included, narrowing not). Shrinks to the smallest rule and budget.

  - [x] 17.3 Write property test for offsetting runs
    - **Property 12: Offsetting pair runs**
    - **Validates: Requirements 7.9, 8.2, 8.5, 14.2**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: base and refund ranges, load values with and without a derived amount. Oracle: the request log. Checks that a Reference run is sent exactly once for each X and before the first changed run at that X, the changed run assigns X, -R and +R, R is never 0, `loadDerived` comes first when it exists, a reused Reference counts once, every drawn pair comes after every required pair, and a drawn X is a member of the Base_Cell grid. Shrinks to the fewest X and R values.

  - [x] 17.4 Write property test for well-formed runs
    - **Property 14: Every run is a well-formed Scenario_Run**
    - **Validates: Requirements 8.1, 8.2, 8.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: rules and workbooks. Oracle: request log checks. Checks that the first run of a rule has an empty assignment list and the watched cells as outputs, every later run has at most one assignment per cell with finite numbers, outputs are the watched cells, and the controller uses `ScenarioPort.run` only. Shrinks to the first bad request.

  - [x] 17.5 Write property test for a Direction result
    - **Property 16: A Direction result is an adjacent grid pair that breaks again**
    - **Validates: Requirements 10.1, 10.4, 10.7, 10.8, 10.10, 19.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: grids and piecewise tables as sheet functions (data, so they shrink). Oracle: re-run through the fake port. Checks that the rule is Broken, the reported `raised` and `from` are adjacent grid members unless a note applies, the pair comes from narrowing the lowest-higher-value pair, and re-running both values gives the output at `raised` below the output at `from` by more than the tolerance. Shrinks to the smallest table and grid.

  - [x] 17.6 Write property test for caps and notes
    - **Property 18: Caps and notes**
    - **Validates: Requirements 10.5, 10.11, 11.6, 11.10, 11.11, 13.12**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: caps 0 to 30, rules that need more or fewer runs. Oracle: a run counter and the exact note strings. Checks that narrowing sends at most `cap` runs, a cap of 0 sends none and gives "No narrowing was performed.", a cap that runs out gives "Narrowing stopped before it finished. The limit on narrowing scenarios was used up." with the narrowest pair or scenario known, and a finished narrowing has no note except the stuck-pair note. Shrinks to the smallest cap that shows the fault.

  - [x] 17.7 Write property test for shrinking
    - **Property 20: Shrinking never ends with a larger scenario**
    - **Validates: Requirements 10.6, 11.1, 11.5, 11.8, 11.9, 19.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: Bounds, Totals, Resort and offsetting rules over table functions. Oracle: a log of all runs plus a reference order. Checks that the reported Breaking_Input breaks again when re-run, its actual value equals the re-run value, no tried breaking scenario is smaller under the Smallness_Order, and the reported scenario is not larger than the one narrowing started from (for the offsetting pair under `compareOffsetSmallness`). A Direction break by an error or non-number is shrunk by the same procedure and shows no from value. Shrinks to the smallest inputs and table.

  - [x] 17.8 Write property test for Holds
    - **Property 22: Holds is clean**
    - **Validates: Requirements 12.2, 12.11, 14.4, 19.4, 19.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: rules over sheet functions that never break. Oracle: an independent evaluation of every request sent. Checks that Holds comes only with a passed binding, a Baseline_Run and every budgeted probe run, no cannot-test result, no rejection and no break, and that when every scenario is clean no rule is Broken, Can't test or Not_Run. Shrinks to the smallest rule that gets a wrong status.

  - [x] 17.9 Write property test for Can't test
    - **Property 23: Can't test sends no probes and lists cells in order**
    - **Validates: Requirements 9.4, 12.4, 12.5, 12.7, 12.8, 12.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: ports returning cannot-test at a random run and cell (including any Row_Cell, and a result that appears only in a later run). Oracle: the request log and the `CellResult` order. Checks that the status is Can't test, no probe follows a cannot-test Baseline_Run, no break is shown, and the cells and reasons are listed in the order Total_Cell or Watched_Cell then Row_Cells, with the reasons as the Cell_Results give them. Shrinks to the earliest run.

  - [x] 17.10 Write property test for Broken
    - **Property 24: Broken exactly when a scenario breaks**
    - **Validates: Requirements 12.3, 19.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: table functions with and without breaks. Oracle: an independent judge over the request log. Checks that a rule is Broken exactly when the binding passed, some scenario sent breaks it, and no cannot-test result or rejection occurred. Shrinks to the smallest function.

- [x] 18. The Check (`src/rules/check/runCheck.ts`)
  - [x] 18.1 Implement `runCheck`: order, progress and yielding
    - Create `runCheck(deps: CheckDeps, rules: readonly Rule[]): Promise<CheckEnd>`. Check each rule one after another in the order given, report `ruleStarted` (check id and rule id) and `ruleChecked` (check id, rule id and rule revision) events, and report `checkEnded`. The result of one rule (Not_Run, Can't_Test or Broken) never stops the next rule. There is no cancel. A rule added during a Check is not part of it. Yielding to the page is done by `CheckContext.send` (task 13.4), so the page gets control at least every 100 ms.
    - Unit tests with a fake clock and fake port: rules run in order; a Broken or Not_Run rule does not stop the next; events carry the check id (and the rule revision on `ruleChecked`); the number of events matches the rules; a yield happens during a long rule.
    - _Requirements: 6.3, 6.5, 6.6, 6.9, 6.10_

  - [x] 18.2 Implement `runCheck`: stale results, pause, failure and exceptions
    - In `runCheck.ts`, add: after every `await`, read `isCurrent(ruleId, revision)`; when a rule changed or was removed drop that rule's work and go on with the others; when the workbook was replaced stop and send nothing more; while `phase` is loading wait (report `checkPaused`) and resume when it is not; on `'engineFailed'` end the Check with `engineFailed` and report no result; a late result from an ended Check is dropped. Wrap each rule: an unexpected exception gives that rule Not_Run with `{ internal: true }` (shown as "This rule could not be checked."), one `safeLog.logFault({ category: 'rules', code: 'rules_exception' })`, and the Check goes on. This is the only `safeLog` call site in `src/rules`.
    - Unit tests: a rule edited mid-check drops only its result; a replaced workbook ends the Check with no further run; a file open pauses and then resumes on the same workbook (rejected open) or ends the Check (new workbook); an engine failure ends the Check with no partial result and no Holds; a thrown error gives Not_Run, one log record with only the category and code, and the next rule still runs; a marker string in the thrown message never reaches the log.
    - _Requirements: 6.3, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 17.4_

  - [x] 18.3 Write property test for determinism
    - **Property 25: A Check is deterministic**
    - **Validates: Requirements 7.10, 19.1**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: rules and fake or in-process engines. Oracle: equality of two runs (equal Rule_Results, and the same ordered request log). Shrinks to the smallest rule list.

  - [x] 18.4 Write property test for rule independence
    - **Property 26: Rule order and other rules do not matter**
    - **Validates: Requirements 6.3, 6.9, 19.2**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: lists of 1 to 6 rules, random permutations and subsets. Oracle: per-rule result map equality; a rule that ends Not_Run, Can't test or Broken does not stop the next. Shrinks to two rules.

  - [x] 18.5 Write property test that a Check leaves the workbook unchanged
    - **Property 27: The workbook is unchanged by a Check**
    - **Validates: Requirements 8.4, 19.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: small workbooks and rules, run through spec 1's real `FormulaEngine` with the in-process port of task 16.2, including a Check cut short by a stale result or a rejection. Oracle: a full read of every cell through an empty-assignment run before and after. This rests on spec 1's restore after each run, so it needs spec 1's engine code (built, per the prerequisite). Shrinks to the smallest workbook.

- [ ] 19. Bundled rules data (`src/rules/bundled`)
  - [x] 19.1 Define the bundled-rule table with named placeholders
    - Reopened for the money flag (guided-check-ui Requirement 11, IAC-627): the bundled offsetting-pair rule(s) and the offsetting-pair rule template set `money: true`, and bundled sample rules set `money` where their cells are money. The generic Totals_Rule template stays unflagged. The reopened spec 2 tasks 1.2, 19.1 and 20.4 must run first, before any guided-check-ui screen task.
    - Create `src/rules/bundled/sampleAddresses.ts` (`PENDING`, `AI_BUILT_CELLS`, `CORRECT_CELLS`, `PLANTED_CELLS`, every cell set to `PENDING`, which fails validation on purpose) and `src/rules/bundled/bundledRules.ts` (`BundledRuleEntry`, `BASE_PROBE`, `REFUND_PROBE`, `DEAL_PROBE`, `OFFSET_RULE`, `PLANTED_RULE` and the four-entry table with its Expected_Status values), with the probe ranges and ids of the design's "Sample rules" tables. Fix no cell address and no sheet formula here.
    - Id typing: the four new ids join `SampleId` in task 22.2. Until then, declare them in one `NEW_SAMPLE_IDS` constant in `bundledRules.ts` and export the widened id type from the same file, `export type WidenedSampleId = SampleId | (typeof NEW_SAMPLE_IDS)[number]`. Use it for `BundledRuleEntry.sampleId` and for the `sampleId` of the `workbookChanged` event (task 20.1), so a test can name a new id before the manifest has it. Task 22.2 removes `NEW_SAMPLE_IDS` and `WidenedSampleId` together and types both fields as `SampleId` again. Add no other mechanism. Report this, and report if spec 1 defines `SampleId` as a standalone union that can take the ids directly. Also report, as a one-time observation made when this task is finished, whether every cell of `AI_BUILT_CELLS`, `CORRECT_CELLS` and `PLANTED_CELLS` was `PENDING`. The lasting check is the placeholder guard of task 19.3.
    - Unit tests: exactly four entries with the ids and Expected_Statuses of the design; the two planted entries hold the same `RuleSpec` value; the two commission entries use the same two probe ranges (`BASE_PROBE` and `REFUND_PROBE`); which cells the commission entries bind is not tested until task 22.2 fills them, and no standing test asserts that a cell is `PENDING`, since task 22.2 fills them and the assertion would turn false; `commission-basic` and `findings-tour` have no entry; the table is plain data.
    - _Requirements: 5.1, 5.6, 18.1, 18.3, 18.18, 18.20_

  - [x] 19.2 Write property test for the paired samples
    - **Property 33: The paired samples share their rule and ranges**
    - **Validates: Requirements 18.17, 18.18, 18.20**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: none, since this checks data. Oracle: structural equality and `buildGrid`. Checks that the two planted entries hold the same `RuleSpec`, the AI-built and correct entries hold the same two probe ranges, the planted grid has 100,000 and 100,001 as adjacent members with neither the max nor the load value 97,500 between them, the refund min is 5,000,000 and the base range holds 10,000,000. This needs no sample sheet.

  - [x] 19.3 Write the placeholder guard test
    - Create `src/rules/bundled/placeholderGuard.test.ts`: fail when any file for the four new ids exists under `public/samples/` while any cell of `AI_BUILT_CELLS`, `CORRECT_CELLS` or `PLANTED_CELLS` is still `PENDING`. Include a self-test with a planted violation (a fake directory listing).
    - _Requirements: 18.1_

- [ ] 20. Rules state and result views (`src/rules/state`, `src/rules/view`)
  - [x] 20.1 Implement the rules state reducer (`src/rules/state/rulesState.ts`)
    - Create `RuleEntry`, `RulesState`, `RulesEvent` and the pure reducer as in the design. `workbookChanged` carries the identity of `LoadedWorkbook.model` and the `sampleId` when there is one, typed `WidenedSampleId` (exported by `bundledRules.ts` with `NEW_SAMPLE_IDS`, task 19.1) until task 22.2 puts `SampleId` back, so the tests below can name a new id before the manifest has it; a different key or none discards every rule and result; the same key (a rejected or partial open) keeps them; a new sample key adds the Bundled_Rules whose `sampleId` matches, in bundled order, as ordinary rules, and a file key adds none. `ruleAdded` is ignored when no workbook is loaded. `ruleChanged` and `ruleRemoved` raise the rule's revision and clear its result (the rule shows "not checked yet" with no status). `checkStarted` clears every result before any run and is ignored while a Check runs. `ruleStarted`, `ruleChecked` and `checkPaused` carrying another check id are ignored. Two more checks apply, and no event gains a field: `ruleStarted` (check id and rule id, no revision) is also ignored when its rule is no longer in the list, and `ruleChecked` is also ignored when its revision is not the rule's current one or its rule is gone. `checkPaused` carries no rule id and no revision, so only its check id is checked. Rules are kept in memory only: the module has no storage, file or server access.
    - Unit tests: one case per event and per rule of the design's "Rules state"; bundled rules appear for a sample (one of the ids in `NEW_SAMPLE_IDS`) and not for a file with the same bytes; bundled rules can be changed and removed; a rejected open keeps rules and results; an engine failure clears them; ordering is order added with bundled first; a late `ruleChecked` is ignored; a second `checkStarted` is ignored.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 5.2, 5.3, 5.4, 5.5, 6.4, 6.7, 6.8, 15.1, 15.2, 15.6_

  - [x] 20.2 Write property test for the rules state
    - **Property 29: Stale results are never shown**
    - **Validates: Requirements 3.1, 3.2, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 6.4, 6.5, 6.7, 6.8, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: event sequences (workbook replaced, rejected or partial open, engine failure, rule added, changed or removed, Check started or ended, late `ruleChecked`) with a fake port that answers late. Oracle: a reference reducer model written separately. Checks that a Check never reports a result of another Check, workbook or rule revision, a new workbook or an engine failure clears all rules and results, a rejected or partial open keeps them, a changed or removed rule shows as not checked yet, a second start is ignored while a Check runs, a start clears old results first, no rule can be added with no workbook, rules are listed in the order added with Bundled_Rules first, any rule can be changed or removed, a file open adds no Bundled_Rule, progress is finished over total, and `runCheck` sends no run once `isCurrent` is false or while `phase` is loading. Shrinks to the shortest event list.

  - [x] 20.3 Write property test for bundled rules in the state
    - **Property 32: Bundled rules validate and carry their status**
    - **Validates: Requirements 5.1, 5.2, 5.4, 5.5, 5.6, 5.7, 18.1, 18.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: the table, files and samples as inputs. Oracle: structural checks. Checks that entries are added only for a newly loaded sample whose `sampleId` matches, in bundled order, never for a file even with the same bytes, a bundled rule is checked like any other rule, nothing on the check path reads `expectedStatus` (a test that deep-freezes the table and replaces `expectedStatus` with a throwing getter must still give identical results), and the table is exactly the four entries. The part that runs `validateBinding` against the real sample sheets cannot run until the sheets exist; it is task 27.3. Shrinks to the first bad entry.

  - [x] 20.4 Implement the result views (`src/rules/view/ruleView.ts`)
    - Reopened for the money flag (guided-check-ui Requirement 11, IAC-627): `buildRuleView` writes every figure of a money-flagged rule as a Money_Number (the expected, actual and Off by figures, the input amounts and the sum of a Totals_Rule). Plain_Number rules stay as they are. The reopened spec 2 tasks 1.2, 19.1 and 20.4 must run first, before any guided-check-ui screen task.
    - Create `buildRuleView(rule, result, binding, findings, fmt)` returning plain text and structure for the panel: the Rule_Sentence; "Not checked yet" with no status for a rule with no result; the Holds sentence ("Holds. Coldspot tried {N} scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried.") with N grouped by thousands and "scenario" when N is 1; for Broken, the Cell_Label of the cell that breaks, each input as "{Cell_Label} set to {value}" or "{Cell_Label} raised to {raised} (from {from})", the expected and actual values (`between`, `not below`, `a number`, `not calculable because {Cell_Label} gives {value}`), the sentence "This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks.", the load values when the Baseline_Run broke, and the Not_Narrowed_Note beside the input; for Can't test, the label "Can't test", a statement that the rule was not checked, each cell as a Cell_Label with every reason (the matching spec 1 `cannotTest` Finding's message, found by deep equality of cell and reason, else "This cell cannot be tested."); for Not_Run, the reasons in plain words (`describeBindingIssue`, `describeRejection`, or "This rule could not be checked."). Each value uses `displayNumber` with the format of its own cell as Requirement 2 criteria 15 to 17 say. Findings are read only, to add one note per Lookup_Warning on a watched cell ("{Cell_Label}: {message}") beside the status, which never changes the status. No view says a rule holds without its tried count.
    - Unit tests: one exact text per case above, including N of 1 and 2,001, each of the three note sentences, each expected-value form, a format source that gives the Input_Cell and the Watched_Cell different formats, a Can't test rule with two cells and two reasons on one of them, a Not_Run with two issues, a Lookup_Warning note beside Holds with the status unchanged, and the load-values case.
    - _Requirements: 2.15, 2.16, 2.17, 11.7, 12.7, 12.8, 12.9, 12.10, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.10, 13.11, 13.12, 14.1, 14.2, 16.3, 16.4, 19.7_

  - [x] 20.5 Write property test for the result views
    - **Property 28: Result views are exact**
    - **Validates: Requirements 11.7, 12.10, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.9, 13.10, 13.11, 14.1, 14.2, 19.7, 2.15, 2.16**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: results of every kind and format source. Oracle: a separate text builder written in the test. Checks the Holds sentence with N grouped (singular for 1), the Broken lines in the forms of Requirement 13 with Display_Numbers in the right cell's format, the sentence of Requirement 13 criterion 10, the load values when the break is in the Baseline_Run, the cannot-test cells with reasons, the Not_Run reasons in plain words, the three note texts exactly, that a Broken result says the Breaking_Input is the smallest the search found within the scenarios and range tried and not a proof, and that a Not_Run rule never shows as holding. A result states only what was tried. Shrinks to the smallest result.

  - [x] 20.6 Write property test for Findings and notes
    - **Property 30: Findings are untouched and the note keeps the status**
    - **Validates: Requirements 14.3, 16.1, 16.2, 16.3, 16.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: Findings lists and rules, with the Findings list deep-frozen during a Check and a view build. Oracle: deep equality of the Findings before and after, status comparison with and without a Lookup_Warning on a watched cell, and a check that no Rule_Result text appears in `buildFindingsView` output. Shrinks to the smallest list.

  - [x] 20.7 Write property test that display never changes a result
    - **Property 5: Display never changes a result**
    - **Validates: Requirements 2.13**
    - Property-based test: Kiro runs property-based tests only in the IDE. Create `src/rules/view/displayNeutral.test.ts`. Generator: rules plus a random `NumberFormatSource`. Oracle: metamorphic. Run `checkRule` once per rule through the in-process engine port of task 16.2, then build `ruleSentence` and `buildRuleView` with `noNumberFormats` and with the random source. Assert that the `RuleResult` is deeply equal before and after both views are built; that the two views give the same statuses, `scenariosTried`, Breaking_Input values and Observed values and differ only in text; and that no field of `CheckDeps` or of `checkRule`'s arguments is a `NumberFormatSource`. Shrinks to the smallest rule and source.

- [x] 21. Checkpoint - Check, state and views
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 22. Sample workbooks and their manifest entries (CR-4)
  - [x] 22.1 Verify that each sample's description shows under its label (CR-4, part one)
    - On main, `src/app/SampleList.tsx` already renders each manifest entry's `description` in a paragraph under the button, next to the label "Invented test material". Read it to confirm, and change it only if a check below fails. No manifest entry is added here.
    - Component tests (Testing Library, jsdom), added only where spec 1's tests do not already cover the point (name the spec 1 test that does): every sample shows its label and its description; the label text is unchanged; a long description does not remove the label.
    - _Requirements: 18.2_

  - [x] 22.2 Add the four sample workbooks, manifest entries and generator code (CR-4, part two)
    - This task sits after the rules code and the bundled table because it fills the placeholders of task 19.1 in the same change, and because it needs the AI-built source workbook that the owner adds.
    - Owner material:
      - AI-built sheet: the source is `scripts/samples/ai-built-commission.xlsx`, the AI assistant's own workbook, which the owner adds before this task runs. It is the committed fixture of Requirement 18, criterion 21. If it is missing, stop and ask the owner for it. The generator keeps every formula unchanged and sets only input values and the file title: sheet `Tracker`, months 1 to 12 are the inputs `B19:B30`, `B19` is 10,000,000 and `B20:B30` are 0. Base_Cell `Tracker!B19`, Refund_Cell `Tracker!B20`, Rebooking_Cell `Tracker!B21`, pay cell `Tracker!M21` (the cumulative commission at month 3, the year-to-date commission of Requirement 18, criterion 8).
      - Correct commission sheet: the generator builds it from the Source_Plan with the same sheet name and cell addresses as the AI-built sheet, so that its rule binds the same cells and Probe_Ranges (Requirement 18, criterion 1): quota 111,908,134 in `Tracker!B5`, target incentive 75,000 in `B6`, the plan's printed rate 0.067019% as the constant 0.00067019 in `B7`, the accelerator grid in rows 11 to 15 (0 to 100% of quota at 1.00, above 100% to 105% at 1.50, above 105% to 110% at 2.00, above 110% to 125% at 2.50, above 125% at 3.00, no threshold and no maximum), months in `B19:B30` loaded as on the AI-built sheet, and pay in `M21` as the cumulative commission at month 3. Each month pays the rate times each band's factor times the change in that band's share of cumulative revenue from the month before, so reversed revenue is deducted, as the plan's Reversals section says.
      - Planted pair (an invented three-tier table, with rep R07 as one deal of 97,500 by the 2026-11-22 decision), built from one fixture: sheet `Plan` has headers Tier, From, To, Rate, Commission earned below this tier in row 1; row 2 is 1, 0, 50000, 0.08, 0; row 3 is 2, 50000, 100000, 0.10, `=E2+(C2-B2)*D2`; row 4 is 3, 100000, empty, 0.12, `=E3+(C3-B3)*D3`. Sheet `Deals` has headers Rep, Amount, Stage and one deal per row with Stage "Closed Won", in this order: R01 21000, R01 17500, R02 44800, R02 12250, R03 63100, R04 30500, R04 28000, R04 9400, R05 52600, R06 15900, R06 22300, R07 97500, R08 78200, R09 8800, R09 33300, R09 26700, R10 47900, R10 41100, so R07's deal amount is `Deals!B13`. Sheet `Statement` has headers Rep, Monthly sales, Commission and reps R01 to R10 in rows 2 to 11; for each row r, `B` is `=SUMIFS(Deals!$B:$B,Deals!$A:$A,Ar,Deals!$C:$C,"Closed Won")` and the clean copy's `C` is `=IF(Br<=Plan!$C$2,Br*Plan!$D$2,IF(Br<=Plan!$C$3,Plan!$E$3+(Br-Plan!$B$3)*Plan!$D$3,Plan!$E$4+(Br-Plan!$B$4)*Plan!$D$4))`, with r replaced by the row number; the planted copy is the same except that its last branch is `(Br-Plan!$B$4)*Plan!$D$4`, leaving out `Plan!$E$4`; row 12 is Total with `=SUM(B2:B11)` and `=SUM(C2:C11)`. R07's pay cell is `Statement!C8`. The Direction rule on both copies has Input_Cell `Deals!B13` and Watched_Cell `Statement!C8`, with the Probe_Range of the design (min 0, max 200,000, resolution 1).
    - With that material: add the entries `commission-ai-built`, `commission-correct`, `planted-more-sales-less-pay` and `planted-clean` to `src/samples/manifest.ts` (remove `NEW_SAMPLE_IDS` and the `WidenedSampleId` type of task 19.1 in the same change, and type `BundledRuleEntry.sampleId` and the `sampleId` of the `workbookChanged` event of task 20.1 as `SampleId` again), add the four files under `public/samples/`, extend `scripts/make-samples.ts` and `scripts/samples/fixtures.ts` to build them (the planted pair from one fixture so both copies share their addresses), use `scripts/samples/ai-built-commission.xlsx` as the AI-built formulas fixture, set each file's title to "Invented test material", label each as invented test material, and give the two commission entries the description of the design (Exhibit 10.7, "2008 Sales Commission Plan", document type EX-10.7, filed 2008-05-09 with a Form 10-Q, accession number 0001193125-08-109389, read 2026-11-13 from sec.gov, not a real user's sheet). The AI-built sheet keeps its formulas exactly as written, with only its input values and file title set. Fill every `PENDING` cell in the same change. Regenerate with `docker compose run --rm dev node scripts/make-samples.ts`.
    - Change to an existing spec 1 test: in `src/app/App.test.tsx` the test "disables the drop zone and the samples while a load is in flight" (around line 182) collects every button on the page (`screen.getAllByRole('button')`) and compares their `disabled` values with `[true, true]` and `[false, false]`, which pins the two-entry manifest and the absence of other buttons (task 23.4 adds the Rules_Panel buttons). Read it to confirm. This task scopes that check to the sample buttons, found by each manifest entry's label, and checks every manifest entry (one `disabled` value per entry of `SAMPLE_WORKBOOKS`, all true during the load and all false after). The owner approved this on 2026-11-25 ("Yes, update them", IAC-620 round 1; AGENTS.md rule 7). Change nothing else in that test, and report the edit.
    - Unit tests: spec 1's manifest test still passes with the new entries; every file exists; each new entry is labelled invented test material; the two commission descriptions hold the document description and the date read; no `PENDING` cell remains; `NEW_SAMPLE_IDS` and `WidenedSampleId` no longer exist; the two commission entries bind the same cells (the rules built from `AI_BUILT_CELLS` and `CORRECT_CELLS` are equal values, as Requirement 18, criterion 1 says, since the correct sheet has the same sheet name and cell addresses as the AI-built sheet) and use the same two probe ranges.
    - _Requirements: 18.1, 18.2, 18.21_

- [x] 23. The Rules_Panel (`src/app`)
  - [x] 23.1 Implement the rules hook (`src/app/useRules.ts`)
    - Bind the `rulesState` reducer to React. Feed it `workbookChanged` from the loaded workbook's `model` identity and `sampleId`, read `phase` and `findings` from the workbook state, build a `CellIndex` from the model, create the `CheckDeps` (the `enginePort` of task 16.1, the clock of task 13.4, `isCurrent` from the store, `untilNotLoading` from `phase`, `isLoading` from `phase`, `isCheckCurrent` from the store (false once the workbook is replaced or the Check ended)), start `runCheck` only from the `checkStarted` call that the button makes, and expose add, change, remove and start functions. No Check starts on load, on add or on change.
    - Component tests with fake workers: loading a sample adds its Bundled_Rules and starts no Check; a user file adds none; a rejected open keeps rules; pressing start runs one Check; add, change and remove never start one.
    - _Requirements: 3.4, 3.5, 3.7, 5.2, 6.8, 15.1_

  - [x] 23.2 Implement the rule editor (`src/app/RuleEditor.tsx`)
    - A form to add and change a rule: a kind choice (Unchanged with its two patterns, Direction, Bounds, Totals) and the parameter fields of that kind, with cell and range text fields, a Probe_Range (min, max, resolution) field for each cell that needs one with no default value, and a remove button. It offers no add while no workbook is loaded. It sends the entered text to the hook unchanged; validation is the job of `validateBinding`, so a bad entry shows as Not_Run after a Check and never as a status while editing.
    - Component tests: every kind and pattern shows its fields; no Probe_Range field has a default value; add is disabled with no workbook; a changed rule calls change once; remove calls remove once; a Bundled_Rule can be changed and removed.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 3.1, 3.2, 3.8_

  - [x] 23.3 Implement the result view component (`src/app/RuleResultView.tsx`)
    - Render the plain structure that `buildRuleView` returns: sentence, status (the label "Can't test" for Can't_Test, "Not checked yet" with no status for a rule with no result), the Holds text, the Broken lines, the Can't test cells, the Not_Run reasons and the Lookup_Warning notes. Render the text as given, with no extra wording that claims a pass.
    - Component tests: each status renders its exact text; no element says "passed" or "verified"; the Not_Narrowed_Note sits beside the Breaking_Input; a Lookup_Warning note renders beside the status.
    - _Requirements: 12.7, 12.8, 12.9, 12.10, 13.1, 13.10, 13.12, 14.1, 16.3_

  - [x] 23.4 Implement the Rules_Panel and mount it (`src/app/RulesPanel.tsx`, `src/app/App.tsx`)
    - Create `RulesPanel.tsx`: the list in order added with Bundled_Rules first, one `RuleResultView` per rule, the editor, the "Check rules" button (shown only while a workbook is loaded, at least one rule exists and no Check is running), the text that there are no rules to check when there are none, and while a Check runs the text "{finished} of {total} rules" with the name of the running rule and no second start and no cancel. Keep it separate from the `FindingsPanel`: it shows no Rule_Result in the Findings panel, and it does not change a Finding. When every rule of a Check Holds, show no flag. In `src/app/App.tsx`, mount `<RulesPanel/>` with `useRules` (CR-3, second part).
    - Component tests: no rules shows the message and no button; the button appears with a rule and disappears while a Check runs; progress text; a second press is not possible; no cancel control exists; results appear only in this panel; a clean Check shows no Broken, Can't test or Not_Run result; rules are listed in the right order.
    - _Requirements: 3.10, 3.11, 6.1, 6.2, 6.5, 6.7, 6.8, 6.10, 14.3, 14.4, 16.1_

- [x] 24. Privacy and network checks
  - [x] 24.1 Write the scan tests for the rules code
    - Create `src/security/rulesScan.test.ts`: fail when `Math.random` or `Date.now` appears under `src/rules` outside `wiring/clock.ts`; when `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`, `caches`, `showSaveFilePicker` or `createObjectURL` appears in `src/rules` or the Rules_Panel files; when a network API, `console.` or a dynamic `import(` of a non-relative specifier appears in `src/rules` or the Rules_Panel files; or when `src/rules` outside `wiring/` imports anything except `src/model/**`, `src/engine/lookup/order.ts`, the `SampleId` type from `src/samples/manifest.ts`, and itself. Test files and `src/testing/` are excluded. Include a self-test that catches a planted violation of each kind.
    - _Requirements: 3.3, 17.5_

  - [x] 24.2 Confirm that spec 1's scans and allow-lists cover the new files
    - Read spec 1's `sourceScan.test.ts` and `importGraph.test.ts` and its marker-string test. Confirm that they cover `src/rules/**` and `src/app/**` with no allow-list change. If an allow-list change is needed, stop and report; the design says none is needed.
    - Report which of spec 1's tests were read and which of the new files they cover. State that reading is not a run.
    - Record the scope of each browser observation in the report. Spec 1 task 25.3 (`e2e/no-network.spec.ts`) observes workbook loads and raw scenarios, so it does not exercise the Rules_Panel. Task 28.1 exercises the rule markers. Spec 1's marker test in `src/security/dataStaysInBrowser.property.test.ts` (around line 410) calls `WorkbookService.runScenario` directly, so it is not credited with exercising the Rules_Panel.
    - _Requirements: 17.1, 17.2, 17.3, 17.5_

  - [x] 24.3 Write property test for data staying in the browser
    - **Property 31: No Workbook_Data leaves the page**
    - **Validates: Requirements 3.3, 5.3, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generator: marker-bearing workbooks (unique marker strings in sheet names, cell values, format codes and rule parameters), plus injected exceptions. Oracle: spies on `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, the console and the storage APIs, plus the source scan. Checks that loading Bundled_Rules, validating, checking and showing the rules produce no request (beyond the sample load of spec 1), console write or log entry that holds a marker, that rule data is not written to any storage API, and that `src/rules` and the Rules_Panel contain none of the forbidden APIs. Shrinks to the smallest marker input. The in-browser request observation is a Browser_Rule_Test (task 28.1).

  - [x] 24.4 Review the code against the privacy criteria
    - Review `src/rules/**` and the Rules_Panel files against Requirement 17, criteria 1 to 6, by reading: no value of a rule parameter, address, format code, expected value, actual value or Breaking_Input reaches a request, header, body, console or log; no model call exists; the only `safeLog` calls are two `logFault` call sites, the fault helper in `src/rules/check/runCheck.ts` (task 18.2) and the `.catch` on `runCheck` in `src/app/useRules.ts` (which runs only if `runCheck` itself rejects), and each writes only the fixed category `'rules'` and the fixed code `'rules_exception'`. Write the result of the review as the task's report, naming the files read. A violation is a defect, and the task is not finished until it is fixed or reported.
    - Limit: Requirement 17, criterion 7 also rests on request-observing evidence from a real browser. Spec 1 task 25.3 (`e2e/no-network.spec.ts`) observes workbook loads and raw scenarios only, and task 28.1 exercises the rule markers. This task records the code review only. Record in the report the outcome of each browser run that exists when this task runs (task 25.3 and task 28.1: not built, built but not run, ran and passed, or ran and failed), with its scope. Do not report criterion 17.7 as fully met. A failed task 25.3, or a missing or failed rules-specific run (task 28.1), stays visible in this assessment as open evidence. It is picked up at checkpoint 26 and again at the final checkpoint 30.
    - _Requirements: 17.7_

- [x] 25. The Gate
  - [x] 25.1 Confirm that the Gate runs the rule tests and change nothing in it
    - Read `check_app` in `local-ci/gate.sh` and the Vitest config. Confirm that `npm test` is part of `check_app` and that the Vitest include pattern picks up the test files under `src/rules/`, `src/app/` and `src/security/`. Do not edit `local-ci/gate.sh` or `local-ci/README.md`. Do not plant a failing test: spec 1's gate test with a failing stub (its task 1.4) is what covers exit code 1, so state that limit.
    - Report: what was read, and that nothing was run through the Gate here (the owner runs `bash local-ci/gate.sh quick` on a clean committed head).
    - _Requirements: 20.1, 20.2, 20.3_

  - [x] 25.2 Keep the Browser_Rule_Tests out of the Gate
    - Confirm by reading, and report what was read: `check_app` in `local-ci/gate.sh` runs `npm run test:e2e`; `package.json` defines `test:e2e` as `playwright test`; `playwright.config.ts` has `testDir: 'e2e'`. The four `rules-*.spec.ts` Browser_Rule_Tests of group 28 go in their own folder `e2e-rules/`, which is outside `testDir: 'e2e'`, so that run never sees them. `vitest.config.ts` includes only `src/**/*.test.{ts,tsx}` and `scripts/**/*.test.ts`, so `e2e-rules/` is also outside the Vitest include and `npm test` never loads it. The new script `test:e2e-rules` does not appear in `gate.sh`, so `check_app` never runs it, and `check_app` reads no browser result file. List the four Browser_Rule_Test items of group 28 in the report. Add no code to the Gate for them, do not edit `local-ci/`, `playwright.config.ts` or the `test:e2e` script, and add no file or report that records a result of them. The folder, config and script are created in task 28.1; re-read `gate.sh` and the Vitest config there to confirm nothing changed.
    - _Requirements: 20.4, 20.5_

- [x] 26. Checkpoint - Panel, privacy and Gate
  - Run `typecheck`, `lint`, `test` and `build` in the container. Property tests also run in the Kiro IDE. State which tests in groups 27 and 28 have not run and why. For each browser run (spec 1 task 25.3, which covers workbook loads and raw scenarios, and task 28.1, which covers the rule markers), state whether it ran, its outcome and its scope, and keep a failed 25.3 or a missing rules-specific run visible as open evidence for Requirement 17, criterion 7 (task 24.4).
  - Ensure all tests pass, ask the user if questions arise.

- [x] 27. Tests that need the four sample workbooks
  - [x] 27.1 Check the AI-built formulas against the committed fixture
    - Runs only once the sample files of task 22.2 exist. It cannot be run before the sheets are built, and must not be reported as passing until it ran.
    - Create `src/rules/bundled/aiBuiltFormulas.test.ts`: read `public/samples/commission-ai-built.xlsx` through spec 1's importer, and assert that every formula cell's text equals that of `scripts/samples/ai-built-commission.xlsx`, and that the only differences from it are the input cells `Tracker!B19:B30` and the file title.
    - _Requirements: 18.21_

  - [x] 27.2 Run the planted sweep
    - Runs only once the sample files of task 22.2 exist. It cannot be run before the sheets are built, and must not be reported as passing until it ran.
    - Create `src/rules/bundled/plantedSweep.test.ts`: outside any Check, run every member of the planted Direction rule's deal grid (min 0, max 200,000, resolution 1) through the Formula_Engine with the in-process port, for both planted copies. Assert exactly one adjacent Breaking_Pair, 100,000 and 100,001, in the planted copy, and none in the clean copy, with the same rule and Probe_Range for both. This is a slow test. Report its run time. The sweep stays in `npm test`: Requirements 20.1 and 20.2 need it there. If it takes more than 60 seconds in the container, stop and ask the owner. Do not exclude it from the Vitest config, add a `test:sweep` script, or change the Probe_Range or the assertions.
    - _Requirements: 18.16, 18.17, 18.18_

  - [x] 27.3 Validate each bundled rule against its sample, and check the manifest labels
    - Runs only once the sample files of task 22.2 exist. It cannot be run before the sheets are built, and must not be reported as passing until it ran.
    - This is the part of Property 32 that waits for the sample sheets. The property test of task 20.3 covers the rest, and in the owner's order it runs after this group, so this task does not depend on it. Create `src/rules/bundled/bundledSamples.test.ts`: each of the four bundled rules passes `validateBinding` against its own sample; each of the four manifest entries is labelled invented test material; the two commission entries carry the Source_Plan description and the date it was read; the planted pair's table has three tiers.
    - _Requirements: 5.7, 18.1, 18.2_

  - [x] 27.4 Write the sample fact tests
    - Runs only once the sample files of task 22.2 exist. It cannot be run before the sheets are built, and must not be reported as passing until it ran.
    - **Property 34: Sample facts of Requirement 18 (example tests, conditional)**
    - **Validates: Requirements 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.14, 18.15, 18.19, 18.20**
    - Property-based test: Kiro runs property-based tests only in the IDE. These are example tests with no generator. Oracle: the owner's figures as numeric values, except the two AI-built pay figures 6,701.93 and 10,052.89, which are met when the value rounded to the cent equals the figure (Requirement 18, criterion 19). Create `src/rules/bundled/sampleFacts.test.ts` with the in-process port: every clean copy gives Holds for every bundled rule and no Broken, Can't test or Not_Run result; each mistaken sample's targeted rule is Broken; each bundled rule's status equals its Expected_Status; the AI-built Breaking_Input is Base 10,000,000, Refund -5,000,000 and Rebooking 5,000,000 on the pay cell with expected 6,701.93 and actual 10,052.89 (each compared to the cent: the value rounded to the cent equals the figure, and the test does not require the shown text to be "6,701.93" or "10,052.89"); the AI-built sheet pays 6,701.93 to the cent for months 10,000,000, 0 and 0 and 10,052.89 to the cent for 10,000,000, -5,000,000 and 5,000,000; the planted R07 facts (deal 97,500 with pay 8,750.00; 102,500 with sales up by 5,000, planted pay 300.00, clean pay 9,300.00; both pay 9,000.00 at 100,000; at 100,001 clean 9,000.12 and planted 0.12); the planted Breaking_Input 100,001 from 100,000 with expected "not below 9,000.00" and actual 0.12; the watched cells of the planted sheet equal its clean copy's with no assignment, and no Finding names the mistaken cell; the planted sheet is a Hidden_Mistake. No test states a claim about the AI-built sheet being a Hidden_Mistake.
    - Report: the figure 6,701.90 (the plan's pay at its printed rate) is not asserted on any cell, because it is the plan's pay at its printed rate, not a value in a cell of the AI-built sheet, and criterion 15 claims no load pay for the correct sheet. Report also that the load state with pay 8,750.00 is unconfirmed until this test runs.
    - _Requirements: 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.14, 18.15, 18.19, 18.20_

- [x] 28. Browser tests (Playwright with Chromium, written but not run)
  - This group waits for spec 1 group 25 (the browser harness). Do not start it before that group is built.
  - Folder, config and script (owner decision 2026-11-25, "Own folder and script"): the four tests live in `e2e-rules/`, not in `e2e/`, because the gate's `npm run test:e2e` is `playwright test` with `testDir: 'e2e'`. Task 28.1 also creates `playwright.rules.config.ts`, which imports spec 1's `playwright.config.ts` (to which spec 1 task 25.1 gives a production build and a test server) and overrides only `testDir` (`{ ...base, testDir: 'e2e-rules' }`), so the standalone `test:e2e-rules` command has its server. It adds the script `"test:e2e-rules": "playwright test --config playwright.rules.config.ts"` to `package.json`, and adds `e2e-rules` and `playwright.rules.config.ts` to the `include` list of `tsconfig.json` so they are type-checked like `e2e`. They run with `docker compose run --rm dev npm run test:e2e-rules`. `local-ci/`, `playwright.config.ts` and the `test:e2e` script stay unchanged. The tests may import spec 1's harness page and fixtures from `e2e/` but add no spec file there.
  - [x] 28.1 Write the rules request-observing test
    - Create `e2e-rules/rules-no-network.spec.ts` using spec 1's harness and marker workbook fixture (`e2e/harness.html`, `e2e/fixtures.ts`), and, in this same task, the config, script and `tsconfig.json` include named above: add rules whose parameters hold marker strings, run a Check, and assert that every request from the page and from both workers is same-origin and on the allowed list, and that no URL, header or body holds a marker. Do not report this as passing until it has run with spec 1's harness. It is not part of the Gate.
    - _Requirements: 17.2, 17.6, 20.4_

  - [x] 28.2 Write the responsiveness test
    - Create `e2e-rules/rules-responsiveness.spec.ts`: during a long Check (a rule with a large space and the real workers), dispatch input events and assert that each is handled within 100 ms of dispatch, recording the measured values. State no threshold that the run did not measure. Do not report this as passing until it has run. It is not part of the Gate.
    - _Requirements: 6.6, 20.4_

  - [x] 28.3 Write the throughput measurement
    - Runs only once the sample files of task 22.2 exist. Create `e2e-rules/rules-throughput.spec.ts`: run the Check on a sample with a rule that uses the full Probe_Budget and print scenarios per second and the total time. This is a measurement, not a pass or fail test; it exists to decide whether the batch call CR-D2 is ever needed. Do not report a number that the run did not print. It is not part of the Gate.
    - _Requirements: 6.6, 20.4_

  - [x] 28.4 Write the click-through test
    - Runs only once the sample files of task 22.2 exist. Create `e2e-rules/rules-click-through.spec.ts`: open each of the four samples with the real workers, press "Check rules", and assert the statuses of Requirement 18 criteria 4, 5, 9, 11 and 13 as shown in the Rules_Panel. Do not report this as passing until it has run. It is not part of the Gate.
    - _Requirements: 18.4, 18.5, 18.9, 18.11, 18.13, 20.4_

- [x] 29. Documentation
  - [x] 29.1 Update the steering structure file and the README sample note
    - This task waits for spec 1 task 27.2. Do not start it before that task is built.
    - Update `.kiro/steering/structure.md` with the `src/rules/` layout of the design and the four sample workbooks. Read `README.md` and add a line for the two commission samples (built on the public plan, invented test material, not a real user's sheet, with the document description and the date it was read) only if its source disclaimers do not already cover them. Add nothing about the result of a Browser_Rule_Test. No em or en dashes. Do not add `.kiro` to `.gitignore`.

- [x] 30. Final checkpoint - Whole feature
  - Run `typecheck`, `lint`, `test` and `build` in the container, and `test:e2e` and `test:e2e-rules` if spec 1 group 25 is built. Property tests also run in the Kiro IDE. Report what ran, what did not (name each test of groups 27 and 28 that has not run), and for each browser run (spec 1 task 25.3 for workbook loads and raw scenarios, task 28.1 for the rule markers) whether it ran, its outcome and its scope. A failed 25.3 or a missing rules-specific run stays visible as open evidence for Requirement 17, criterion 7. Also report the limits in the design's Verification posture. The Gate itself (`bash local-ci/gate.sh quick`) is run by the owner on the clean committed head.
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- All tasks are required, and none is marked with an asterisk.
- Each requirement criterion is referenced by at least one task through a `_Requirements:` line or a `**Validates:**` line, and each of the 34 properties in the design has its own test task. Property to task: 1 is 7.3, 2 is 5.5, 3 is 6.2, 4 is 6.4, 5 is 20.7, 6 is 5.2, 7 is 8.5, 8 is 17.1, 9 is 10.4, 10 is 10.2, 11 is 17.2, 12 is 17.3, 13 is 11.4, 14 is 17.4, 15 is 13.6, 16 is 17.5, 17 is 14.4, 18 is 17.6, 19 is 14.2, 20 is 17.7, 21 is 13.7, 22 is 17.8, 23 is 17.9, 24 is 17.10, 25 is 18.3, 26 is 18.4, 27 is 18.5, 28 is 20.5, 29 is 20.2, 30 is 20.6, 31 is 24.3, 32 is 20.3 (with its sample part in 27.3), 33 is 19.2 and 34 is 27.4.
- Property-based tests run in the Kiro IDE only for Kiro's own runs. The same tests run in the container for the Gate.
- Groups 27 and 28 hold the tests that need the sample sheets or a real browser. Browser tests need spec 1's group 25 harness (Chromium is already in the image), are not part of the Gate, and are not claimed as passing until they run.
- The deferred changes CR-D1 and CR-D2 have no tasks. A measurement from task 28.3 would be the reason to ask the owner for CR-D2.
- Placement choices that the design leaves open are listed in each task's Report line: where `toRequest`, `findBreakingPair`, `Observed`, `BindingIssue` and `CheckEvent` live, and how the four new sample ids enter the `SampleId` type.

## Task Dependency Graph

The waves follow the owner's build order in `docs/decisions.md` (2026-11-25, "Spec 2 starts after spec 1 group 24", with the "Split" call): task 8.1 just before 8.2, task 19.3 right after 19.1, task 16.2 and group 27 after group 23, the held property tests together after group 27 in tasks.md order, and property 24.3 with group 24 after task 24.1, whose scan it uses.

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "3.2"] },
    { "id": 3, "tasks": ["2.2"] },
    { "id": 4, "tasks": ["3.1"] },
    { "id": 5, "tasks": ["4"] },
    { "id": 6, "tasks": ["5.1", "5.4", "6.1"] },
    { "id": 7, "tasks": ["5.3", "6.3"] },
    { "id": 8, "tasks": ["7.1", "7.2"] },
    { "id": 9, "tasks": ["8.1"] },
    { "id": 10, "tasks": ["8.2"] },
    { "id": 11, "tasks": ["8.3"] },
    { "id": 12, "tasks": ["8.4"] },
    { "id": 13, "tasks": ["9"] },
    { "id": 14, "tasks": ["10.1", "10.3"] },
    { "id": 15, "tasks": ["11.1"] },
    { "id": 16, "tasks": ["11.2"] },
    { "id": 17, "tasks": ["11.3"] },
    { "id": 18, "tasks": ["12"] },
    { "id": 19, "tasks": ["13.1", "13.3", "13.4"] },
    { "id": 20, "tasks": ["13.2", "13.5", "14.1"] },
    { "id": 21, "tasks": ["14.3", "14.5"] },
    { "id": 22, "tasks": ["14.6"] },
    { "id": 23, "tasks": ["15"] },
    { "id": 24, "tasks": ["16.1"] },
    { "id": 25, "tasks": ["16.3"] },
    { "id": 26, "tasks": ["16.4"] },
    { "id": 27, "tasks": ["16.5"] },
    { "id": 28, "tasks": ["16.6"] },
    { "id": 29, "tasks": ["16.7"] },
    { "id": 30, "tasks": ["18.1"] },
    { "id": 31, "tasks": ["18.2"] },
    { "id": 32, "tasks": ["19.1"] },
    { "id": 33, "tasks": ["19.3"] },
    { "id": 34, "tasks": ["20.1"] },
    { "id": 35, "tasks": ["20.4"] },
    { "id": 36, "tasks": ["21"] },
    { "id": 37, "tasks": ["22.1"] },
    { "id": 38, "tasks": ["22.2"] },
    { "id": 39, "tasks": ["23.1"] },
    { "id": 40, "tasks": ["23.2", "23.3"] },
    { "id": 41, "tasks": ["23.4"] },
    { "id": 42, "tasks": ["16.2"] },
    { "id": 43, "tasks": ["27.3"] },
    { "id": 44, "tasks": ["27.4"] },
    { "id": 45, "tasks": ["27.1"] },
    { "id": 46, "tasks": ["27.2"] },
    { "id": 47, "tasks": ["5.2", "5.5", "6.2", "6.4", "7.3", "8.5", "10.2", "10.4", "11.4", "13.6", "13.7", "14.2", "14.4", "17.1", "17.2", "17.3", "17.4", "17.5", "17.6", "17.7", "17.8", "17.9", "17.10", "18.3", "18.4", "18.5", "19.2", "20.2", "20.3", "20.5", "20.6", "20.7"] },
    { "id": 48, "tasks": ["24.1", "24.2"] },
    { "id": 49, "tasks": ["24.3"] },
    { "id": 50, "tasks": ["24.4"] },
    { "id": 51, "tasks": ["25.1", "25.2"] },
    { "id": 52, "tasks": ["26"] },
    { "id": 53, "tasks": ["28.1", "28.2", "28.3", "28.4"] },
    { "id": 54, "tasks": ["29.1"] },
    { "id": 55, "tasks": ["30"] }
  ]
}
```
