# Design Document

## Overview

This feature checks a loaded workbook against rules. A rule is one of four built-in kinds (Unchanged, Direction, Bounds, Totals) with parameters. The user binds a rule to cells, or a Sample_Workbook brings its bundled rules. A Check runs every rule: it validates the binding, sends generated scenarios to spec 1's `Scenario_Run`, compares the outputs, narrows any break toward its smallest form, and shows one status per rule in a new Rules_Panel. Everything runs in the browser with no model call and no network request (Requirement 17).

What it reuses from spec 1, unchanged: `FormulaEngine.run` (reached through `EngineClient.runScenario`), the worker protocol, `lockdown`, `safeLog`, `parseCellAddress`, the `ScenarioRejection` types and `describeRejection`, `CellResult`, the sample manifest, the `workbookState` events, `isPlainData`, `compareValues`, and the gate wiring of spec 1 Requirement 15. The Findings_Panel and spec 1's Findings are read, never written.

What is new: everything under `src/rules/`, a Rules_Panel under `src/app/`, four sample workbooks, and a short list of additive changes to spec 1 code that tasks of this spec make (see "Open Points settled", "Changes this spec makes to spec 1 code"). Spec 1's merged spec files are not edited by this design.

### Claim labels

Each claim carries one of these labels where it matters.

- **[R]** from the requirements of this spec.
- **[S1]** from spec 1's design or requirements. Spec 1 groups 1 to 24 are built on main, so where this document names spec 1 code it was read there. Spec 1 group 25 (the browser harness) is the one outstanding prerequisite.
- **[D]** a design choice of this document, not run.

### Verification posture

Nothing was run for this design. No command, test, script or browser was used, and no number below is a measurement.

- Rests on spec 1's design [S1]: the `EngineClient` queue (one request at a time, 10 000 ms timer per request, failure and restart), the worker protocol, the `FormulaEngine.run` steps and validation order, `CellResult`, `ScenarioRejection`, the `workbookState` events and `phase` field, `Finding` types, the sample manifest and `SampleList`, `safeLog`, the source scan, import graph test and network tests, and the `check_app` gate wiring.
- New in this design [D]: the page-side check controller, the probe planner and its seeded generator, the Resolution_Grid and its index arithmetic, the bisection and shrinking algorithms, number display, the Rules_Panel state machine, the bundled-rule table and the Probe_Range values.
- Limits: throughput of 2,000 scenarios per rule is not known. The 100 ms responsiveness bound (Requirement 6, criterion 6) can only be checked in a real browser. Chromium is in the dev image and spec 1's `e2e/smoke.spec.ts` exists, but spec 1's harness (group 25) is not built, so no rules browser test can run yet. The sample workbooks do not exist, so every figure of Requirement 18 is untested here. Where this design names an arithmetic consequence of a chosen range (for example a count of scenarios), it is arithmetic on the chosen values, not a result.

## Architecture

```mermaid
flowchart LR
  subgraph Page["Page (main thread)"]
    WS["WorkbookService and workbookState (spec 1)"]
    EC["EngineClient (spec 1)"]
    FP["Findings_Panel (spec 1, untouched)"]
    subgraph Rules["src/rules (NEW)"]
      RS["rulesState reducer"]
      CC["Check controller"]
      BV["Binding validation and CellIndex"]
      PP["Probe planner, grid, seeded generator"]
      NR["Judging, narrowing, smallness"]
      VM["View builders and number display"]
    end
    RP["Rules_Panel (NEW, src/app)"]
  end
  subgraph EW["Engine_Worker (spec 1, unchanged)"]
    FE["FormulaEngine.run"]
  end
  WS -- "LoadedWorkbook: model, findings, sampleId" --> RS
  RP -- "add, change, remove, Check rules" --> RS
  RS --> CC
  CC --> BV
  CC --> PP
  CC --> NR
  CC -- "ScenarioPort.run, one at a time" --> EC
  EC -- "run request" --> FE
  FE -- "ScenarioOutcome or rejection" --> EC
  RS --> VM
  WS -- "Findings, read only" --> VM
  VM --> RP
  WS --> FP
```

### One Check

```mermaid
sequenceDiagram
  participant U as User
  participant P as Rules_Panel
  participant S as rulesState
  participant C as Check controller
  participant E as EngineClient (spec 1)
  participant W as Engine_Worker
  U->>P: press Check rules
  P->>S: checkStarted (new check id, clear results)
  S->>C: runCheck(rules snapshot)
  loop each rule, in panel order
    C->>C: validate binding (no run if rejected)
    C->>E: baseline run (empty assignments, watched cells)
    E->>W: run
    W-->>E: outcome
    alt cannot-test, rejection, or engine failure
      C->>S: ruleChecked (Can't test or Not run) or end the Check
    else
      loop probes, then narrowing runs
        C->>C: still current? workbook not loading?
        C->>E: one scenario run
        E-->>C: outcome
        C->>C: judge, count, yield to the page if 50 ms passed
      end
      C->>S: ruleChecked (Holds or Broken)
    end
  end
  C->>S: checkEnded
```

How the new code stays inside spec 1's rules [D]:

- No network call: `src/rules` and the Rules_Panel contain no `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts` or dynamic `import(` of a non-relative specifier. The only network module stays `src/net/fetchSample.ts`. Bundled rules are TypeScript data inside the bundle, so loading them makes no request (Requirement 5, criterion 3).
- No console write: no `console.` outside `src/log/safeLog.ts`. Errors go through `safeLog.logFault` with a category and a code only (see CR-5).
- Lint rules, the Content_Security_Policy, the workers and `lockdown` are not changed. The spec 1 source scan covers `src/**`, so it covers the new files without an allow-list change.
- No storage: the rules are kept in memory only (Requirement 3, criterion 3). A new scan test forbids storage and download APIs in the new files.

## Where the rules check plugs in

| Spec 1 module [S1] | What the rules check does with it | Spec 1 change |
| --- | --- | --- |
| `workbookState` `LoadedWorkbook` (summary, findings) | Reads `findings` for the Lookup_Warning note and for cannot-test reason text. Reads the identity of the loaded workbook to know when it was replaced. | Additive: `model: WorkbookModel` (CR-1) and `sampleId?: SampleId` (CR-2) |
| `workbookState` `phase` | Reads it. The Check sends no run while `phase` is `loading` and resumes when it is not. | As is |
| `WorkbookService`, `useWorkbookService` | Reads state only. Needs a handle on the one `EngineClient`. | Verify that `runScenario` is exposed and the one client is shared (CR-3) |
| `EngineClient.runScenario`, `ScenarioRejectedError`, `EngineFailureError` | One call per scenario, one at a time. An adapter turns the two errors into a plain result. | As is |
| `FormulaEngine.run` and its validation | Used through the client. The rules check never calls the facade directly. | As is |
| Worker protocol, `engine.worker.ts`, `import.worker.ts`, `lockdown` | None. | As is |
| `parseCellAddress`, `src/model/address.ts` limits | Address and range parsing, canonical form. | As is |
| `ScenarioRejection`, `describeRejection` | Shown in plain words when a run is rejected (Not_Run). | As is |
| `CellResult`, `ScenarioRequest`, `ScenarioOutcome` | Inputs and outputs of every run. | As is |
| `compareValues` (`src/engine/lookup/order.ts`) | Orders Sort_Block rows (Requirement 7, criterion 8). | As is |
| `isPlainData` | Used in tests to check rule specs and results are plain data. | As is |
| `safeLog.logFault` | Writes an error category and code. | Additive: one category and one code (CR-5) |
| `SAMPLE_WORKBOOKS` manifest, `SampleList`, `public/samples/`, `scripts/make-samples.ts` | Reads sample ids. Four samples are added. `SampleList` already shows the description. | Additive: entries and files (CR-4) |
| `src/app/App.tsx` | Mounts the Rules_Panel. | Additive: one mount (CR-3) |
| `Findings_Panel`, `buildFindingsView` | None. | As is |
| `local-ci/gate.sh` `check_app` | The rule tests run inside `npm test`. | As is |

## Design decisions

### Decision R1: where the check runs

| Option | Spec 1 compatibility | 10 s timer | Responsiveness | Stale results and failure | Throughput |
| --- | --- | --- | --- | --- | --- |
| A. On the page, one `EngineClient.runScenario` per scenario | No protocol change | One timer per request, as spec 1 already has | Each `await` returns control. Page work between runs is small. | The page owns the Check, so it can stop at any `await` | One message round trip per scenario, not measured |
| B. Inside the Engine_Worker as a new request type | Changes the protocol, the host and tests | One timer would cover a whole Check, or the rule check needs its own timer logic | Worker is off the main thread | A mid-check failure and a stale Check need new protocol rules | No round trips, not measured |
| C. A second worker | New worker, new lockdown and CSP coverage | Own timers | Off the main thread | New failure paths | Needs its own engine copy |

**Chosen: A** [D]. It needs no protocol, worker, lockdown or CSP change. The 10 000 ms timer of spec 1 applies to each run, which is the right scale for one scenario. Stale results are dropped on the page (Requirement 15), and an Engine_Worker failure arrives as the same `EngineFailureError` that spec 1 already raises.

- **Never two runs in flight.** `EngineClient` is a one-at-a-time queue [S1]. The controller also awaits each run before building the next, and the store refuses a second Check while one runs (Requirement 6, criterion 7). A guard throws an internal error if a second `send` starts before the first settles.
- **Yielding.** Each `await` of a worker answer is a message event, so the page already gets control between runs. After each run the controller checks a clock, and if 50 ms have passed since the last yield it awaits a `setTimeout(0)` before going on. `runCheck` applies the same 50 ms test between rules, because a rule that sends nothing (a failed binding) never reaches the yield in `send`. The 50 ms is a design choice meant to leave room under the 100 ms bound. Whether the bound holds is a Browser_Rule_Test, not a claim here.
- **Progress.** The panel shows "{finished} of {total} rules" from the store (`check.finished`, `check.ruleIds.length`), and the name of the rule now running.
- **Pause while a file opens.** The `EngineClient` queue is first in, first out. If the user opens a file, the service queues a `load`, and a run queued after it would execute against the new workbook. The controller therefore sends nothing while `phase` is `loading`, and waits. After each wait `send` reads `isLoading` again and posts only when it is false, because a second open can start before the Check goes on. A rejected or partial open returns `phase` to `ready` with the same workbook, and the Check goes on (Requirement 15, criterion 6). A successful open replaces the workbook and ends the Check (Requirement 15, criterion 1). A run already in flight when the open starts finishes on the old workbook, and its result is kept or dropped by the same rule.
- **Unmeasured.** Spec 1 Decision 12 measured only the engine side in Node (about 0.35 ms per set, read and restore cycle, indicative) [S1]. The message round trip and the page-side planning are not measured. No total time for a Check is claimed. A Check sends up to 1 baseline run plus 2,000 probe runs plus 2,000 narrowing runs per rule, so the upper bound is about 4,001 runs per rule (arithmetic).
- **What a measurement would change.** A Browser_Rule_Test would record runs per second on a sample. If it is too slow, the options are a batch call (deferred change CR-D2, below), or a lower Probe_Budget. The Probe_Budget of 2,000 is fixed by the requirements, so a lower value needs the owner to change them.

### Decision R2: reading cell kind and load-time constants on the page

[S1] The Import_Worker returns `{ model, notices }`. `WorkbookService` passes both to `EngineClient.load(model, notices)`, so the page already holds the `WorkbookModel` for a moment. `LoadedWorkbook` keeps only the summary and the Findings, so the model is dropped after the load.

| Option | Verdict |
| --- | --- |
| A. Keep the model the page already has: `LoadedWorkbook.model` | **Chosen** (CR-1) |
| B. Learn kinds through Scenario_Runs (a rejection says formula cell or empty cell, a read gives a value) | Rejected. It sends runs for a binding that Requirement 4, criterion 17 says must send none, and it runs before validation, against Requirement 4, criterion 19. |
| C. Ask the Engine_Worker for `cellKinds` through a new request | Rejected. It changes the protocol. |
| D. Keep the model in the Rules module by wrapping `WorkbookService` | Rejected. The service is spec 1 code, and a wrapper could miss an open. |

The page builds a read-only `CellIndex` from the model. The model is plain data and is not changed. Memory: the page holds one more copy of a file of at most 10 MiB; not measured.

`CellIndex` [D], keyed by `sheetKey` (`name.toLowerCase()`, the comparison spec 1 uses) and the canonical address:

```ts
export type CellEntry =
  | { kind: 'constant'; value: ConstantValue }   // ConstantValue from src/model/workbook.ts
  | { kind: 'formula' }
  | { kind: 'empty' };

export interface CellIndex {
  readonly sheetNames: readonly string[];                    // model order
  sheetNameOf(key: string): string | undefined;               // model name, or undefined when unknown
  entryAt(key: string, canonical: string): CellEntry | undefined; // undefined only for an unknown sheet
}
export function buildCellIndex(model: WorkbookModel): CellIndex;
```

Building: per sheet, a map from canonical address to a constant or `formula`, from `model.sheets[i].cells`. For each formula cell with an `arrayRange`, the two corners are parsed with `parseCellAddress` and stored as a rectangle. `entryAt` checks the map, then the rectangles (a cell inside an array range is a `formula`, as spec 1's `cellKinds` treats it, so nothing is expanded into cells), then answers `empty`. A cell beyond the used range is `empty`. A zero-length text constant is a `constant`. Limit: the index is built from the model's cells and array ranges only. A cell that a dynamic array formula spills into, with no cell of its own in the model and outside every `arrayRange` (spec 1's FILTER fixture in `src/engine/loadWorkbook.test.ts`, cell `S!B4`), is `empty` in the index, while spec 1's engine reports it as a formula. A binding that names such a cell as an Input_Cell or a Sort_Block cell is still rejected, with the reason empty cell instead of formula cell (Requirement 4, criteria 6 and 8, which state this exception), and exact agreement would need information the model does not hold.

### Decision R3: which sample is loaded

[S1] `WorkbookService.open(source)` receives `{ kind: 'sample', id }` or `{ kind: 'files', files }`. The state keeps the file name only, in the summary.

Matching by file name is rejected: a user file called like a sample would match, against Requirement 5, criterion 4, and the same bytes opened as a file must never match. Matching by content hash is rejected for the same reason. **Chosen:** the service sets `LoadedWorkbook.sampleId` from the `source` it was called with (CR-2). The id is absent for a file, whatever its bytes. The rules store adds Bundled_Rules only when `sampleId` is present on a newly loaded workbook.

### Decision R4: Can't test

[R] [D] Only `CellResult` values decide the status. The rules check never reads spec 1 Findings to decide a status.

1. The Baseline_Run lists the watched cells: the Watched_Cell, or the Total_Cell followed by every Row_Cell.
2. If any returned `CellResult` has `kind: 'cannotTest'`, the status is Can't test. No probe is sent (Requirement 12, criterion 4).
3. If a later run (probe or narrowing) returns `cannotTest` for a watched cell, the controller stops, discards any break found so far, and gives Can't test (Requirement 12, criterion 5).
4. The panel lists each cell that cannot be tested as a Cell_Label in the order Total_Cell or Watched_Cell, then Row_Cells in rule order. For each it lists the reasons exactly as `CellResult.reasons` gives them, which is already spec 1's order [S1].
5. Text for a reason is display only. The panel finds the spec 1 `cannotTest` Finding whose cell and reason are deeply equal to the result's and shows its `message`. If none matches, it shows "This cell cannot be tested." This reads Findings for words, not for status. It needs no spec 1 change.

### Decision R5: Lookup_Warning beside a result

`LoadedWorkbook.findings` is already in the state the page binds [S1]. `buildRuleView` takes the Findings as read-only input, picks each `lookupWarning` whose cell equals a watched cell of the rule, and shows "{Cell_Label}: {message}" as a note beside the status. The status is not touched (Requirement 16, criterion 3). No spec 1 change.

### Decision R6: number formats

[S1] The importer reads no number format (`cellNF` is false), and the model has no field for one. So `NumberFormatSource` returns `undefined` for every cell today and every number shows as a Plain_Number (Requirement 2, criterion 14, Open Point 6). The formatter for supported codes exists and is tested, so a later spec 1 change request that keeps format codes in the model (CR-D1, deferred, not requested now) only has to supply a different source. Supported codes are in "Number display".

### Decision R7: probe generation

- **Generator.** The seed is the 128-bit output of the public `cyrb128` string hash over a canonical string of the resolved rule. The generator is `sfc32`, seeded with those four words after 12 discarded outputs. Both are small public algorithms written in the repo, with no dependency [D]. `Math.random` and `Date.now` are not used in `src/rules`, except the injected clock in `wiring/clock.ts` (a scan test enforces this).
- **Seed input.** The canonical string is the rule kind, pattern, and the resolved parameters only: canonical addresses, `sheetKey`s, probe ranges, lower and upper values, in rule order, with object keys sorted and numbers written with `String(n)`. It holds no workbook value, no rule id and no time. So the same rule gives the same probes (Requirement 7, criterion 4).
- **Drawing an index.** `nextBelow(n: bigint): bigint` builds a random `bigint` of `bitLength(n) + 64` bits from `nextU32` words and takes it modulo `n`. The bias is below 2^-64 (arithmetic). All index arithmetic is `bigint`, so a grid of any size is handled.
- **Order of probes.** Required Probes first, in the order of Requirement 7, criteria 6 to 9, then drawn Probes. For Direction, Bounds, Totals and the Resort_Pattern, a slot scenario equal to the load scenario is skipped, because the Baseline_Run already ran the load scenario. For the Offsetting_Pair_Pattern no pair is skipped for being equal to the load values. A pair is compared with its Reference run, not with the Baseline_Run. The pair at the load values (X the Base_Cell load value and R the Load_Derived_Amount) is sent with all three Input_Assignments and counts as a Probe.
- **No repeat.** `RunCache` keys each request by its sorted assignments and outputs. A scenario already run is skipped before it is sent, and a narrowing step that needs an earlier scenario reads the cache and sends nothing (Requirement 7, criterion 3, Requirement 8, criterion 5).
- **Small spaces.** Each kind exposes a scenario space with a size. If the number of distinct scenarios left is at most `ENUM_LIMIT = 4,000`, they are listed, shuffled with the seeded generator (Fisher-Yates), and taken until the budget ends, so every distinct scenario is tried once when there are fewer than the budget (Requirement 7, criterion 2). Above that, scenarios are drawn and repeats are skipped, with at most `20 x Probe_Budget` draws. If that cap is hit the rule is checked with fewer scenarios and `Scenarios_Tried` states the real number.
- **Counting.** `Scenarios_Tried` = 1 (baseline) + probe runs sent + Reference runs sent. Narrowing runs are counted separately against the Narrowing_Cap. A Reference run reused for several amounts R at one X counts once, because it is sent once. Before sending a Reference run the controller needs two runs of budget left (the Reference and one changed run); otherwise it stops.
- **Resolution_Grid.** See "Data Models, Resolution_Grid". It is never listed. It is a series plus at most four extra members, with `size`, `at(i)` and `indexOf(v)`.
- **Resort_Pattern.** Rows are grouped into classes by their cell contents (type and value). The number of distinct arrangements is the multinomial `m! / (c1! c2! ...)` in `bigint`. Required arrangements are reversed, ascending by first column, descending by first column (a stable sort using `compareValues`, ties keep load order), each skipped if equal to the load arrangement or to one already used. Later arrangements are seeded shuffles of the row indices, deduplicated by the class sequence. If the multinomial is at most `ENUM_LIMIT`, all distinct arrangements are listed in order of class ids, shuffled, and tried.
- **Offsetting_Pair_Pattern.** The pairs follow Requirement 7, criterion 9. A pair with R equal to 0 is never made.
- **Stop at the first break** for Unchanged, Bounds and Totals, then narrow. **Direction probes continue to the end** unless a probe gives an error value or a non-number (then it stops and narrows by Requirement 11, as Requirement 10, criterion 6 says), because Requirement 9, criterion 5 compares adjacent probed values. This is a design choice [D]. Probes after the first break would only add `Scenarios_Tried`, and narrowing plus the "best tried" rule (Decision R9) already gives Requirement 11, criterion 9.

### Decision R8: comparison and status rules

[R] Tolerance is `Equality_Tolerance = 0.000001`, an absolute difference, "no more than" is equal: `Math.abs(a - b) <= 0.000001`. Floating point error in the difference itself is not compensated, so a difference that is a few units in the last place above the tolerance counts as unequal. That is a limit of the rule as written.

`Observed` is the comparison form of a `CellResult` of kind value or error:

```ts
export type Observed =
  | { kind: 'number'; value: number }
  | { kind: 'text'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'empty' }
  | { kind: 'error'; code: ErrorCode };
```

- `valuesEqual(a, b)`: numbers within the tolerance; text and boolean exactly (letter case counted); errors equal when codes are equal; different kinds unequal; empty equals empty only. Text of zero length is a text value, not `empty`.
- **Direction.** A pair (lower, higher) breaks when `out(lower) - out(higher) > tolerance`, both numbers. If a probed output is an error, text, boolean or empty, that scenario breaks the rule (Requirement 9, criteria 9 and 10) and the actual value is that value.
- **Bounds.** Breaks when `lower - out > tolerance` or `out - upper > tolerance`. The difference is compared as written, as for Direction, so the tolerance is never rounded away by adding it to a large bound. An output that is not a number (error, text, boolean, empty) breaks, as above.
- **Totals.** The sum is over the Row_Cells in rule order, an empty Row_Cell counting 0. If any Row_Cell is an error, text or boolean, the scenario breaks, and the expected value reads "not calculable because {Cell_Label} gives {value}" for the first such Row_Cell. A Total_Cell that is an error, text, boolean or empty breaks. Otherwise it breaks when `abs(total - sum) > tolerance`. The expected value is the sum, the actual value is the Total_Cell value.
- **Unchanged.** Breaks when `valuesEqual(changed, reference)` is false. If the Reference is an error with code C and the changed output is an error with code C, they are equal, so there is no break (Requirement 9, criterion 9, exception).
- Display never enters a comparison (Requirement 2, criterion 13).

### Decision R9: narrowing

Algorithms are in "Narrowing". Choices: bisection runs in the grid index space with `bigint`, never lists the grid, and keeps the lower half when both halves break (Requirement 10, criterion 9). The shrink for the other kinds tries to reset cells to their load values, then bisects each remaining numeric cell toward its load value. A "best tried" holder keeps the smallest breaking scenario seen under the Smallness_Order, so no tried breaking scenario is smaller than the reported one (Requirement 11, criterion 9). The Offsetting pair uses the same holder with `compareOffsetSmallness`.

### Decision R10: Rules_Panel state and Check orchestration

A pure reducer `rulesState` holds the rules, their results and the running Check, in the style of spec 1's `workbookState`. The hook `useRules` feeds it the loaded workbook and the Findings. Stale results use the same idea as the "Stale results" paragraph of spec 1 Decision 14, which numbers each open attempt and drops results of other attempts [S1], applied here as three keys: the workbook key, the Check id and the rule revision.

- **Workbook key.** The identity of `LoadedWorkbook.model`. A rejected or partial open keeps the same `LoadedWorkbook` object [S1, `workbookState` "current unchanged"], so rules and results are kept (Requirement 3, criterion 6). A new `loaded`, or `engineFailed`, gives a different key or none, so every rule and result is discarded (Requirement 3, criteria 4 and 7, Requirement 15, criterion 4).
- **Check id.** Each Check has a number. Events carrying another number are ignored.
- **Rule revision.** Each rule has a revision that rises on change or removal, and the result is cleared (Requirement 3, criterion 9). The controller reads the current revision after every `await`. If it changed, the controller drops its work for that rule, the rule shows as not checked yet, and the Check goes on (Requirement 15, criterion 2). A rule added during a Check is not part of it.
- **Replaced workbook mid-check.** The key changes, the reducer clears everything, and `isCheckCurrent` turns false, so the controller ends the Check, sends nothing more and a result in flight is dropped (Requirement 15, criteria 1 and 3).
- **Engine failure mid-check.** `EngineClient` rejects the pending run. The adapter returns `engineFailed`, the controller ends the Check without reporting anything, and spec 1 discards the workbook, which clears the rules. No partial result, and never a Holds (Requirement 15, criteria 4 and 5).
- **Scenario_Rejection mid-check.** That rule gets Not_Run with the reasons in plain words. The Check goes on to the next rule (Requirement 4, criterion 18, Requirement 6, criterion 9).
- **No cancel** (Requirement 6, criterion 10).

### Decision R11: bundled rules and samples

See "Sample rules and the bundled-rule table".

### Decision R12: keeping rule data in the browser

All rule specs, addresses, values, formats and Breaking_Inputs live in the page only. They are never put in a request, a log line or the console. `src/rules` has no network or console access (see Architecture). Unexpected exceptions are logged as a category and a code only (CR-5). Spec 1's marker-string test (its Property 29), source scan, import graph test and request-observing browser test cover the new files. New tests add the rule-specific cases (Testing Strategy).

### Decision R13: the Gate

The rule tests are ordinary Vitest and fast-check tests under `src/rules/` and `src/app/`. They run inside the `npm test` that spec 1's `check_app` runs [S1]. The Gate is not changed. Browser_Rule_Tests are kept out of it (Testing Strategy): they live in their own folder `e2e-rules/` with their own Playwright config and npm script `test:e2e-rules`, because the gate's `npm run test:e2e` is `playwright test` with `testDir: 'e2e'` and would otherwise run them. Chromium is in the dev image and spec 1 has `e2e/smoke.spec.ts`, but the harness of spec 1 group 25 is not built, so no rules browser test can run until it is.

### Decision R14: validation inside the Check

Validation is the first step of each rule's check (Requirement 4, criterion 19). It is a pure function of the rule, the `CellIndex` and nothing else. A rule that fails it is Not_Run and sends no run. The panel does not show a status while a rule is being edited. Validation messages appear only as the Not_Run result of a Check.

## Open Points settled

Open Points are numbered as in the requirements' Open Points section. Drafting assumptions are "DA".

| Item | Decision | Reason | Still unconfirmed |
| --- | --- | --- | --- |
| OP1 sample id | `LoadedWorkbook.sampleId` set by the service from its open source (CR-2) | Name or bytes would let a user file match | None |
| OP2 cell kinds and loads | `LoadedWorkbook.model` kept by the service (CR-1), `CellIndex` built on the page | No zero-change way satisfies Requirement 4, criteria 17 and 19 | None |
| OP3 no batch run | One run per request on the page. Throughput not claimed. Batch call deferred (CR-D2) | Keeps spec 1's protocol | Real runs per second unknown |
| OP4 samples not built | Cell addresses are named placeholders in data. The task that adds the sample files fills them | Addresses cannot be fixed before the sheets exist | Every figure of Requirement 18 |
| OP5 Lookup_Warning | Note beside the status, status unchanged, read from `LoadedWorkbook.findings` | Matches Requirement 16, criterion 3 | None |
| OP6 number format | `NumberFormatSource` returns `undefined` for all cells. Formatter built. Importer change deferred (CR-D1) | Spec 1 reads none | Format use on real sheets |
| OP7 planted Probe_Range | min 0, max 200,000, resolution 1 | See table in "Sample rules" | Whether the built sheet has exactly one breaking adjacent pair. The required probes 0 and 200,000, with the load 97,500, do not show the break if the planted sheet pays more at 200,000 than at 97,500. In that case the drawn probes have to find it. The seed is fixed, so the result is fixed, and the planted sweep test in the Testing Strategy and Property 34 confirm it once the sheets exist. If they fail, the owner picks another max. |
| OP8 format codes | A small explicit list, anything else is a Plain_Number | Keeps behavior exact and testable | Match with any spreadsheet program is not claimed |
| OP9 shared addresses | One shared address object and one shared rule value for both planted copies, and the sample generator builds both from one fixture | The pair is then identical by construction | A test must confirm once the sheets exist |
| DA1 Sort_Block types | Kept: number, text, boolean constants | Matches Requirement 4, criterion 8 | None |
| DA2 non-number outputs break | Kept | Matches Requirement 9, criterion 10 | None |
| DA3 not checked yet | Kept: a rule with no result shows "Not checked yet" and no status | Requirement 3, criteria 9 and 11 | None |
| DA4 lists and refund Probe_Range | Kept. A list entry is a cell or range with one Probe_Range, applied to each of its cells. A pair with R equal to 0 is never made | Requirement 1, criteria 4, 6, 7 | None |
| DA5 budgets | Kept. Probe_Budget 2,000 and Narrowing_Cap equal to it, in one `CheckConfig`, not user-settable | Requirement 7 | Throughput |
| DA6 grid and not narrowed | Kept. A stuck pair is reported with the "not narrowed to neighbouring values" note | Requirement 10, criterion 3 | None |
| DA7 Bounds, empty Row_Cell, "not calculable" | Kept (Decision R8) | Requirement 9, criteria 6 and 7 | None |
| DA8 offsetting order | Kept. Smaller R first, then distance of X, then tried first | Requirement 11, criterion 5 | None |
| DA9 lowest higher value | Kept | Requirement 10, criterion 1 | None |
| DA10 edit during Check | Kept: only that rule's result is dropped. Bundled rules editable | Requirement 15 | None |
| DA11 progress, no cancel | Kept | Requirement 6, criteria 5 and 10 | None |
| DA12 Lookup_Warning note | Kept | Requirement 16, criterion 3 | None |
| DA13 load value joins grid | Kept | Glossary | None |
| Other: stop at first break | Chosen for Unchanged, Bounds, Totals. Direction probes to the end | Decision R7 | None |
| Other: pause while a file opens | Chosen (Decision R1) | FIFO queue would run a rule on the wrong workbook | None. The owner approved this on 2026-11-23. |
| Other: internal exception | The rule gets Not_Run with "This rule could not be checked." and the Check goes on | The requirements give no status for it. Never Holds | None. The owner approved this on 2026-11-23. |

### Changes this spec makes to spec 1 code

Spec 1's merged spec files are not edited. Spec 1 groups 1 to 24 are built (main at 9286d67), so these additive changes are made to existing spec 1 code by tasks of this spec, which start after spec 1 group 24. Spec 2 group 28 waits for spec 1 group 25 (the browser harness), and spec 2 task 29.1 waits for spec 1 task 27.2. The owner approved the changes on 2026-11-23.

- **CR-1.** `LoadedWorkbook` (`workbookState.ts`) gets `model: WorkbookModel`, set by the `loaded(w)` event from the model the service already passed to `EngineClient.load`. This changes the `LoadedWorkbook` of `workbookState.ts` only. Spec 1's other `LoadedWorkbook`, in `engine/loadWorkbook.ts`, is not touched. `importRejected` and `partial(m)` leave `current` unchanged, so the same object and the same model stay.
- **CR-2.** `LoadedWorkbook` gets `sampleId?: SampleId`, set by `WorkbookService.open` from its `source` and left absent for a file. A sample and a file with the same bytes and name therefore no longer give equal `WorkbookState` values, which spec 1's built tests in `src/client/WorkbookService.samePath.property.test.ts` expect: the 20.11 example "sample and file are one path", Property 36, the shared helper `expectOnePath` (which the fixed-seed coverage test also uses) and the partial-load and damaged-bytes examples. Task 2.2 changes every sample-versus-file state comparison in that file the same way: `sampleId` is left out of the compared state, and each case that loads a workbook (`current` not null) also asserts that `sampleId` is set for the sample and absent for the file. The checks on load messages, records and call counts stay. The owner approved this on 2026-11-25 ("Compare without sampleId", IAC-620 item 1, and "Yes, same rule", round 1; AGENTS.md rule 7).
- **CR-3.** On main, `WorkbookService` already creates the one `EngineClient` (an injected one, or `new EngineClient()` by default) and already exposes `runScenario(request)`, which forwards to the client and rejects with `no_workbook` once disposed. Task 3.1 verifies this and adds only what is missing. The rules check tells workbooks apart by the workbook key of Decision R10 and does not read the client's generation. The rules check never creates a second client. The part that remains is `App.tsx` mounting `<RulesPanel/>` with a `useRules` hook.
- **CR-4.** `SAMPLE_WORKBOOKS` gets four entries (ids below), `public/samples/` gets four files, and `scripts/make-samples.ts` builds the planted pair. On main, `SampleList` already renders each entry's `description` under the label, so task 22.1 verifies that and changes the component only if the check fails.
- **CR-5.** This widens spec 1's `Fault` type in `src/worker/protocol.ts`, whose category is `'engine' | 'import' | 'protocol'`, with `'rules'`, and adds `'rules_exception'` to `FaultCode`. `FaultCode` is defined in `src/model/rejections.ts` and re-exported by `protocol.ts`, so the code is added in the defining file, and `FAULT_CODES` and `FAULT_CATEGORIES` in `protocol.ts` follow. `safeLog.logFault` then accepts the category `'rules'` and the code `'rules_exception'`.

Deferred, not requested now:

- **CR-D1.** Keep the number format code of each cell in the `WorkbookModel` (`cellNF: true`, an optional `numberFormat` on constant and formula cells) so a real `NumberFormatSource` can be built.
- **CR-D2.** A batch call `runScenarios(requests[])` on `EngineClient` and the protocol, only if a measured throughput shows the need. The 10 s timer would cover a whole batch, so a batch size would need a limit.

## Components and Interfaces

### Module layout

Tests sit next to the code. `src/rules` has no DOM or React imports. It imports only `src/model/**`, `src/engine/lookup/order.ts` (for `compareValues`), the `SampleId` type from `src/samples/manifest.ts`, and itself. Only `src/rules/wiring/` imports spec 1's client error classes.

```text
src/rules/
  types.ts                  RuleSpec, Rule, inputs, results (plain data)
  cellIndex.ts              buildCellIndex, CellIndex, sheetKey
  address/expand.ts         expandRange, expandList
  binding/reasons.ts        BindingReasonCode, BINDING_REASON_ORDER, describeBindingIssue
  binding/validate.ts       validateBinding -> ResolvedBinding or issues
  sentence/cellLabel.ts     cellLabel, parseCellLabel, joinLabels
  sentence/ruleSentence.ts  ruleSentence
  number/plain.ts           formatPlainNumber, roundDecimalString
  number/format.ts          parseNumberFormat, displayNumber
  number/source.ts          NumberFormatSource, noNumberFormats
  probe/prng.ts             seedFromRule, makeRng, nextBelow
  probe/grid.ts             buildGrid, buildRefundGrid
  probe/space.ts            scenario spaces per kind
  probe/required.ts         required Probes per kind
  probe/plan.ts             ProbeStream
  compare/observed.ts       toObserved, valuesEqual
  compare/judge.ts          judgeDirectionPair, judgeBounds, judgeTotals, judgeUnchanged
  narrow/direction.ts       narrowPair
  narrow/shrink.ts          shrinkScenario, shrinkOffsetting
  narrow/smallness.ts       compareSmallness, compareOffsetSmallness
  check/context.ts          CheckConfig, RunCache, counters, send
  check/status.ts           resolveStatus
  check/checkRule.ts        checkRule (one function per kind inside)
  check/runCheck.ts         runCheck
  state/rulesState.ts       reducer, events
  view/ruleView.ts          buildRuleView
  bundled/sampleAddresses.ts   named placeholder cells
  bundled/bundledRules.ts      BundledRuleEntry table
  wiring/enginePort.ts      adapter from EngineClient to ScenarioPort
  wiring/clock.ts           injected clock and yield
src/app/
  RulesPanel.tsx, RuleEditor.tsx, RuleResultView.tsx, useRules.ts
```

### Types and functions

```ts
// types.ts
export interface CellInput { sheet: string; address: string }
export interface RangeInput { sheet: string; range: string }          // "B2" or "B2:C9"
export interface ProbeRangeInput { min: number; max: number; resolution: number }
export interface InputSpec { cell: CellInput; probe?: ProbeRangeInput }
export interface InputListEntry { target: RangeInput; probe?: ProbeRangeInput }

export type RuleSpec =
  | { kind: 'unchanged'; pattern: 'resort'; watched: CellInput; sortBlock: RangeInput }
  | { kind: 'unchanged'; pattern: 'offsettingPair'; watched: CellInput; base: InputSpec;
      refund: CellInput; rebooking: CellInput; refundAmount?: ProbeRangeInput;
      money?: boolean }   // marks every figure of the rule as money for display; absent means false; display only; see guided-check-ui Requirement 11 (IAC-627)
  | { kind: 'direction'; input: InputSpec; watched: CellInput }
  | { kind: 'bounds'; watched: CellInput; lower: number; upper: number;
      inputs: [InputListEntry, ...InputListEntry[]] }
  | { kind: 'totals'; total: CellInput; rows: [RangeInput, ...RangeInput[]];
      inputs: [InputListEntry, ...InputListEntry[]];
      money?: boolean };  // marks every figure of the rule as money for display; absent means false; display only; see guided-check-ui Requirement 11 (IAC-627)

export type RuleId = number;
export interface Rule { id: RuleId; revision: number; spec: RuleSpec }   // no Expected_Status here

export const PROBE_BUDGET = 2000;
export const EQUALITY_TOLERANCE = 0.000001;
export interface CheckConfig { probeBudget: number; narrowingCap: number } // narrowingCap = probeBudget
export const defaultCheckConfig: CheckConfig;
```

`Rule` has no Expected_Status field, so no function on the check path can read it (Requirement 5, criterion 6). Non-empty tuples keep "one or more" in the type (Requirement 1, criteria 6 and 7).

```ts
// address/expand.ts
export function expandRange(sheetKey: string, range: string):
  { ok: true; cells: string[] } | { ok: false; reason: 'invalid_address' | 'too_many_cells'; count?: number };
// Row by row, left to right, canonical addresses. At most 1,000 cells. Uses parseCellAddress.

// binding/validate.ts
export type BindingReasonCode =
  | 'unknown_sheet' | 'invalid_address' | 'too_many_cells' | 'formula_cell' | 'empty_cell'
  | 'not_a_number' | 'not_a_usable_constant' | 'too_few_rows' | 'duplicate_cell'
  | 'cell_used_twice' | 'lower_above_upper' | 'min_above_max' | 'resolution_not_positive'
  | 'negative_refund_amount' | 'non_finite_number' | 'probe_range_missing';
export const BINDING_REASON_ORDER: readonly BindingReasonCode[]; // order of Requirement 4, criteria 1 to 15
export interface BindingIssue {
  parameter: string;           // parameter name, in the rule's parameter order
  subject: string;             // text as written, or the Cell_Label of the offending cell
  reasons: [BindingReasonCode, ...BindingReasonCode[]];
  detail?: string;             // constant type for not_a_number, count and limit for too_many_cells
}
export type BindingResult =
  | { ok: true; binding: ResolvedBinding }
  | { ok: false; issues: [BindingIssue, ...BindingIssue[]] };
export function validateBinding(spec: RuleSpec, index: CellIndex): BindingResult;
```

An issue is one text or one cell. A range with three bad cells gives three issues, in expansion order. A cell that fails several checks is listed once with every reason in `BINDING_REASON_ORDER` (Requirement 4, criterion 16). The parameter order per kind is the order the fields appear in `RuleSpec`.

```ts
// sentence
export function cellLabel(cell: ResolvedCell): string;                 // "Sheet1!E12", "'My Sheet'!E12"
export function parseCellLabel(label: string): ResolvedCell | undefined;
export function joinLabels(labels: readonly string[]): string;         // "A", "A and B", "A, B and C", order kept
export function ruleSentence(binding: ResolvedBinding, fmt: NumberFormatSource): string;

// number
export function formatPlainNumber(n: number): string;
export function displayNumber(n: number, formatCode: string | undefined): string;
export interface NumberFormatSource { formatOf(sheet: string, address: string): string | undefined }
export const noNumberFormats: NumberFormatSource;

// probe
export function seedFromRule(binding: ResolvedBinding): [number, number, number, number];
export interface Rng { nextU32(): number; nextBelow(n: bigint): bigint }
export function makeRng(seed: readonly [number, number, number, number]): Rng;

// compare / narrow
export function valuesEqual(a: Observed, b: Observed): boolean;
export function compareSmallness(a: ScenarioSize, b: ScenarioSize): -1 | 0 | 1;
export function narrowPair(ctx: CheckContext, grid: ResolutionGrid, a: bigint, b: bigint): Promise<NarrowedPair>;

// status
export type RuleStatus = 'holds' | 'broken' | 'cantTest' | 'notRun';
export function resolveStatus(f: { bindingFailed: boolean; rejected: boolean; cantTest: boolean; broken: boolean }): RuleStatus;

// check
export type PortResult =
  | { kind: 'outcome'; outcome: ScenarioOutcome }
  | { kind: 'rejected'; rejection: ScenarioRejection }
  | { kind: 'engineFailed' };
export interface ScenarioPort { run(request: ScenarioRequest): Promise<PortResult> }

export interface CheckDeps {
  readonly port: ScenarioPort;
  readonly index: CellIndex;
  readonly config: CheckConfig;
  readonly clock: () => number;
  readonly yieldToPage: () => Promise<void>;
  readonly checkId: number;                                       // carried by every CheckEvent
  readonly isLoading: () => boolean;                              // true while a file opens (phase is loading)
  readonly untilNotLoading: () => Promise<void>;
  readonly isCheckCurrent: () => boolean;                         // true while this Check is the store's running Check on the same workbook
  readonly isCurrent: (ruleId: RuleId, revision: number) => boolean;
  readonly report: (event: CheckEvent) => void;
}
export type CheckEnd = 'finished' | 'stale' | 'engineFailed';
export function runCheck(deps: CheckDeps, rules: readonly Rule[]): Promise<CheckEnd>;
export function checkRule(
  deps: CheckDeps,
  rule: Rule,
  observe?: (counts: Readonly<RunCounts>) => void,   // gets the rule's run counts when its CheckContext is made
): Promise<RuleResult | 'stale' | 'engineFailed'>;
```

`isLoading` is read by `send` right before it posts a run. `isCheckCurrent` turns false when the workbook is replaced or the Check has ended. `send` and `runCheck` read it together with `isCurrent`, so a replaced workbook is told apart from a rule that was only edited. `runCheck` passes `observe` to `checkRule`, so a rule ended by an exception still reports the `Scenarios_Tried` of the runs it sent (Decision R7, "Counting"), not 0.

`wiring/enginePort.ts` (NEW) implements `ScenarioPort` over spec 1's `EngineClient`, turning `ScenarioRejectedError` into `rejected` and `EngineFailureError` into `engineFailed`. The controller gets no Findings, so a status cannot depend on them.

## Data Models

### Resolved binding

```ts
export interface ResolvedCell { sheet: string; address: string }   // model sheet name, canonical address
export interface ResolvedProbe { min: number; max: number; resolution: number }
export interface ResolvedInput { cell: ResolvedCell; load: number; probe: ResolvedProbe }

export type ResolvedBinding =
  | { kind: 'resort'; watched: ResolvedCell; block: ResolvedBlock }
  | { kind: 'offsetting'; watched: ResolvedCell; base: ResolvedInput; refund: ResolvedCell; rebooking: ResolvedCell;
      refundLoad: number; rebookingLoad: number; refundAmount: ResolvedProbe; loadDerived?: number }
  | { kind: 'direction'; input: ResolvedInput; watched: ResolvedCell }
  | { kind: 'bounds'; watched: ResolvedCell; lower: number; upper: number; inputs: ResolvedInput[] }
  | { kind: 'totals'; total: ResolvedCell; rows: ResolvedCell[]; inputs: ResolvedInput[] };

export interface ResolvedBlock {
  sheet: string; topLeft: string; bottomRight: string; rows: number; cols: number;
  cells: ResolvedCell[];                  // row by row, left to right
  loads: ConstantValue[];                 // same order, number, text or boolean only
}
```

`loadDerived` is the load value of the Rebooking_Cell when it is above 0 and the Refund_Cell's load equals its negation. When there is no Load_Derived_Amount (glossary), the `loadDerived` key is left out of the binding and never set to `undefined`, because spec 1's `isPlainData` rejects a key whose value is `undefined`. Callers pass `binding.loadDerived` to `buildRefundGrid`, which takes `number | undefined`. Rule_Cell_Order is the array order of `inputs`, or `[base, refund, rebooking]`, or `block.cells`.

### Resolution_Grid

```ts
export interface ResolutionGrid {
  readonly size: bigint;
  at(index: bigint): number;                    // 0 <= index < size, strictly ascending when the series points are distinct doubles, else non-decreasing
  indexOf(value: number): bigint | undefined;   // undefined when not a member
}
export function buildGrid(range: ResolvedProbe, load: number): ResolutionGrid;
export function buildRefundGrid(range: ResolvedProbe, loadDerived: number | undefined): ResolutionGrid;
```

- Series: the numbers nearest to the decimal values `min + k x resolution`, for whole `k` from 0 while the value is not above `max`. They are computed on decimal strings: each of `min`, `resolution` is written with `String(n)`, scaled to a common power of ten as `bigint`, and the value of `k` is turned back into the nearest double with `Number("...")`. No float sum is accumulated, so `0.1 + 0.2` style error does not enter the series. The series count is `floor((max - min) / resolution) + 1`, computed in `bigint`.
- Extra members for `buildGrid`: `max`, the cell's load value (even outside min to max), and zero when `min <= 0 <= max`. For `buildRefundGrid`: `max` and `loadDerived` when it exists, never the load of any cell, and never 0.
- `at(i)` and `indexOf(v)` use the series position and at most four sorted extras not already in the series (an extra is a series member when `Number(series[rank]) === extra`). Rank of an extra in the series comes from decimal arithmetic. Lookup walks the extras in ascending order, adding one to the index for each extra below.
- Limit: if the resolution is finer than the spacing of doubles at the magnitude of `min`, two series points can be the same double. The grid then holds that value more than once at neighbouring indices, and two such positions count as adjacent (glossary). `size` counts positions, not distinct values. Equal outputs there never break a rule, so narrowing stops with the "not narrowed to neighbouring values" note. No new rejection is added. Strict ascent of `at` and `indexOf(at(i)) = i` therefore hold only for ranges whose series points are distinct doubles. In the degenerate case `at` is non-decreasing, no call throws, and `indexOf(v)` returns an index whose `at` equals `v`, or `undefined` for a non-member.

### Scenarios and requests

```ts
export type Slot = number | string | boolean;               // an Input_Cell value in Rule_Cell_Order
export interface Scenario { slots: readonly Slot[]; ref: readonly Slot[] }   // ref = load values
export interface ScenarioSize { changedCount: number; totalDistance: number; changedIndexes: readonly number[]; tryOrder: number }
export interface OffsetSize { r: number; xDistance: number; tryOrder: number }
export function toRequest(binding: ResolvedBinding, s: Scenario | OffsetScenario, outputs: ResolvedCell[]): ScenarioRequest;
```

Only changed slots become Input_Assignments (equal to load means no assignment), at most one per cell. A scenario with no changed slot is the baseline and is not sent again. The offsetting scenarios always assign all three cells (Requirement 8, criterion 5).

### Results

```ts
export type NotNarrowedNote = 'noNarrowing' | 'capRanOut' | 'pairNotNarrowed';
export const NOT_NARROWED_TEXT: Record<NotNarrowedNote, string>;   // the exact three sentences of the glossary

export type ExpectedValue =
  | { kind: 'observed'; value: Observed }                 // Unchanged: the Reference
  | { kind: 'notBelow'; value: number }                   // Direction pair
  | { kind: 'aNumber' }                                   // Direction non-number break
  | { kind: 'between'; lower: number; upper: number }     // Bounds
  | { kind: 'sum'; value: number }                        // Totals
  | { kind: 'notCalculable'; cell: ResolvedCell; got: Observed };

export interface BrokenDetail {
  cell: ResolvedCell;                                     // Watched_Cell or Total_Cell
  inputs: { cell: ResolvedCell; value: Slot }[];          // Breaking_Input, in Rule_Cell_Order
  pair?: { from: number; raised: number };                // Direction pair only
  expected: ExpectedValue;
  actual: Observed;
  note?: NotNarrowedNote;
}
export interface CantTestDetail { cells: { cell: ResolvedCell; reasons: CannotTestReason[] }[] }
export interface NotRunDetail { issues?: BindingIssue[]; rejection?: ScenarioRejection; internal?: true }

export interface RuleResult {
  ruleId: RuleId; revision: number; status: RuleStatus; scenariosTried: number;
  broken?: BrokenDetail; cantTest?: CantTestDetail; notRun?: NotRunDetail;
}
```

Results hold structured values, not text. `buildRuleView` makes the text, so the number format is applied at display only (Requirement 2, criterion 13). `CannotTestReason` is spec 1's type [S1].

### Rules state

```ts
export interface RuleEntry { rule: Rule; result: RuleResult | null }   // null = not checked yet
export interface RulesState {
  workbookKey: object | null;           // identity of LoadedWorkbook.model
  rules: RuleEntry[];                   // order added, bundled first
  check: { id: number; ruleIds: RuleId[]; finished: number; running: RuleId | null; paused: boolean } | null;
  nextRuleId: number; nextCheckId: number;
}
export type RulesEvent =
  | { type: 'workbookChanged'; key: object | null; sampleId?: SampleId }
  | { type: 'ruleAdded'; spec: RuleSpec } | { type: 'ruleChanged'; id: RuleId; spec: RuleSpec }
  | { type: 'ruleRemoved'; id: RuleId }
  | { type: 'checkStarted' } | { type: 'ruleStarted'; checkId: number; id: RuleId }
  | { type: 'ruleChecked'; checkId: number; id: RuleId; revision: number; result: RuleResult }
  | { type: 'checkPaused'; checkId: number; paused: boolean } | { type: 'checkEnded'; checkId: number };
```

The reducer ignores a `ruleStarted`, `ruleChecked` or `checkPaused` whose `checkId` is not the current one. It applies one more check to two of them, and no event gains a field. `ruleStarted` carries no revision, so it is also ignored when its rule is no longer in `rules`; a rule changed after it started has a raised revision, so that rule's later `ruleChecked` is dropped by the revision check. `ruleChecked` is ignored when its `revision` is not the rule's current revision, or its rule is gone. `checkPaused` is a Check-level state, with no rule id and no revision, so only the check id applies. It ignores `ruleAdded` when no workbook is loaded (Requirement 3, criterion 8). `checkStarted` clears every result before any run (Requirement 6, criterion 4) and is ignored while a Check runs.

Until task 22.2 adds the four ids to `SampleId`, the event's `sampleId` and `BundledRuleEntry.sampleId` are typed `WidenedSampleId`, which `bundled/bundledRules.ts` exports with the temporary `NEW_SAMPLE_IDS` constant (`SampleId | (typeof NEW_SAMPLE_IDS)[number]`), so tests can name a new id before the manifest has it. Task 22.2 removes the constant and the type together and types both fields as `SampleId` again. No other mechanism is added.

## Number display

[R] Plain_Number and Display_Number are defined by Requirement 2. This is how they are made [D].

### Plain_Number

1. If `n` is not finite, write `String(n)`. Finite values are all that the rules check produces, since Input_Assignments are finite and engine errors are error values.
2. Take `s = String(Math.abs(n))`. If it has an exponent (`1e-7`, `1.5e+21`), expand it to plain digits by moving the decimal point with string operations.
3. `roundDecimalString(s, 6)`: if there are more than six decimals, look at the seventh decimal digit. If it is 5 or more, add one unit to the sixth decimal with carry, else cut. This is round half away from zero, applied to the magnitude, so negative numbers round the same way.
4. Pad to at least two decimals, then remove trailing zeros beyond the second decimal.
5. Group the integer part in thousands with commas.
6. Put a hyphen-minus first only when `n` was negative and the rounded text is not all zeros. A rounded zero is `0.00`.

Examples from the requirements: 10052.89 gives `10,052.89`, 2.5 gives `2.50`, 0.1234567 gives `0.123457`, 1.2300004 gives `1.23`, -5000000 gives `-5,000,000.00`.

Limit: rounding is done on the shortest decimal text that JavaScript gives for the double, not on the exact binary value. So a number whose shortest text ends in 5 at the seventh decimal rounds up, even if the exact binary value is a hair below. The requirements ask for "nearest at six decimals with ties away from zero", and this method gives a definite answer for every double.

### Supported number formats

`NumberFormatSource.formatOf(sheet, address)` returns a format code or `undefined`. `noNumberFormats` returns `undefined` always. `parseNumberFormat(code)` accepts, case-sensitively except `General`, a single section matching:

```text
[prefix] integer [ "." zeros ] [suffix]
prefix  = "$" | a double-quoted literal with no quote and no semicolon inside
integer = "0" | "#,##0"
zeros   = one to six "0"
suffix  = "%" | a double-quoted literal as above
```

- `General` (any letter case), an empty code, and a missing code mean no format, so the value is a Plain_Number.
- With a format: the number is rounded half away from zero to the stated decimals using the same decimal-string rounding. With `%` it is first multiplied by 100 by moving the decimal point two places. `#,##0` groups in thousands. A negative number gets a hyphen-minus before the prefix, only when the rounded text is not all zeros. A rounded zero has no sign.
- Anything else, including codes with `;` (negative or zero sections), `[`, `@`, `_`, `*`, `?`, `E+`, dates or times, is not applied and falls back to a Plain_Number (Requirement 2, criterion 18). Negative sections are not supported because their behavior is not stated in the requirements.
- Formats apply to numbers only. Text, booleans, "empty" and error codes are written as Requirement 2, criterion 12 says.
- This design makes no claim that the output matches any spreadsheet program.
- Which format applies: a Breaking_Input value uses its own Input_Cell's format; expected and actual values use the Watched_Cell's (the Total_Cell for Totals, also for a sum); the Bounds lower and upper in the sentence use the Watched_Cell's; the refund amount R, when shown alone, uses the Refund_Cell's.
- Later change (CR-D1): a source that returns the stored code of each cell. The formatter and the view builders need no change.

### Text forms

- `Cell_Label`: sheet name as in the model. If it has any character that is not a letter, digit or underscore (Unicode letters and decimal digits), it is written in single quotes with each apostrophe doubled. Then `!` and the canonical address.
- Sort_Block in the Resort sentence: the first corner's Cell_Label, a colon, and the second corner's address with no sheet, as the example `Sheet1!A2:C20` shows.
- `joinLabels` keeps the rule order and does not sort. Spec 1's `listNames` sorts A to Z, so it is not reused.
- Expected value `between {lower} and {upper}`, `not below {n}`, `a number`, and `not calculable because {Cell_Label} gives {value}` use the exact words of Requirement 13.
- Holds text: "Holds. Coldspot tried {N} scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried." with `N` grouped by thousands, and "scenario" when `N` is 1.
- Broken line: "{Cell_Label} set to {value}" per input, or "{Cell_Label} raised to {raised} (from {from})" for a Direction pair, then the exact sentence of Requirement 13, criterion 10, and the Not_Narrowed_Note when present.

## Check of one rule

Per rule, in this order [R] [D]:

1. **Validate** the binding (Decision R14). Failure: Not_Run with the issues, no run sent.
2. **Baseline run.** Empty assignments, watched cells as outputs. Rejection: Not_Run. `engineFailed`: end the Check. Any `cannotTest`: Can't test.
3. **Break at load.** For Direction (non-number), Bounds and Totals, judge the baseline. If it breaks, the Breaking_Input is the load values of the rule's Input_Cells (Requirement 13, criterion 11). No probes. If `probeBudget` is 0 the note is `noNarrowing` (Requirement 11, criterion 10); otherwise there is nothing to narrow and no note. For Resort and Offsetting the baseline never breaks.
4. **Probes** from the `ProbeStream`, each through `send`. `send` returns the cached result when the request was already run, checks `isCurrent` and `phase` before posting, and yields to the page when due. After each answer: rejection ends with Not_Run, `cannotTest` ends with Can't test, a break ends the loop (or, for Direction, is kept as above).
5. **No break:** Holds with `scenariosTried`.
6. **Break:** narrow (next section), then Broken.

### Offsetting runs

Required pairs come first (Requirement 7, criteria 5 and 9). For each X in order (the load value, the min, the max, and zero when it lies in the range, skipping repeats), and for each R in order (`loadDerived` when it exists, the min of the refund-amount Probe_Range when it is above 0, then the max of the refund-amount Probe_Range, skipping repeats), send the changed run (Base = X, Refund = -R, Rebooking = +R). Drawn pairs come after every required pair: X is drawn from the Base_Cell grid and R from the refund grid with the seeded generator, skipping pairs already run and any R equal to 0. When the pair space left is at most `ENUM_LIMIT`, the pairs left are listed and shuffled as Decision R7 says. Before the first changed run at an X with no cached Reference, send its Reference (Base = X, Refund = 0, Rebooking = 0), only when two runs of budget are left. It counts toward `Scenarios_Tried` and the Probe_Budget. Each changed run's watched output is compared with the cached Reference of its X by `valuesEqual`. A Reference is never sent twice, narrowing included.

## Narrowing

The Narrowing_Cap equals the Probe_Budget. A counter `narrowRuns` counts runs actually sent during narrowing (cache hits are free). Before each send, if `narrowRuns == cap`, stop and set `capRanOut`. If the cap is 0 and the rule is Broken, the note is `noNarrowing` and no run is sent (Requirement 11, criterion 10).

### N1. Direction pair

Input: the probed (value, output) points, all numeric, sorted ascending by value, plus the grid.

1. Scan adjacent probed points in ascending order. The first pair with `out(lower) - out(higher) > tolerance` is the Breaking_Pair (the lowest higher value, Requirement 10, criterion 1). None: Holds.
2. Let `a`, `b` be the grid indices of the pair, from `grid.indexOf`. Both are probed values, so both are members.
3. While `b - a > 1`: `m = a + (b - a) / 2` (integer division). Send the run for `grid.at(m)` unless cached.
   - If the output at `m` is not a number, stop with `pairNotNarrowed` and report the current pair.
   - If `out(a) - out(m) > tolerance`, set `b = m` (keep the lower half, and do not test `(m, b)`, Requirement 10, criterion 9).
   - Else if `out(m) - out(b) > tolerance`, set `a = m`.
   - Else stop with `pairNotNarrowed` (Requirement 10, criterion 3).
4. Report `from = grid.at(a)`, `raised = grid.at(b)`. Expected is "not below" `out(a)`, actual is `out(b)`.

Invariants: `(a, b)` is always a Breaking_Pair of values that were run, and `a < b`. Termination: each step replaces the gap `g = b - a >= 2` by `floor(g / 2)` or `g - floor(g / 2)`, both below `g`, so at most `ceil(log2(g0))` steps. Each step sends at most one run. If the loop ends with `b - a == 1`, the pair is adjacent in the grid (Requirement 10, criterion 7).

### N2. Shrink for Bounds, Totals, Resort and a Direction non-number break

The scenario is a list of slots with a load list `ref`. The aim is fewer changed slots, then a smaller total distance (Requirement 11, criterion 2).

1. **Reset pass.** For each changed slot, from the last to the first in Rule_Cell_Order, try the scenario with that slot set back to its load value. If it still breaks, keep it. Repeat the pass until a full pass keeps nothing. Resetting the later slots first keeps the earlier cells, which the order prefers.
2. **Resort pattern reset.** A slot is not reset alone, since the rows must stay a permutation. For each changed row from the last to the first, find a row that holds the load content of this position, swap the two rows, and keep the swap if the scenario still breaks. This puts at least one row back each time. Repeat until a pass keeps nothing.
3. **Distance pass.** For each changed numeric slot in Rule_Cell_Order, take its grid, `lo = indexOf(load)`, `hi = indexOf(current)`. While `|hi - lo| > 1`: `mid` halfway between them; run it; if it breaks, `hi = mid`, else `lo = mid`. This does not assume the break is monotone. `hi` always holds a breaking value that is not farther from the load than before. Text and boolean slots have distance 0 or 1, so only the reset pass applies. The Resort pattern has no distance pass.
4. **Best tried.** Every breaking scenario seen, in probes and in narrowing, is offered to a `Best` holder ordered by `compareSmallness`. The reported scenario is `Best`, so no tried breaking scenario is smaller (Requirement 11, criterion 9).

Termination: the reset pass lowers the changed count or ends, so at most `n` passes; each distance bisection takes at most `ceil(log2 N) + 1` runs; the cap stops everything.

### N3. Offsetting pair

1. Start from the breaking pair (X, R) found.
2. **Reduce R at fixed X.** Let `hi = indexOf(R)` in the refund grid and `lo = -1`, a virtual index standing for R equal to 0, which is never run. While `hi - lo > 1`: `mid = lo + (hi - lo) / 2` (integer division, so `mid >= 0`). Run (X, `at(mid)`); if it breaks, `hi = mid`, else `lo = mid`.
3. **Reduce X at the reduced R.** Let `lo = indexOf(loadBase)` and `hi = indexOf(X)` in the Base_Cell grid. If they are equal, skip this step. While `|hi - lo| > 1`, let `mid = lo + (hi - lo) / 2` in `bigint`, which truncates toward zero, so `mid` lies strictly between them whether X is above or below the load value. Run `(at(mid), R)`, sending its Reference first if it is not cached (that Reference counts as a narrowing run). If it breaks, `hi = mid`, else `lo = mid`.
4. **Best tried.** Every breaking pair seen, in probes and in narrowing, is offered to a `Best` holder ordered by `compareOffsetSmallness`. The reported pair is `Best`, so no tried breaking pair is smaller (Requirement 11, criterion 9).
5. Report the `Best` pair as Base = X, Refund = -R, Rebooking = +R (Requirement 11, criterion 5).

### Smallness_Order

```ts
// compareSmallness: changedCount, then totalDistance, then changedIndexes (lexicographic, earlier index wins),
// then tryOrder. tryOrder is the position of the scenario's first run, unique per scenario, so the order is strict and total.
// compareOffsetSmallness: r, then xDistance, then tryOrder.
```

Distance of a number is `abs(value - load)` summed in Rule_Cell_Order. Text and boolean distance is 0 if equal to load, else 1 (Requirement 11, criterion 4). For the offsetting pair the load values are the Reference's (Base = X).

### What the result claims

The reported input is the smallest that the search found among the scenarios and the range tried. It is not a proof that nothing smaller breaks. The shrink is a single greedy pass, and bisection assumes nothing about monotonicity, so another breaking scenario with fewer changed cells can exist. The panel says so in the sentence of Requirement 13, criterion 10. A Holds result says only that the tried scenarios did not break the rule.

## Sample rules and the bundled-rule table

New manifest ids (CR-4) [D]: `commission-ai-built`, `commission-correct`, `planted-more-sales-less-pay`, `planted-clean`. All four are labelled invented test material. The two commission samples also carry this note in their manifest `description`: "Built on a public commission plan (Exhibit 10.7, "2008 Sales Commission Plan", document type EX-10.7, filed 2008-05-09 with a Form 10-Q, accession number 0001193125-08-109389, read 2026-11-13 from sec.gov). Not a real user's sheet." (Requirement 18, criterion 2). The planted pair uses an invented three-tier table.

```ts
// bundled/sampleAddresses.ts : named placeholders until the sample sheets exist
export const PENDING: CellInput = { sheet: '@pending', address: '@pending' };  // fails validation on purpose
export interface AiBuiltCells { month1: CellInput; month2: CellInput; month3: CellInput; pay: CellInput }
export interface PlantedCells { deal: CellInput; pay: CellInput }               // rep R07
export const AI_BUILT_CELLS: AiBuiltCells = { month1: PENDING, month2: PENDING, month3: PENDING, pay: PENDING };
export const CORRECT_CELLS: AiBuiltCells = { month1: PENDING, month2: PENDING, month3: PENDING, pay: PENDING };
export const PLANTED_CELLS: PlantedCells = { deal: PENDING, pay: PENDING };      // used by both planted copies

// bundled/bundledRules.ts
export interface BundledRuleEntry { sampleId: SampleId; spec: RuleSpec; expectedStatus: RuleStatus }
export const BASE_PROBE: ProbeRangeInput      = { min: 10_000_000, max: 20_000_000, resolution: 1_000_000 };
export const REFUND_PROBE: ProbeRangeInput    = { min: 5_000_000,  max: 10_000_000, resolution: 1_000_000 };
export const DEAL_PROBE: ProbeRangeInput      = { min: 0, max: 200_000, resolution: 1 };
export const OFFSET_RULE = (c: AiBuiltCells): RuleSpec => ({ kind: 'unchanged', pattern: 'offsettingPair',
  watched: c.pay, base: { cell: c.month1, probe: BASE_PROBE }, refund: c.month2, rebooking: c.month3, refundAmount: REFUND_PROBE });
export const PLANTED_RULE: RuleSpec = { kind: 'direction', input: { cell: PLANTED_CELLS.deal, probe: DEAL_PROBE }, watched: PLANTED_CELLS.pay };
```

| Manifest id | Rule | Parameters | Expected_Status |
| --- | --- | --- | --- |
| `commission-ai-built` | Unchanged, offsetting pair | `OFFSET_RULE(AI_BUILT_CELLS)` | broken |
| `commission-correct` | Unchanged, offsetting pair | `OFFSET_RULE(CORRECT_CELLS)` (same two Probe_Ranges, and the same cells as the AI-built entry once the placeholders are filled: the correct sheet has the AI-built sheet's sheet name and cell addresses, Requirement 18, criterion 1) | holds |
| `planted-more-sales-less-pay` | Direction | `PLANTED_RULE` | broken |
| `planted-clean` | Direction | `PLANTED_RULE` (the same value) | holds |

`PLANTED_RULE` is one value used for both copies, so the Rule and Probe_Range are identical by construction (Requirement 18, criterion 18). The two planted sheets must have the same addresses for `PLANTED_CELLS`, which the sample generator ensures by building both from one fixture. The task that adds the sample files fills the placeholders and the cells in the same change. Until then a guard test fails if a sample file exists while a placeholder remains. Until that task, `BundledRuleEntry.sampleId` takes the temporary `WidenedSampleId` described under "Rules state". No other sample has a Bundled_Rule (Requirement 18, criterion 1).

### Probe_Range values and the reasons

Planted Direction rule, deal amount of rep R07 [D]:

| Value | Choice | Reason |
| --- | --- | --- |
| min | 0 | An integer start. Zero is then the min, so it is not a second member. |
| max | 200,000 | Above 100,001, so the max is not between 100,000 and 100,001. |
| resolution | 1 | Every integer is a grid member, so 100,000 and 100,001 are adjacent members (Requirement 18, criterion 17). The load value 97,500 is a series member and lies below 100,000, so it is not between them. |

Arithmetic: the grid has 200,001 members, so bisection takes at most 18 steps. The Breaking_Input 100,001 from 100,000 needs the built sheet to behave as Requirement 18, criteria 10 to 12 describe, with exactly one breaking adjacent pair (criterion 16). That is not asserted here, because the sheets do not exist.

The required probes 0 and 200,000, with the load 97,500, do not show the break if the planted sheet pays more at 200,000 than at 97,500. In that case the drawn probes have to find it. The seed is fixed, so the result is fixed, and the planted sweep test in the Testing Strategy and Property 34 confirm it once the sheets exist. If they fail, the owner picks another max.

AI-built and correct commission sheets [D]:

| Range | min | max | resolution | Reason |
| --- | --- | --- | --- | --- |
| Base_Cell (month 1) | 10,000,000 | 20,000,000 | 1,000,000 | Contains the load value 10,000,000 (Requirement 18, criterion 20). A base at least as large as every refund keeps a refund from exceeding the base, so the correct sheet is not asked about a case that has no meaning. |
| Refund amount R | 5,000,000 | 10,000,000 | 1,000,000 | Min is 5,000,000 (criterion 20). Max equals the smallest base. |

Order and result: X is taken as 10,000,000 (load), then the min (same, skipped), then 20,000,000. For X = 10,000,000 the Reference is sent, then R = 5,000,000 (no `loadDerived`, since month 3 loads at 0, and R = min is above 0). That is the first changed run. If the sheet pays 10,052.89 there against the Reference 6,701.93, each met to the cent (Requirement 18, criteria 7, 8 and 19), the first run breaks, R reduction has `hi = 0` (index of 5,000,000) and `lo = -1`, so nothing to narrow, and X is already the load, so the Breaking_Input is Base 10,000,000, Refund -5,000,000, Rebooking 5,000,000. If the sheet does not break there, or breaks at another pair first, the result differs and the owner decides, as the requirements say. When the correct sheet holds, the arithmetic of the chosen ranges is 1 baseline + 11 Reference runs + 66 changed runs = 78 scenarios (not a result). For the planted clean copy, `Scenarios_Tried` would be 1 + 2000 = 2,001 if no draw repeats (arithmetic).

Must be confirmed once the sheets exist: a test that loads each sample, runs the Check, and asserts the figures and statuses of Requirement 18, criteria 4 to 13 and 20 (see Properties 33 and 34, and the planted sweep test in the Testing Strategy).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reflection: criteria about fixed text or one example (2.2 to 2.6 templates, 14.1 sentence, button presence) are folded into Properties 1 and 28 as templates. Criteria that only restate the order of status precedence are one property (Property 21). The Smallness_Order and shrinking are separate because one is an order and the other is an algorithm. Samples that need the real sheets are Properties 32 to 34 and cannot run until the sheets are built. Property numbers continue from 1 in this document and are always cited together with the feature name (`rules-check`), so they do not collide with spec 1's numbers. No property has been run. Each property is implemented by one fast-check test and shrinks by structure: generators build data (tables, lists of numbers), not closures, so a failure reduces to the smallest list or value.

### Property 1: Rule_Sentence is the template, and deterministic
FOR ALL rules and number format sources, `ruleSentence` equals the fixed template of the kind filled with the parameters, and building it twice gives the same text.
**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.8**
Generator: resolved bindings of every kind with random labels and numbers. Oracle: a template builder written separately in the test. Shrinks to the smallest rule that differs.

### Property 2: Cell_Label round trip and list joining
FOR ALL sheet names (including quotes, spaces, non-ASCII) and addresses, `parseCellLabel(cellLabel(c))` equals `c`, and `joinLabels` gives "A", "A and B", or "A, B and C" in the input order.
**Validates: Requirements 2.2, 2.7**
Generator: random names and addresses, lists of 1 to 6 labels. Oracle: round trip, and a string reference for joining. Shrinks to the shortest name or list.

### Property 3: Plain_Number matches a decimal reference
FOR ALL finite numbers (including exponent forms, ties at the seventh decimal, negatives that round to zero), `formatPlainNumber` equals a reference that scales the shortest decimal text by 10^6 in `bigint`, divides with half-up on the magnitude, and applies grouping, padding and sign rules.
**Validates: Requirements 2.9, 2.10, 2.11**
Generator: doubles, and numbers built from digit strings. Oracle: independent `bigint` reference. Shrinks to the smallest magnitude that differs.

### Property 4: Formats apply only when supported
FOR ALL format codes and numbers, a code accepted by `parseNumberFormat` gives the reference text (decimals, grouping, percent, prefix, suffix, sign), any other code gives the Plain_Number, non-numbers are written as the requirements say, and `noNumberFormats` makes every value a Plain_Number.
**Validates: Requirements 2.12, 2.14, 2.15, 2.16, 2.17, 2.18**
Generator: codes from the grammar plus near misses (`;`, `[Red]`, `@`, `0.0000000`). Oracle: reference formatter using the Property 3 reference. Shrinks to the shortest code.

### Property 5: Display never changes a result
FOR ALL workbooks, rules and format sources, a Check with `noNumberFormats` and a Check with any other source give the same statuses, `Scenarios_Tried`, Breaking_Input values and Observed values (only the view text differs).
**Validates: Requirements 2.13**
Generator: rules plus a random source. Oracle: metamorphic, compare structured results. Shrinks to the smallest rule and source.

### Property 6: Range expansion order and the cap
FOR ALL valid ranges, `expandRange` lists cells row by row, left to right, with the right count. A range of more than 1,000 cells gives `too_many_cells` with the count, a corner order that is reversed or a range where none is allowed gives `invalid_address`.
**Validates: Requirements 4.3, 4.4, 4.5**
Generator: corner pairs near the 1,000 limit and in both orders. Oracle: nested loop reference. Shrinks to the smallest rectangle.

### Property 7: Binding validation lists every reason once, in order
FOR ALL rules and workbooks, `validateBinding` returns exactly the issues of an independently written reference: each invalid item once, each with every failed check, in `BINDING_REASON_ORDER`, items in parameter order. A rule with a missing Probe_Range where one is needed is rejected, a valid rule gives a resolved binding.
**Validates: Requirements 1.8, 4.1, 4.2, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 4.13, 4.14, 4.15, 4.16**
Generator: models with constants, formulas, empties and array ranges, then rules with injected faults at random positions (several per item). Oracle: reference validator. Shrinks to the fewest faults.

### Property 8: A rejected binding sends nothing
FOR ALL rules whose binding fails, the check sends no run, the status is Not_Run, and validation happens before the Baseline_Run. A Scenario_Rejection from any run gives Not_Run for that rule and no break and no Holds.
**Validates: Requirements 4.17, 4.18, 4.19, 12.12, 12.14**
Generator: rules with faults, and a port that rejects at a random run. Oracle: port call counter. Shrinks to the earliest rejecting run.

### Property 9: Resolution_Grid contents
FOR ALL probe ranges, load values and `loadDerived`, `buildGrid` and `buildRefundGrid` have the members of the glossary (series, max, load even outside min to max, zero when in range for the cell grid, never zero and never a cell load for the refund grid), `size` (the number of positions, not of distinct values) is right, and a non-member gives `undefined`. When the series points are distinct doubles, `at` is strictly ascending and `indexOf(at(i)) = i`. When two series points are the same double (resolution finer than the spacing of doubles at `min`), `at` is non-decreasing, no call throws, and `indexOf` of a member returns an index whose `at` equals it.
**Validates: Requirements 7.6, 7.7, 7.9**
Generator: decimal ranges (0.1 steps, negative min, huge counts, load outside the range), plus degenerate ranges where two series points are the same double (for example min near 2^53 with a resolution below the double spacing). Oracle: a list built with exact `bigint` decimals for small sizes. Strict ascent and the `indexOf(at(i)) = i` check apply only to distinct-point ranges; degenerate ranges check non-decreasing order and no throw. Shrinks to the smallest range.

### Property 10: The seeded generator is deterministic and in range
FOR ALL rules, `seedFromRule` is the same for the same resolved rule and changes with any parameter (collisions aside), `makeRng` gives the same sequence for the same seed, and `nextBelow(n)` is in `[0, n)` for every `n` up to 2^200.
**Validates: Requirements 7.4**
Generator: rules and `bigint` bounds. Oracle: replay equality and range check. Shrinks to the smallest `n`.

### Property 11: Probes never repeat and respect the budget and order
FOR ALL rules, workbooks and budgets, the runs of a Check are pairwise different requests, the number of probe and Reference runs is at most the budget, the required Probes come first in the order of Requirement 7, criteria 6 to 9, a space with fewer distinct scenarios than the budget is tried completely once, and `Scenarios_Tried` equals runs sent (baseline included, narrowing not).
**Validates: Requirements 7.1, 7.2, 7.3, 7.5, 7.6, 7.7, 7.8, 7.9**
Generator: rules of every kind with small and large spaces, budgets 0 to 50. Oracle: request log of the fake port, and a separately written required-order list. Shrinks to the smallest rule and budget.

### Property 12: Offsetting pair runs
FOR ALL offsetting rules, a Reference run is sent exactly once for each X and before the first changed run at that X, the changed run assigns X, -R and +R, R is never 0, `loadDerived` is used first when it exists, a Reference reused for several R counts once in `Scenarios_Tried`, every drawn pair comes after every required pair, and a drawn X is a member of the Base_Cell grid.
**Validates: Requirements 7.9, 8.2, 8.5, 14.2**
Generator: base and refund ranges, load values with and without a derived amount. Oracle: request log. Shrinks to the fewest X and R values.

### Property 13: Resort arrangements are permutations of rows
FOR ALL Sort_Blocks (with equal rows, text, numbers, booleans), every changed run assigns constants only inside the block, the multiset of rows is unchanged, no arrangement repeats or equals the load one, the required arrangements are reversed, ascending, descending (stable, numbers before text before booleans, text without letter case), and no formula cell is assigned.
**Validates: Requirements 7.8, 8.6**
Generator: blocks of 2 to 8 rows, many duplicates. Oracle: row multiset comparison and a separate stable sort. Shrinks to the fewest rows.

### Property 14: Every run is a well-formed Scenario_Run
FOR ALL Checks, the first run of a rule has an empty assignment list and the rule's watched cells as outputs, every later run has at most one assignment per cell with finite numbers, outputs are the watched cells, and the controller uses `ScenarioPort.run` only.
**Validates: Requirements 8.1, 8.2, 8.3**
Generator: rules and workbooks. Oracle: request log checks. Shrinks to the first bad request.

### Property 15: Comparison follows the rules
FOR ALL pairs of observed values and all four kinds, `valuesEqual`, `judgeDirectionPair`, `judgeBounds`, `judgeTotals` and `judgeUnchanged` agree with an independent reference: tolerance 0.000001 inclusive, exact text and booleans, equal error codes equal, different kinds unequal, error or non-number outputs break Direction, Bounds and Totals, an Unchanged Reference error with the same code does not break, an empty Row_Cell counts 0, the first non-number Row_Cell is named, and a cannot-test value is never used in a comparison, and the rule becomes Can't test.
**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 13.8**
Generator: values near the tolerance, every kind, rows with empties and errors. Oracle: reference judge. Shrinks to the smallest values.

### Property 16: A Direction result is an adjacent grid pair that breaks again
FOR ALL grids and sheet functions with at least one Breaking_Pair among the probed values, the rule is Broken, the reported `raised` and `from` are adjacent grid members unless a note applies, the pair is the one found by narrowing the lowest-higher-value pair, and re-running both values gives `out(raised)` below `out(from)` by more than the tolerance.
**Validates: Requirements 10.1, 10.4, 10.7, 10.8, 10.10, 19.3**
Generator: grids and piecewise tables as sheet functions (data, so they shrink). Oracle: re-run through the fake port. Shrinks to the smallest table and grid.

### Property 17: Bisection keeps the lower half and terminates
FOR ALL Breaking_Pairs, each step tests `(a, m)` first and keeps it when it breaks even if `(m, b)` also breaks, the gap at least halves, the loop ends in at most `ceil(log2 g)` steps, and no pair is reported unless it is a Breaking_Pair of values that were run. A step where neither half breaks stops with the "not narrowed to neighbouring values" note.
**Validates: Requirements 10.2, 10.3, 10.9**
Generator: tables where both halves break, one half breaks, or neither (tolerance effects). Oracle: separate bisection written over a list. Shrinks to the smallest gap.

### Property 18: Caps and notes
FOR ALL Broken rules and caps, narrowing sends at most `cap` runs, a cap of 0 sends none and gives "No narrowing was performed.", a cap that runs out before the end gives "Narrowing stopped before it finished. The limit on narrowing scenarios was used up." and the narrowest pair or scenario known, and a finished narrowing has no note except the stuck-pair note.
**Validates: Requirements 10.5, 10.11, 11.6, 11.10, 11.11, 13.12**
Generator: caps 0 to 30, rules that need more or fewer runs. Oracle: run counter and exact note strings. Shrinks to the smallest cap that shows the fault.

### Property 19: Smallness_Order is a strict total order
FOR ALL scenario sizes, `compareSmallness` and `compareOffsetSmallness` are antisymmetric, transitive, and return 0 only for the same `tryOrder`, and they order by the criteria in sequence.
**Validates: Requirements 11.2, 11.3, 11.4, 11.5**
Generator: random sizes with ties in each field. Oracle: sort-and-check against a lexicographic key. Shrinks to a three-element counterexample.

### Property 20: Shrinking never ends with a larger scenario
FOR ALL breaking scenarios and sheet functions, the reported Breaking_Input breaks again when re-run, its actual value equals the re-run value, no tried breaking scenario is smaller under the Smallness_Order, and the reported scenario is not larger than the one narrowing started from. This covers N3 under `compareOffsetSmallness`. A Direction break by an error or a value that is not a number is shrunk by N2 and shows no from value.
**Validates: Requirements 10.6, 11.1, 11.5, 11.8, 11.9, 19.3**
Generator: Bounds, Totals, Resort and offsetting rules over table functions. Oracle: log of all runs plus reference order. Shrinks to the smallest inputs and table.

### Property 21: Status precedence
FOR ALL combinations of facts, `resolveStatus` gives Not_Run, then Can't test, then Broken, then Holds, a Not_Run from a rejection outranks anything found before it, and each rule has exactly one status.
**Validates: Requirements 12.1, 12.6, 12.12, 12.13, 12.14**
Generator: all 16 combinations and random Check traces. Oracle: precedence table. Shrinks to the smallest trace.

### Property 22: Holds is clean
FOR ALL workbooks and rules, a Holds result comes only with a passed binding, a Baseline_Run and every budgeted probe run, no cannot-test result, no rejection, no break (by the independent oracle on every scenario sent), and when every scenario of every rule is clean by that oracle, no rule is Broken, Can't test or Not_Run.
**Validates: Requirements 12.2, 12.11, 14.4, 19.4, 19.5**
Generator: rules over sheet functions that never break. Oracle: independent evaluation of every request. Shrinks to the smallest rule that gets a wrong status.

### Property 23: Can't test sends no probes and lists cells in order
FOR ALL rules with a cannot-test watched cell (including any Row_Cell, and one that appears only in a later run), the status is Can't test, no probe is sent after the Baseline_Run in the baseline case, no break is shown, and the cells and reasons are listed in the order Total_Cell or Watched_Cell then Row_Cells, with the reasons as the Cell_Results give them.
**Validates: Requirements 9.4, 12.4, 12.5, 12.7, 12.8, 12.9**
Generator: ports returning cannot-test at a random run and cell. Oracle: request log and `CellResult` order. Shrinks to the earliest run.

### Property 24: Broken exactly when a scenario breaks
FOR ALL rules and sheet functions, a rule is Broken exactly when the binding passed, some scenario sent breaks it under an independent judge, and no cannot-test result or rejection occurred.
**Validates: Requirements 12.3, 19.4**
Generator: table functions with and without breaks. Oracle: independent judge over the request log. Shrinks to the smallest function.

### Property 25: A Check is deterministic
FOR ALL workbooks and rule lists, running a Check twice gives equal Rule_Results (statuses, `Scenarios_Tried`, Breaking_Inputs, expected and actual values) and the same ordered request log.
**Validates: Requirements 7.10, 19.1**
Generator: rules and fake or in-process engines. Oracle: equality of the two runs. Shrinks to the smallest rule list.

### Property 26: Rule order and other rules do not matter
FOR ALL rule lists, checking in any order, or with other rules removed, gives each rule the same Rule_Result, and a rule that ends Not_Run, Can't test or Broken does not stop the next rule.
**Validates: Requirements 6.3, 6.9, 19.2**
Generator: lists of 1 to 6 rules, random permutations and subsets. Oracle: per-rule result map equality. Shrinks to two rules.

### Property 27: The workbook is unchanged by a Check
FOR ALL workbooks and rule lists, with the real `FormulaEngine` in a Node test, the `CellResult` of every cell read through an empty-assignment run is equal before and after a Check, including after a Check cut short by a stale result or a rejection. This relies on spec 1's restore after each run (its criterion 7.2).
**Validates: Requirements 8.4, 19.6**
Generator: small workbooks and rules. Oracle: full read before and after. Shrinks to the smallest workbook. Needs spec 1's engine code, which is built (groups 1 to 24); the property has not been run.

### Property 28: Result views are exact
FOR ALL results, `buildRuleView` writes the Holds sentence with `N` grouped (singular for 1), the Broken lines in the forms of Requirement 13 with Display_Numbers in the right cell's format, the sentence of Requirement 13, criterion 10, the load values when the break is in the Baseline_Run, the cannot-test cells with reasons, the Not_Run reasons in plain words, and the three note texts exactly. A Broken result states that the Breaking_Input is the smallest the search found within the scenarios and range tried and is not a proof. A Not_Run rule shows the reasons of Requirement 4 in plain words and never shows as holding. It states only what was tried.
**Validates: Requirements 11.7, 12.10, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.9, 13.10, 13.11, 14.1, 14.2, 19.7, 2.15, 2.16**
Generator: results of every kind and format source. Oracle: a separate text builder. Shrinks to the smallest result.

### Property 29: Stale results are never shown
FOR ALL sequences of events (workbook replaced, rejected or partial open, engine failure, rule added, changed or removed, Check started or ended, late `ruleChecked`), the reducer equals a reference model: a Check never reports a result of another Check, workbook or rule revision, a new workbook or an engine failure clears all rules and results, a rejected or partial open keeps them, a changed or removed rule shows as not checked yet, a second start is ignored while a Check runs, a start clears old results first, no rule can be added with no workbook, rules are listed in the order added with Bundled_Rules first and any rule (bundled or not) can be changed or removed, a file open adds no Bundled_Rule, and the controller sends no run once `isCurrent` is false or while `phase` is loading.
**Validates: Requirements 3.1, 3.2, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 6.4, 6.5, 6.7, 6.8, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6**
Generator: event lists with a fake port that answers late. Oracle: reference reducer. Shrinks to the shortest event list.

### Property 30: Findings are untouched and the note keeps the status
FOR ALL Checks, the list of Findings is equal before and after, no Rule_Result appears in the Findings view, and a Lookup_Warning on a watched cell adds a note without changing the status.
**Validates: Requirements 14.3, 16.1, 16.2, 16.3, 16.4**
Generator: Findings lists and rules. Oracle: deep equality and status comparison. Shrinks to the smallest list.

### Property 31: No Workbook_Data leaves the page
FOR ALL workbooks and rules whose sheet names, cell values, format codes and parameters hold unique marker strings, loading Bundled_Rules, validating, checking and showing the rules produce no network request (beyond the sample load of spec 1), console write or log entry holding a marker, rule data is not written to any storage API, and `src/rules` and the Rules_Panel contain none of the forbidden APIs.
**Validates: Requirements 3.3, 5.3, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6**
Generator: marker-bearing workbooks, plus injected exceptions. Oracle: spies on `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon`, `console`, storage, and a source scan. Shrinks to the smallest marker input. The in-browser request observation is a Browser_Rule_Test.

### Property 32: Bundled rules validate and carry their status
FOR ALL entries of the bundled table, the rule validates against its own sample, entries are added only for a newly loaded sample whose `sampleId` matches, in bundled order, never for a file even with the same bytes, a bundled rule is checked like any other rule, nothing on the check path reads `expectedStatus`, and the table is exactly the four entries above.
**Validates: Requirements 5.1, 5.2, 5.4, 5.5, 5.6, 5.7, 18.1, 18.3**
Generator: the table, files and samples as inputs. Oracle: structural checks and `validateBinding`. Conditional on the sample files for the validation part. Shrinks to the first bad entry.
Example test: each of the four manifest entries is labelled invented test material, the two commission entries carry the Source_Plan description and the date it was read, and the planted pair's table has three tiers (Requirement 18, criterion 2).

### Property 33: The paired samples share their rule and ranges
FOR ALL pairs, the two planted entries hold the same `RuleSpec` value (same kind, parameters, addresses, Probe_Range), the AI-built and correct entries hold the same two Probe_Ranges, and the planted Probe_Range grid has 100,000 and 100,001 as adjacent members with neither the max nor the load value 97,500 between them, and the refund min is 5,000,000 and the base range holds 10,000,000.
**Validates: Requirements 18.17, 18.18, 18.20**
Generator: none (data). Oracle: structural equality and `buildGrid`. Runs now, since it needs no sheet.

### Property 34: Sample facts of Requirement 18 (example tests, conditional)
WHEN the four sample files exist, loading each and running a Check gives the statuses of Requirement 18, criteria 4, 5, 9, 11 and 13, and the figures of criteria 7, 8, 10, 12, 14, 19 and 20 (the AI-built Breaking_Input 10,000,000, -5,000,000, 5,000,000 with expected 6,701.93 and actual 10,052.89, each met to the cent, the planted Breaking_Input 100,001 from 100,000 with expected "not below 9,000.00" and actual 0.12, the clean copy holding, no Finding for the hidden mistake).
**Validates: Requirements 18.4, 18.5, 18.6, 18.7, 18.8, 18.9, 18.10, 18.11, 18.12, 18.13, 18.14, 18.15, 18.19, 18.20**
Generator: none. Oracle: the owner's figures as numeric values, except the two AI-built pay figures 6,701.93 and 10,052.89, which are met when the value rounded to the cent equals the figure (Requirement 18, criterion 19), so the test compares those two to the cent and does not require the shown text to be "6,701.93" or "10,052.89". The Breaking_Input numbers 10,000,000, -5,000,000 and 5,000,000, the plan's 6,701.90 and the planted sheet figures stay numeric values. These cannot run until the sheets are built, and the design does not predict their result.

## Error Handling

| Situation | Detected in | Result |
| --- | --- | --- |
| Binding fails Requirement 4 | `validateBinding` | Not_Run with every issue, no run sent |
| `ScenarioRejection` from a run | `ScenarioPort` result | Not_Run with `describeRejection` text, no break, no Holds. The Check goes on |
| Watched cell `cannotTest` | `CellResult` | Can't test, probing stops |
| `EngineFailureError` | `enginePort` | The Check ends and reports nothing. Spec 1 discards the workbook, so the rules and results are cleared |
| Workbook replaced, rule changed or removed, Check ended | `isCurrent`, reducer | The result is dropped silently |
| File opening (`phase` is loading) | `untilNotLoading` | The Check waits, then goes on or ends as above |
| Probe draws hit the draw cap | `ProbeStream` | Fewer scenarios, `Scenarios_Tried` states the real count |
| Number format cannot be applied | `displayNumber` | Plain_Number |
| Narrowing stuck, cap used up, budget 0 | narrowing | Reported with the matching note |
| Unexpected exception in rules code | `runCheck` boundary | The rule gets Not_Run "This rule could not be checked." and the Check goes on. One `safeLog` record (category and code), through CR-5 |
| Second `send` while one is in flight | guard | Internal error handled as the row above |

No error text from a library or from workbook content is shown or logged, as in spec 1.

## Testing Strategy

### Approach

- Property tests use fast-check (spec 1's choice, no new dependency) with at least 100 iterations each, one test per property, tagged `Feature: rules-check, Property <n>: <text>`. The test names the rule it checks and shrinks to the smallest failing input.
- Unit tests cover examples, near misses and wiring. Vitest runs in Node for `src/rules`, with React Testing Library only for the Rules_Panel. No snapshot tests of engine output.
- Everything runs as `docker compose run --rm dev npm test`. Kiro runs property tests only in the IDE (steering), and the same files run in the container for the Gate.
- No dependency is added.

### Generators and doubles

- `arbRule`, `arbBinding`, `arbCellIndex` (constants, formulas, empties, array ranges), `arbFaultyRule` (faults at random positions), `arbProbeRange` (decimals, negatives, huge counts, load outside range), `arbSheetFunction` (a piecewise table over the input slots giving numbers, errors, text or cannot-test, as data), `arbEventSequence`, `arbFormatCode`, `arbNumber`.
- `FakeScenarioPort`: answers from an `arbSheetFunction`, logs every request, and can reject, fail the engine or return cannot-test at a chosen run, or answer late.
- In-process engine port: spec 1's `FormulaEngine` behind its fake worker host, for Properties 5, 25, 27 and the sample tests [S1]. They use spec 1's built engine code and have not been run.
- Independent oracles are written in the test files and do not import the code under test: the `bigint` decimal formatter, the judge, the validator, the bisection, the reducer model, and the text builder.

### Unit and example tests

- Examples from the requirements: the number examples of Requirement 2, criterion 11; `Sheet1!A2:C20`; the four sentence templates; the three note strings; the Holds sentence with N = 1 and N = 2,001.
- Binding examples for each reason, including an item with two reasons and a range of three bad cells.
- Grid examples: the planted range (200,001 members, 100,000 and 100,001 adjacent), the refund range with and without `loadDerived`, a 0.1 resolution.
- Panel examples: no Check button with no rules, progress text, a Check not started on load, an add while no workbook is loaded refused.
- Scan tests (new): no `Math.random` or `Date.now` in `src/rules` except `wiring/clock.ts`, no storage or download API (`localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`, `caches`, `showSaveFilePicker`, `createObjectURL`) in `src/rules` and the Rules_Panel files, and an import test that `src/rules` (outside `wiring/`) imports only `src/model/**`, `src/engine/lookup/order.ts`, the `SampleId` type from `src/samples/manifest.ts` and itself.
- Planted sweep: WHEN the planted files exist, run every member of the deal grid through the Formula_Engine for both copies, outside any Check. Assert exactly one adjacent Breaking_Pair, 100,000 and 100,001, in the planted copy, and none in the clean copy (Requirement 18, criterion 16). This is a slow test of 200,001 runs per copy, and its run time is not yet known.
- AI-built formulas: the sample generator writes the AI-built sheet's formulas from a committed fixture of the formulas as the AI assistant wrote them. A test reads the bundled file and asserts that every formula cell equals the fixture, and that only input values and the file title differ (Requirement 18, criterion 21).
- Guard test: if a sample file exists in `public/samples/` while its cell placeholder remains, fail.

### Network and privacy tests

- Spec 1's marker-string test, source scan and import graph test apply to the new files without an allow-list change [S1]. Property 31 adds rule-specific markers (format codes, parameters, Breaking_Inputs).
- No allow-list addition is needed. With CR-5, one `safeLog` call site is added in `runCheck` and Property 31 covers it.

### Gate and Browser_Rule_Tests

- The rule tests run in the existing `check_app`, and the Gate and `local-ci/gate.sh` are unchanged (Requirement 20, criteria 1 to 3).
- Browser_Rule_Tests are kept out of the Gate and nothing reports their result: the request-observing test with rule markers, the 100 ms responsiveness check during a long Check, the throughput measurement on a sample, and a full click-through of "Check rules" on a sample with the real workers. They are the four `rules-*.spec.ts` files in `e2e-rules/`, run by their own script `test:e2e-rules` with their own config `playwright.rules.config.ts` (`testDir: 'e2e-rules'`). The gate's `check_app` runs `npm run test:e2e`, which is `playwright test` with `testDir: 'e2e'` in `playwright.config.ts`, so that run never sees them. `e2e-rules/` is also outside the Vitest include, and `check_app` never runs the new script. `local-ci/`, `playwright.config.ts` and the `test:e2e` script are not changed (owner decision 2026-11-25, "Own folder and script"). The Gate does not read any result of them (Requirement 20, criteria 4 and 5). They cannot run until the harness of spec 1 group 25 is built (Chromium is already in the image).

### Limits of the tests

- Oracles that share the `Observed` and grid concepts could share a misunderstanding of the requirements. Oracles are written separately, but by the same author.
- Fake sheet functions are not real workbooks. The sample tests are the only ones that use the invented sheets.
- Nothing here measures throughput, memory or the 100 ms bound.

## Traceability

| Requirement | Design sections | Properties |
| --- | --- | --- |
| 1 Rule kinds | Types and functions, Data Models | Property 7 (1.8). Criteria 1.1 to 1.7 are enforced by the `RuleSpec` type and covered by example tests |
| 2 Sentences and display | Number display, Text forms, Decision R6 | Properties 1, 2, 3, 4, 5, 28 |
| 3 Rules for the workbook | Decision R10, Rules state | Properties 29, 31. Criteria 3.1, 3.2, 3.5, 3.10 are in Property 29 |
| 4 Validate a binding | Decisions R2, R14, `validateBinding` | Properties 6, 7, 8 |
| 5 Bundled rules | Decision R3, bundled table | Property 32. Criterion 5.3 is in Property 31, 5.8 is Decision R3 |
| 6 Starting a check | Decisions R1, R10, Check of one rule | Properties 26, 29, plus panel example tests (6.1, 6.2) |
| 7 Probes | Decision R7, Resolution_Grid, Offsetting runs | Properties 9, 10, 11, 12, 13, 25 |
| 8 Scenario_Run only | Decision R1, Scenarios and requests | Properties 12, 13, 14, 27 |
| 9 Compare values | Decision R8 | Property 15 |
| 10 Direction narrowing | N1, Decision R9 | Properties 16, 17, 18 |
| 11 Other narrowing | N2, N3, Smallness_Order | Properties 18, 19, 20 |
| 12 Statuses | Decision R4, Check of one rule | Properties 8, 21, 22, 23, 24 |
| 13 Broken results | Text forms, `buildRuleView` | Property 28 (13.8 also in Property 15, 13.12 in Property 18) |
| 14 Holds results | Text forms | Properties 22, 28, 30 |
| 15 Stale results and failures | Decisions R1, R10, Error Handling | Property 29 |
| 16 Panel separate | Decision R5, Where the rules check plugs in | Property 30 |
| 17 No model, no network | Decision R12, Architecture | Property 31. Criterion 17.7 is met by code review and by spec 1's request-observing tests (spec 1 criterion 16.11). |
| 18 Samples | Sample rules and the bundled-rule table | Properties 32, 33, 34. The planted sweep test covers 18.16 and the AI-built formulas test covers 18.21 (Testing Strategy). The Property 32 example test covers 18.2 |
| 19 Properties of a check | Check of one rule | Properties 22, 24, 25, 26, 27 (19.3 in 16 and 20, 19.7 in 28) |
| 20 The Gate | Decision R13, Testing Strategy | Scan and guard tests, no property |

### Gaps and open items

- **Requirement 6, criterion 6** (100 ms) cannot be shown by a unit test. It is a Browser_Rule_Test and cannot run until the harness of spec 1 group 25 is built.
- **Requirement 5, criterion 2 and Requirement 4, criteria 6 to 8 and 19** are met once the tasks for CR-1 to CR-3 are built.
- **Requirement 18** facts and Property 34 cannot run until the sample sheets exist. The validation part of Property 32 waits for the sheets.
- **Requirement 17, criterion 4** is met by CR-5.
- **Requirement 20, criteria 4 and 5** are met by omission: there is no Gate code that reads a browser result. A test of that is not planned, since spec 1's gate tests cover the Gate and this spec changes nothing in it.
- **An internal exception** has no status in the requirements. The design uses Not_Run, which the owner approved on 2026-11-23.
- **Pause while a file opens** is not in the requirements. The owner approved it on 2026-11-23.
- `describeRejection` is pure and returns the user text, one plain line per invalid entry, as spec 1's design states. On main, `SampleList` already renders each description and `WorkbookService` already creates the `EngineClient` and exposes `runScenario` (CR-3 and CR-4 verify this). A rejected or partial open keeps the same `LoadedWorkbook` object, because `importRejected` and `partial(m)` leave `current` unchanged.
- Spec 1's `sheetKey` is a private function of `src/engine/planLoad.ts` and is not exported. The rules check uses `name.toLowerCase()` in `cellIndex.ts`, and a test compares it with the `sheetKeys` map (lower-cased sheet name to model sheet name) that `loadWorkbook` in `src/engine/loadWorkbook.ts` returns.
