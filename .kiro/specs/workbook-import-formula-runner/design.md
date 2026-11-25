# Design Document

## Overview

This feature opens a workbook file, .xlsx or .xlsm (a dropped file, a picked file, or a bundled sample), turns it into plain data, loads every sheet into HyperFormula inside a Web Worker, and exposes one call for later features: set values on input cells, recompute, return the values of output cells. It also reports everything Coldspot cannot test or is unsure about, and it never shows a pass.

Two workers carry the heavy work, and the page only coordinates them.

- **Import_Worker**: short-lived, one per opened file. It runs SheetJS (the 0.20.x build from the SheetJS CDN, Decision 11) and produces a `WorkbookModel`. Parsing runs here so a hostile or huge file cannot freeze the page, so the parse can be cancelled by terminating the worker when the 30 second import limit of requirement 3.10 is reached, and so the SheetJS library never runs in the page's global scope.
- **Engine_Worker**: long-lived. It runs the Formula_Engine (HyperFormula 3.5.0, `licenseKey: 'gpl-v3'`), analyzes the workbook for Findings, and answers `Scenario_Run` calls.

### Verification posture

This design was checked against sources, and each claim is labelled in the "Verification log" at the end.

- **Read**: the HyperFormula 3.5.0 package source (npm tarball, `es/` and `commonjs/` builds and typings), the SheetJS `xlsx` 0.18.5 source, the SheetJS installation docs, the Netlify custom headers docs, and the Playwright browsers and Docker docs.
- **Run**: throwaway scripts inside the dev container (`docker compose run --rm dev`, Node 26.13.1, Node image `node:26.13.1-bookworm-slim` on arm64) with packages installed under the container's `/tmp`, nothing added to the repo and nothing installed on the Mac. They exercised HyperFormula directly, read handcrafted `.xlsx` packages with SheetJS 0.18.5 and with the 0.20.3 CDN tarball, and ran Chromium from Playwright 1.64.1 against a local test server. The Verification log lists exactly what each run covered.
- **Run in this revision** (same method: `docker compose run --rm -T dev sh -c '...'`, `npm i hyperformula@3.5.0` in `/tmp/hf`, nothing in the repo, nothing on the Mac): a re-run of the one-cell lookup cases that the orchestrator ran in this session, and small scripts on defined names (formula names, chains, cycles, a diamond, workbook and sheet scope, definitions that do not parse or are refused). The results and their limits are in the Verification log. Nothing was run for the walk code itself, which does not exist yet.
- **Run in the revision for the owner's answers** (same method, `npm i hyperformula@3.5.0` in `/tmp/hf3` inside a `docker compose run --rm -T dev` container, nothing in the repo, nothing on the Mac): defined names that refer to a sheet the workbook does not contain (passed at build time and added after the build), a definition that does not parse, and `VLOOKUP` and `HLOOKUP` over a name that points to one cell and over a chain of two names that ends in one cell. Two scripts ran: the first stopped at a name the engine refuses (`Chain2`; the reason it is refused was not examined), and the second was run again with other names. The results and their limits are in the Verification log.
- **Run by the orchestrator in this session** (not by this agent): the stored-formula check of one-cell lookups, with `VLOOKUP` and `HLOOKUP` over a reference on another sheet, a defined name, `INDEX` and `OFFSET`. It is recorded in Decision 5 and in the Verification log as the orchestrator's run, with its limits.
- **Also run by the orchestrator in this session** (not by this agent, and not re-run by this agent in the revision for the updated requirements): range expressions with `INDEX` and `OFFSET` in a lookup table argument (`/tmp/hf4`), and `OFFSET` and `INDEX` with cell-based arguments (`/tmp/hf6`, and a first run in `/tmp/hf5`). The results and their limits are in Decision 5 and in the Verification log. The revision that recorded these runs ran no command, and neither did the later revision for requirements 8.1, 9.10, 9.12 and 9.14 to 9.16.
- **Run in the revision for requirements 8.1, 9.10, 9.12 and 9.14 to 9.16**: nothing. That revision ran no command. What it adds about the refused-name rule, the scan of definitions for `INDEX` and `OFFSET` calls, and the `sheet N is a TYPE` text is design only, and the code does not exist yet (Verification log, "Not verified").
- **Not done**: no real workbook file written by a spreadsheet program was opened, and no result was compared with any spreadsheet program. The design makes no claim about how any spreadsheet program behaves. SheetJS 0.20.3 was checked only on one handcrafted workbook (see the Verification log), not on the sample workbooks, which do not exist yet, and not inside a Vite build or a browser. Nothing was deployed to Netlify, so the `_headers` behavior rests on the Netlify docs and on the Chromium run, not on a deployed site.

### Scope notes

- Rule authoring, input generation and the ghost display are out of scope. The UI here is a drop zone, a sample list, a workbook summary, and the Findings_Panel.
- The sample workbooks are invented test material. The SEC-plan-based case in `docs/research.md` is not part of this feature's samples.

## Architecture

```mermaid
flowchart LR
  subgraph Page["Page (main thread, React)"]
    UI["UI components"]
    WS["WorkbookService (state reducer)"]
    IC["ImportClient"]
    EC["EngineClient (queue, 10 s timeout, restart)"]
    UI --> WS
    WS --> IC
    WS --> EC
  end
  subgraph IW["Import_Worker (one per file)"]
    ILOCK["lockdown (Disabled_Network_APIs throw)"]
    IMP["importWorkbook: zip directory, SheetJS, toModel"]
    ILOCK --> IMP
  end
  subgraph EW["Engine_Worker"]
    LOCK["lockdown (Disabled_Network_APIs throw)"]
    FE["FormulaEngine facade"]
    HF["HyperFormula (active + candidate)"]
    LOCK --> FE
    FE --> HF
  end
  IC -- "bytes (transferred)" --> IMP
  IMP -- "ImportOutcome" --> IC
  EC -- "load / run" --> FE
  FE -- "LoadOutcome / ScenarioOutcome" --> EC
```

### Load sequence with the previous workbook kept

```mermaid
sequenceDiagram
  participant U as User
  participant S as WorkbookService
  participant I as Import_Worker
  participant E as Engine_Worker
  U->>S: open(file or sample)
  S->>S: validate drop, name, size
  S->>S: start 15 s timer, read the File or fetch the sample into bytes
  alt no bytes in 15 s (3.11, 3.12)
    S->>S: stop waiting, abort the fetch, discard any late bytes
    S-->>U: error naming "reading the file" or "fetching the sample", keep current workbook, no import starts
  else bytes in hand
    S->>I: create the Import_Worker, post bytes (the 30 s import timer starts at this post)
    I-->>S: ImportOutcome (model + notices) or rejection
    S->>S: stop import timer
    alt rejected, or no answer in 30 s (Import_Worker terminated)
      S-->>U: message, keep current workbook
    else imported
      S->>E: load(model, notices)
      E->>E: planLoad, build candidate, analyze
      alt every sheet loads
        E->>E: swap candidate in, destroy old
        E-->>S: loaded(summary, findings)
        S-->>U: show new workbook
      else some sheet cannot load
        E->>E: discard candidate, keep old
        E-->>S: partial(failed sheets)
        S-->>U: Partial_Load_Message, keep current workbook
      else worker error or no answer in 10 s
        S->>S: terminate worker, discard workbook and Findings
        S-->>U: failure message, ask to open file again
      end
    end
  end
```

### Design decisions

Each decision names the options, the choice, and the reason. Decisions 1 to 9 settle points the requirements did not fix. Decisions 10 to 14 are additions this design needed. Decisions 2, 5, 10, 11, 12 and 14 were revised or added after the requirements changed (including the owner's answers to earlier questions) and after the owner decisions of 2026-11-21 (SheetJS build, Netlify hosting) in `docs/decisions.md`.

#### Decision 1: Keeping the previous workbook usable while a new file loads

| Option | What it means | Verdict |
| --- | --- | --- |
| A. Candidate engine in the same worker | The worker holds `active` and builds a `candidate` HyperFormula instance. It swaps only when the load is complete and clean. | **Chosen** |
| B. Undoable load into one instance | Add sheets to the live instance and roll back on failure. | Rejected |
| C. Second worker per load | A fresh worker loads the file, then replaces the old worker. | Rejected |

Reasons for A:

- **Partial load never touches the live workbook.** `planLoad(model)` is a pure function that finds the sheets that cannot load (see Data Models, "Load limits") before anything is built. If any sheet fails, the facade returns `partial` and builds nothing. The old workbook is untouched, which is exactly what 1.6, 3.8 and 3.9 ask for.
- **B is fragile.** HyperFormula named expressions are global to the instance and sheet additions change dependency graphs. A rollback that must restore names, graph state and values is harder to get right than building a second instance. Undo and redo exist in the API, but their coverage of sheet-wide content and named expressions was not examined.
- **C contradicts 13.1 for no benefit.** A worker crash or timeout must discard the loaded workbook under 13.1 and 13.6, so keeping the old worker alive during a load would be extra machinery for a state the requirements say to discard anyway. With one worker, a crash loses the engine state, and "discard everything" is the only consistent behavior.
- **Cost of A**: peak memory holds two engines during a load. At the 10 MB file limit this is acceptable. If allocation fails, the exception becomes an engine fault, which falls under 13.1.

Timeout and restart fit as follows (full state machine in Components, `EngineClient`):

- The client sends one request at a time (a queue). Each request has its own 10 000 ms timer that starts when the message is posted.
- On a worker `error` event, a `messageerror` event, an unexpected `fault` response, or a timeout, the client terminates the worker, rejects every pending request, and reports one `EngineFailure`. The service then discards the workbook and its Findings.
- The next `open` creates a new worker and a new client generation. Nothing is carried over.
- A `partial` or `rejected` outcome is a normal answer. It does not restart the worker.
- A thrown exception inside the worker during `load`, or a failed restore during `run` (7.9, Components, `run` steps), is reported as a `fault`. The client treats it as a worker failure and replaces the worker, because the state of the instances is unknown.

#### Decision 2: Content Security Policy for the page and the worker

Hosting is Netlify, and the Content Security Policy is sent through a `_headers` file (`docs/decisions.md`, 2026-11-21). This replaces the earlier "hosting provider unknown" assumption.

**Facts used** (see the Verification log for what was and was not confirmed):

- **Netlify `_headers` syntax** (Netlify docs, "Custom headers", read in this session): a plain text file named `_headers` in the publish directory. Each path line is followed by indented `Name: value` lines. Lines starting with `#` are comments. Paths may use `*` wildcards, and the docs show `/*` as the rule for all pages. Header names are case-insensitive. Several lines with the same name are joined into one header value. Custom headers apply only to files Netlify serves from its own store, not to proxied content or to function and edge function responses. A `_headers` file in the publish directory is global for all deploys unless the build copies a different file per context. The docs do not mention `worker-src`, CSP, or worker scripts. They describe a file-serving mechanism only, so every statement below about how a browser treats the header comes from the browser run, not from Netlify.
- **A CSP delivered by response header on the worker script is enforced by the worker, and the page's policy does not govern a worker loaded from an `http(s)` URL.** Run in Chromium 156 (Playwright 1.64.1, arm64 Linux, headless shell, non-root user) against a local server: with a header `connect-src 'self'` on the worker script, a cross-origin `fetch` in the worker was blocked and a `securitypolicyviolation` event with `connect-src` fired, for both a classic worker and a module worker. With a page policy `connect-src 'self'` and no header on the worker script, the same `fetch` inside the worker succeeded and the server saw the request, while a `fetch` from the page was blocked. So the policy must be on the worker script response itself. This matches the premise in the task and the CSP specification text, which attaches policies to a Document or a WorkerGlobalScope. Only Chromium was run.
- A worker loaded from a `blob:` or `data:` URL copies the creating document's policies (CSP Level 3, local-scheme inheritance). The specification text read describes this for documents. Browser behavior for workers was not tested.
- One secondary source reports a case where a CSP header on the worker file was not enforced in a browser. The Chromium run above did not reproduce that, but other browsers were not run, so the design still adds a canary test (below) and a lockdown module.
- `worker-src` in the page's policy controls whether the page may start a worker from a given source. It is a page-side check. The worker script's own response header controls what the worker may do. Both come from the same `/*` rule on Netlify, so one policy string serves both roles.

**Chosen mechanism: layered, with one policy source.**

1. **One policy definition.** `src/security/csp.ts` exports `buildPolicy(mode)` and renderers for a header value, a meta `content` value (without the directives a meta tag ignores: `frame-ancestors`, `report-uri`, `sandbox`), and the text of a `_headers` file.
2. **Netlify `_headers` is the primary mechanism, for the page and the worker script.** A Vite plugin emits `dist/_headers` at build time from `buildPolicy('production')`, so the file is not hand-edited and cannot drift from the policy source. The file has one rule, `/*`, with one `Content-Security-Policy` line. A second, more specific rule such as `/assets/*` is not added, because Netlify joins same-name headers from every matching rule into one comma-joined value, which would repeat the policy. The `/*` rule is documented as covering all pages. Whether it also covers the hashed worker script under `/assets/` on a deployed site was not tested, because nothing was deployed. A release check (below) tests it on the real deploy.
3. **Local development.**
   - `vite preview` (production build): `preview.headers` from `buildPolicy('production')`, so a manual look at the production build sees the same policy string. The browser tests do not use `vite preview`, they use the test server of the Testing Strategy that applies the built `_headers` file.
   - `vite dev`: `server.headers` from `buildPolicy('development')`, which allows `'unsafe-inline'` scripts and a websocket to the dev server because the React plugin and HMR need them. The strict policy is only asserted against the production build, never the dev server.
4. **Meta tag in `index.html`** for the page, injected only in production builds, as a second layer if a response header is ever missing. It does not govern the worker.
5. **Worker lockdown (`src/worker/lockdown.ts`)**, imported first by both worker entries, so it applies to the Engine_Worker (`engine.worker.ts`) and to the Import_Worker (`import.worker.ts`) alike (5.6, 16.8). At startup, in the global scope of whichever worker imports it, it disables exactly the Disabled_Network_APIs of the requirements: `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and `importScripts`. Each is replaced with a function or constructor that throws an error. The error is an instance of a small `NetworkDisabledError` class, so the worker host can recognize it and map it to the fault code `network_disabled` without reading its message. The message of that error is a fixed text that holds no Workbook_Data (it names only the disabled API), and it never leaves the worker (Decision 7). Neither worker needs the network, because the Import_Worker receives its bytes by `postMessage` and the page does the only fetch (Decision 14). ES module imports run in order, so the lockdown runs before HyperFormula or SheetJS load.
   - **What the lockdown is not.** It is a behavior of the code and not a runtime check for leaked Workbook_Data. The Coldspot_App adds no alerting, reporting or blocking of its own beyond the throw and the ordinary error handling (5.6, 16.8). The lockdown code adds no handler, no logger and no message of its own. An error from a disabled API goes through the same worker error handling as any other error: the worker host catches it, maps it to a `Fault` of the worker's category (`engine` for the Engine_Worker, `import` for the Import_Worker) with the code `network_disabled` (a new code of this design, added to `FaultCode` and to the Error Handling table), and the page writes through `safeLog` exactly one console record made of that category and code (16.5). The record holds no message text, so it cannot hold Workbook_Data. The Coldspot_App shows the user no text about the call and sends nothing anywhere. If the error ends a load, the user sees only the generic failure message that every fault produces, which names neither the call nor the API. The design makes no other special case for this error.
   - **What it does and does not cover.** It does not stop a hostile dependency that kept its own reference to an API before the lockdown ran, and it does not depend on header support. It makes accidental use in our code fail loudly.
   - **`sendBeacon`.** The design's lockdown list is the five names above and no other. `navigator.sendBeacon` is not part of a worker's global scope (the Beacon API puts it on the window's `navigator`), so the lockdown has nothing to disable there. It stays in the page-side spies of Property 29 and in the source scan, where it applies to page code. This rests on the specification and was not run in a browser here.
   - **Separate from the browser-enforced policy.** The Content_Security_Policy of 16.9 and 16.10 (mechanisms 1 to 3 above) is enforced by the browser on the page and on the worker script response. The lockdown is code that runs inside each worker. They are two separate requirements and neither stands in for the other.
   - **Verification.** Criterion 5.3 and criteria 16.1 to 16.7 are verified by code review and automated tests, as 5.6 and 16.8 state, and a violation is a defect. The lockdown is not that verification. The tests are listed in Testing Strategy, "Network and policy tests".
6. **Fallback if the deployed worker script does not carry the header**: bundle the worker inline (`?worker&inline` in Vite) so it is created from a `blob:` URL and inherits the page's policies, with `worker-src blob:` added. This depends on the inheritance behavior that was not tested in a browser, so it is used only if the release check or the canary test shows the header route fails.

**Production policy** (the exact string is generated, this is the intent):

```text
default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self';
connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none';
base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

- Vite is configured with `build.assetsInlineLimit: 0` so no `data:` images are needed.
- `connect-src 'self'` is the policy's one network allowance: the app's own files and the sample workbooks.
- **Same-origin requests are allowed by the policy.** A request to the app's own origin can still carry data in its URL, and the static host would log it. The policy cannot prevent that. Requirements 16.2 and 16.11 therefore rest on code review and tests: one module (`src/net/fetchSample.ts`) may call `fetch`, it builds URLs only from the fixed sample manifest, and tests observe every request.
- **How criterion 5.3 is verified (5.6).** Requirement 5.6 states that 5.3 (no cell value, formula text or file content sent to any server, log or analytics call) is verified by code review and automated tests, and that a violation is a defect. In this design the automated verification is Property 29, the source scan, the import graph test, the per-worker lockdown tests and the browser request test (Testing Strategy, "Network and policy tests"), together with code review. The worker lockdown (mechanism 5) is a behavior of the code that 5.6 describes, not a runtime leak check and not part of this verification. The Content_Security_Policy above is the separate browser-enforced requirement of 16.9 and 16.10, not part of 5.6.

**How tests check that no request leaves the page** (details in Testing Strategy):

- Unit: policy text assertions (no wildcard, no scheme source, `connect-src` is exactly `'self'`, no `unsafe-eval`, headers file and meta value are derived from the same function).
- Unit: the `_headers` text produced by the build plugin has exactly one path rule, `/*`, with exactly one `Content-Security-Policy` line equal to the production header value, and no other rule that could match the worker script.
- Unit: a source scan fails if network or console APIs appear outside two allowed modules.
- Property 29: spies on `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` and `console` (page side, where `sendBeacon` exists) while a workbook with unique marker strings is imported, loaded and run.
- Lockdown tests, one set for each worker entry (Engine_Worker and Import_Worker): after startup, each of the five Disabled_Network_APIs (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`) throws when called, the message of each thrown error holds no marker string, and when the error is uncaught the console receives exactly one record made only of an error category and the code `network_disabled` (16.5, 5.6), no user-facing text about the call is produced, and no request is recorded. Details under "Network and policy tests".
- Browser (Playwright with Chromium, Decision 13), against the production build served by a small test-only static server in `e2e/` that reads the built `dist/_headers` file and applies its `/*` rule to every response, including the worker script. Reading the real file means the test exercises the artifact that Netlify will receive. It does not emulate Netlify's rule matching beyond a single `/*` rule, so it cannot catch a Netlify-side difference. The test records every request from the page and from the workers, and asserts each is same-origin and on the allowed list. A **canary** inside the same run proves the policy works: the page, and a test-only probe worker served by the same server without the lockdown module, each try to fetch an external URL carrying a marker. Both must be blocked and raise a `securitypolicyviolation`. A second canary serves the probe worker without the header and expects the fetch to succeed, which proves the test can tell the difference. If the worker canary is not blocked, the header route does not govern the worker, and the inline-blob fallback is adopted.
- Release check on the deployed Netlify site (manual, after the first deploy): `curl -sI` the page and the hashed worker script under `/assets/`, and confirm both carry the `Content-Security-Policy` header with the production value. This is the only check of the point the docs leave open (that `/*` covers the worker script path).

#### Decision 3: Present-but-empty argument versus omitted argument

**What the formula text needs.** The classifier must tell `MATCH(x,r,)` (third argument written but empty) from `MATCH(x,r)` (third argument omitted), because 11.11 treats them differently.

**What HyperFormula does** (read and run):

- The parser produces a distinct `EMPTY` AST node for a written-but-empty argument (`parser/Ast`, `ParserWithCaching`), and `FunctionPlugin` tracks it as "syntactically empty".
- Observed results with `A1:A5 = 10, 20, 30, 40, 50` and key 25:

| Formula | HyperFormula result | Meaning |
| --- | --- | --- |
| `MATCH(25,A1:A5)` | 2 | omitted, default type 1, approximate |
| `MATCH(25,A1:A5,)` | #N/A | empty, counts as 0, exact |
| `MATCH(25,A1:A5,D1)` with D1 empty | #N/A | empty cell reference counts as 0 |
| `VLOOKUP(25,A1:B5,2)` | "b" | omitted, default TRUE, approximate |
| `VLOOKUP(25,A1:B5,2,)` | #N/A | empty, exact |
| `VLOOKUP(25,A1:B5,2,D1)` | #N/A | empty cell reference, exact |
| `XLOOKUP(25,A1:A5,B1:B5,"nf",-1)` | "b" | match_mode -1 |
| `XLOOKUP(25,A1:A5,B1:B5,"nf",-1,)` | #VALUE! | empty search_mode counts as 0, invalid mode |
| `XLOOKUP(25,A1:A5,B1:B5,"nf",,)` | #VALUE! | same |

This agrees with 11.11: omitted keeps the default, written-but-empty and empty-cell references count as 0.

**What SheetJS gives.** The formula text is a string. SheetJS does not parse it. A formula such as `MATCH(2,A1:A3,)` is kept with its trailing comma (checked on a handcrafted file with `sheetStubs: true`, on SheetJS 0.18.5 and again on the 0.20.3 CDN tarball, same result). So the omitted/empty distinction survives import, provided the importer keeps the text unchanged. Both builds were checked on one handcrafted workbook only, so the planned build test (Planned tasks) repeats it on the sample workbooks.

**Design.** The engine does not depend on HyperFormula's AST for this. `src/engine/formula/calls.ts` tokenizes the formula text itself and returns, for each function call, a list of **argument slots**: `{ kind: 'empty' }` or `{ kind: 'expression', text }`. "Omitted" means the slot index is past the end of the list. A call `F()` has zero slots. The classifier reads slots, never raw strings.

The value of an `expression` slot is obtained with `calculateFormula('=' + text, sheetId)` at load. A reference to an empty cell returns `null`, which the classifier counts as 0 (11.11). This was checked: `calculateFormula('=D1')` on an empty cell returned `null`. `calculateFormula` evaluates at A1, so argument-less `ROW()` and `COLUMN()` in an argument are first replaced by the numbers of the formula cell (Components, "Lookup analysis", task 16.3). Every analysis that evaluates an argument uses this one origin-aware evaluator: the mark analysis (task 16.1, which reads the third argument of `MATCH` for the empty-text mark of 11.18) as well as the lookup warnings (task 16.3). A `MATCH` copied down to `D2` with third argument `INDEX($H$1:$H$20,ROW(),1)` is read at row 2, so `H2` holding `=""` gives the mark, where an evaluation at A1 would read `H1` and miss it. An argument that evaluates to a matrix of more than one cell reads as an error value, as the engine gives `#VALUE!` for a rectangular lookup mode (owner decision 2026-11-25, "Rectangular lookup modes"); a matrix of one cell reads as that cell.

Parity between the tokenizer and HyperFormula is covered by a recorded test table (the rows above) and Property 3.

#### Decision 4: Formulas returning an empty string, empty cells, and XLOOKUP modes

Observed in HyperFormula 3.5.0:

- A formula `=""` is a text value `""`. `MATCH("",A1:A5,0)` matched the cell holding `=""` but not the truly empty cells. `=A3=""` is true for an empty A3. `COUNTBLANK` counted both.
- An empty lookup key is treated as 0 (`zeroIfEmpty(key)` in `LookupPlugin`).
- A third argument of `MATCH` that references a cell holding `""` returned a match (exact), so HyperFormula coerces `""` to 0 there. A text argument such as `"x"` gives #VALUE!.
- An `XLOOKUP` `search_mode` that references an empty cell, or a cell holding `""`, gave #VALUE! ("Mode not recognized"). A `match_mode` that references an empty cell is treated as 0 and is valid.

**Decisions.**

1. **Lookup range values**: `null` (empty) cells are skipped by the sort check, as 11.14 says. A cell holding `""` is **text**, not empty, and takes part in the ordering as the smallest text. The engine tells them apart by the value from `calculateFormula` (`null` versus `""`).
2. **Argument values**: an empty cell, and a present-but-empty slot, count as the number 0 (11.11). The text `""` is a text value, which is neither of those. Under 11.3 a text value in the `MATCH` third argument means approximate, ascending, and under 11.18 a `MATCH` third argument whose value at load is exactly `""` also gets a Cannot_Test_Mark (reason `matchEmptyText`, Decision 5).
3. **XLOOKUP**: a `search_mode` of 0 (from an empty reference) is neither 2 nor -2, so the call has no sort requirement and gets no Lookup_Warning. HyperFormula returns #VALUE! for the cell, which is reported as an error-value Finding. This follows 11.10 and 11.11 as written, so no requirement change is needed for this case.
4. **A `MATCH` third argument whose value is `""` (11.18)**: in HyperFormula 3.5.0 the call is evaluated as an exact match (observed earlier, see the second bullet list above: a reference to a cell holding `""` returned a match). That is a design note about this engine only. The design makes no claim about any other spreadsheet program. Requirement 11.18 marks the cell as cannot-test with its own reason, so the engine's answer is never shown as a result. 11.3 still classifies the call as approximate (ascending), so the Lookup_Warning appears as well when the range is not sorted ascending and the call has no volatile argument (a volatile argument removes the order check, Components, "Lookup classification"). How the value `""` is detected is in Decision 5, "MATCH with an empty-text match type".

#### Decision 5: Which functions are supported, and how "cannot test" is produced

**Verified against HyperFormula 3.5.0** (`HyperFormula.getRegisteredFunctionNames('enGB')` returned 423 names):

| Used by the requirements | Registered | Note |
| --- | --- | --- |
| VLOOKUP, HLOOKUP, MATCH, XLOOKUP | yes | signatures read in `LookupPlugin` |
| LOOKUP | **no** | `=LOOKUP(...)` gives #NAME? "Function name LOOKUP not recognized" |
| Also checked absent | XMATCH, LET, LAMBDA, INDIRECT, CONCAT, RANK, RANK.EQ | |
| Also checked present | INDEX, OFFSET, FILTER, SORT, SUMIFS, COUNTIFS, IFERROR, IFS, SWITCH, TEXTJOIN, TRUE, FALSE | |
| Registered functions whose result changes between calls | NOW, TODAY, RAND, RANDBETWEEN | A name filter over the 423 names (RAND, NOW, TODAY, UUID, CURRENT, OFFSET, INDIRECT, INFO, CELL) returned these four, OFFSET and the lookup functions, and nothing else. This is the volatile set of 9.9 |

Requirement 9.1 names `LOOKUP` as a function the engine cannot evaluate. The design does not leave that to the registry: the set of supported names is the registered names minus `ALWAYS_UNSUPPORTED = ['LOOKUP']`, so a future HyperFormula release that registers `LOOKUP` does not silently turn the cell into a tested one.

The `gpl-v3` key is resolved to an unrestricted entitlement (`license/licenseResolution`, `LicenseEntitlement`), so no function returns `#LIC!`. The design treats a `#LIC!` value as an engine fault.

**Detection must not rely on the engine's error.** `=IFERROR(LOOKUP(...),0)` evaluates to a number in HyperFormula because `IFERROR` swallows the #NAME?. A check based on the result would call that cell fine. So the mark comes from the formula text:

1. `tokenizeFormula` yields function names. Names are upper-cased and the future-function prefixes that the file format adds (`_xlfn.`, `_xlws.`) are stripped. Names inside string literals and quoted sheet names are never read as functions.
2. The set of supported names is read at runtime from `HyperFormula.getRegisteredFunctionNames('enGB')` minus `ALWAYS_UNSUPPORTED`, not hard coded.
3. Any call whose name is not in the set gives the cell an `unsupportedFunction` reason. Every unsupported name in the formula is collected into that one reason (9.6).
4. The same scan finds the other root reasons listed below, including unsupported functions, unusable names, volatile functions and circular chains reached through defined names (the name expansion step, Components) and `VLOOKUP` or `HLOOKUP` calls whose table argument has one of the three shapes of 9.12 (the table shape step, Components): (a) a one-cell table, which is a reference or range of exactly one cell, a defined name that refers to one cell, or a chain of defined names that ends in one cell; (b) a table argument that contains a call to `INDEX` or `OFFSET` anywhere in it, whatever size the call returns; (c) a defined name used as the table argument or anywhere inside it whose definition, directly or through a chain of names that the Name_Walk follows, contains a call to `INDEX` or `OFFSET`.
5. **Propagation (9.3)** uses the dependency graph. `getCellDependents` works on cells, ranges and named-expression nodes (checked: a node with `sheet: -1` returns its dependents, and a cell's dependents include the names that read it). `propagateMarks(roots, dependentsOf)` (pure, in `src/engine/graph/propagate.ts`) walks breadth first from every cell that has an own reason, in sheet order and then row-major order. When a dependent is reached through ranges or names, it is attributed to the nearest marked **cell** it was reached from, so the message names a real upstream cell. A cell that already has an own reason also receives an `upstream` reason when it depends on a marked cell, because 9.3 does not exempt it.

**Reasons for a Cannot_Test_Mark.** Requirement 9.2 settles the rule: **a cell carries one mark for each reason that applies, so it can carry several marks, and each mark states exactly one plain-words reason.** No reason hides another, and there is no "winning" reason. The `Finding` list holds one `cannotTest` Finding per (cell, reason), and the `CellResult` for such a cell holds the list of every reason. The marks of one cell are always listed in the order 9.2 states, which is the order of the table below. The list order is the only thing the order decides.

| Rank | Reason (`type`) | Requirement | Applies to | Message |
| --- | --- | --- | --- | --- |
| 1 | `unparsable` | 9.7 | a formula HyperFormula cannot parse (`#ERROR!` parse failure, for example structured table references) | `This cell has a formula that Coldspot cannot read, so it cannot be tested.` |
| 2 | `arrayFormula` | 9.8 | an array formula anchor and every cell in its range | `This cell is part of an array formula, which Coldspot does not test, so it cannot be tested.` |
| 3 | `unsupportedFunction` | 9.1, 9.2, 9.6 | a formula calling a function the engine cannot evaluate, `LOOKUP` always | `This cell uses LOOKUP, which Coldspot cannot calculate, so it cannot be tested.` Several: `This cell uses LOOKUP and RANK, which Coldspot cannot calculate, so it cannot be tested.` (three or more: `A, B and C`) |
| 4 | `unsupportedViaName` | 9.13 | a formula that uses a defined name whose definition calls an unsupported function, directly or through a chain of other defined names. One mark per such name that the formula uses | `This cell uses the name Rate, whose definition uses LOOKUP, which Coldspot cannot calculate, so it cannot be tested.` The name the formula uses stands for `Rate`, and every unsupported function the definition reaches stands for `LOOKUP`, once each, A to Z, as `A and B` or `A, B and C` |
| 5 | `externalFile` | 12.4 | a formula with a reference to another file. One mark per distinct file | `This cell refers to the file "Budget.xlsx", which Coldspot does not open, so it cannot be tested.` Base name only. When the link target cannot be resolved the text says "another file" |
| 6 | `unusableName` | 9.10 | a formula using a defined name whose definition is not loaded (9.10): the engine refuses to add the name, or adds it and the stored definition reads back as an error (`=#ERROR!`) because the text does not parse (Components, "load steps"). A definition that the engine adds and whose definition text reads back as text is loaded, including one that refers to a sheet the workbook does not contain, and a loaded name whose value is an error stays loaded (`=Nope!$A$1` reads back as its own text and has the value `#REF!`), so it gets no mark. A name that is not loaded is a refused name. A refused name never loads, so the engine cannot see it as circular: a refused name that is also written in a cycle of names gets this mark (rank 6, 9.10) when the formula uses it directly, gets the rank 8 mark (9.14) when the formula reaches it through a definition, because the Name_Walk attributes every refused name it finds to criterion 14, and never gets the rank 7 mark (9.15). One mark per such name | `This cell uses the name Rate, which Coldspot cannot load, so it cannot be tested.` |
| 7 | `circularName` | 9.15 | a formula using a defined name whose Name_Walk is a Circular_Chain. One mark per such name. A circular name is a loaded name and is not an unusable name (9.10, 9.14): it gets this mark in place of the unusable-name mark of 9.14, and the cell keeps every other mark that the Name_Walk finds in the definitions it visited (a refused name under 9.10 or 9.14, an unsupported function under 9.13, a volatile function under 9.11), listed beside this one. A refused name never gets this mark (9.10, 9.15). It takes the place right after the unusable-name reason in the order of 9.2 | `This cell uses the name Rate, whose chain of names is circular, so it cannot be tested.` |
| 8 | `unusableViaName` | 9.14 | a formula that uses a defined name whose definition uses an unusable name (a refused name), directly or through a chain of other defined names that the Name_Walk follows. The Name_Walk ends its branch at the refused name and never reports it as circular. One mark per such name that the formula uses. A circular name reached through a definition is never listed here, because a circular name is a loaded name | `This cell uses the name Rate, whose definition uses the name Tax, which Coldspot cannot load, so it cannot be tested.` The name the formula uses stands for `Rate`, and every unusable name the definition reaches stands for `Tax`, once each, A to Z, as `A and B` or `A, B and C` |
| 9 | `volatile` | 9.9 | a formula that calls `RAND`, `RANDBETWEEN`, `NOW` or `TODAY` directly | `This cell uses NOW, which gives a different result each time, so it cannot be tested.` with every such function in the formula named in place of `NOW`, A to Z. Two: `NOW and RAND`, three or more: `NOW, RAND and TODAY`, and for two or more the words are `which give a different result each time` |
| 10 | `volatileViaName` | 9.11 | a formula that uses a defined name whose definition calls one of those four functions, directly or through a chain of other defined names. One mark per such name that the formula uses | `This cell uses the name Stamp, whose definition uses NOW, which gives a different result each time, so it cannot be tested.` The name the formula uses stands for `Stamp`, and every such function the definition reaches stands for `NOW`, named and worded as in rank 9 |
| 11 | `matchEmptyText` | 11.18 | a `MATCH` whose third argument is exactly the empty string at load, and that argument has no volatile call, reads no cell with volatile reach and uses no defined name whose definition calls a volatile function (directly or through other names) | `Coldspot's formula engine can't calculate this lookup's empty-text match type, so this cell is not tested.` (the requirement's text, copied exactly) |
| 12 | `oneCellLookup` | 9.12 | a `VLOOKUP` or `HLOOKUP` whose table argument (the second argument of either call) is a reference or range of exactly one cell on any sheet, or a defined name that refers to exactly one cell, or a chain of defined names (followed by the Name_Walk) whose final definition refers to exactly one cell, or contains a call to `INDEX` or `OFFSET` anywhere in the argument (the whole argument, inside a range expression, or nested in another function), whatever size it returns, or a defined name, used as the table argument or anywhere inside it, whose definition contains such a call or whose chain of names ends in a definition that contains one (the Name_Walk scans each definition it visits for the call), and whatever the other arguments are. A chain of names that is a Circular_Chain is not marked here, because 9.15 covers it, and a refused name is not followed, because 9.10 covers it | `Coldspot's formula engine can't calculate this lookup, so this cell is not tested.` |
| 13 | `upstream` | 9.3 | a formula that depends on a cell that carries a mark, in addition to every other mark of the cell | `This cell depends on Sheet1!B4, which cannot be tested, so it cannot be tested either.` |

**Messages of the `errorValue` and `circularReference` Findings (10.7, 10.8).** These two Findings are not Cannot_Test_Marks, so they have no rank. Their texts are pinned here and in 10.7 and 10.8, in the same plain words as the table above: no spreadsheet program is named, no one is blamed, and there is no dash. These checks apply to the fixed words of each text. The cell names in a `circularReference` message are workbook text and appear exactly as the workbook has them, so a sheet named `Excel` gives `Excel!A1`.

`errorValue`, one template with the code and an explanation of it: `This cell shows CODE, which means EXPLANATION.` For example: `This cell shows #DIV/0!, which means this cell or a cell it depends on has a division by zero error.`

**Which form, and why.** The analysis (step 3) reports every unmarked formula cell whose value is an error and that is not a member of a cycle (10.1, 10.3), and Coldspot uses only the error type of each cell. The engine may give more, such as the address where an error started, which Coldspot does not use. The error type does not say whether the error started in that cell, came from a cell it reads, or is a constant that the workbook holds: with `A1 = 1/0` and `B1 = A1`, both cells hold `#DIV/0!` and both are reported, and with `A1` holding `#DIV/0!` as an imported constant and `B1 = A1`, only `B1` is reported, because `A1` is not a formula cell (10.1). Two forms of text would need that information, so the design chose one form for every cell, in which each explanation is true whatever the source of the code ("depends on" includes cells reached through other cells). Where an explanation could not be made true for every source of a code, it describes what the code means and gives a cause only after "such as" or "for example". The one-form option is simpler and cannot say something false. The cost is that the text does not say which cell starts the error.

| `code` | EXPLANATION (the words after "which means") |
| --- | --- |
| `#NULL!` | `this cell or a cell it depends on has a null error, such as asking for the cells that two ranges have in common when they have none` |
| `#DIV/0!` | `this cell or a cell it depends on has a division by zero error` |
| `#VALUE!` | `this cell or a cell it depends on has a value error, such as text where a number is needed` |
| `#REF!` | `this cell or a cell it depends on has a reference error, such as a reference to a cell that does not exist` |
| `#NAME?` | `this cell or a cell it depends on has a name error, such as a name that is not defined` |
| `#NUM!` | `this cell or a cell it depends on has a number error, such as a number that a calculation cannot accept or a calculation that does not reach a result` |
| `#N/A` | `a value is not available in this cell or in a cell it depends on, for example because a search found nothing` |
| `#SPILL!` | `this cell or a cell it depends on has a spill error, such as a result that does not fit in the cells around it` |
| `#ERROR!` | `this cell or a cell it depends on could not be calculated` |
| `#CYCLE!` | `this cell or a cell it depends on has a cycle error, such as a formula that uses its own result, directly or through other cells` |

- **One template with a table, not one sentence per code.** The frame is the same for all ten codes, so a table keeps the ten explanations short and next to each other for the owner to read, and the builder is one function over a `Record<ErrorCode, string>`. TypeScript then fails the build when a code is added to `ErrorCode` without an explanation, which ten separate sentences would not. The unit test still asserts the full text of each code.
- **Each explanation names a cause only after "such as" or "for example".** A code has several sources, so the explanation says what the code means (a division by zero error) and gives a cause as an example. `#VALUE!` also comes from a value of the right type that the call does not allow (for example `0` as the `XLOOKUP` search mode, Decision 4, item 3). `#REF!` also comes from a column number past the end of a lookup range even when that column exists on the sheet. `#NAME?` also comes from a reference past the sheet's row or column limit, such as `=SUM(1048577:1048577)`. `#NUM!` also comes from a calculation that does not reach a result, such as `RATE` running out of iterations with valid inputs. `#N/A` also comes from `NA()`, which searches for nothing. `#NULL!` concerns a request for the cells two ranges share, because two disjoint ranges are valid arguments to `SUM`. Any code in `ErrorLiteral` except `#NULL!` and `#GETTING_DATA`, which the engine loads as text, can also come from an error value that the workbook holds as a constant (10.1). These are the cases the reviews listed. The texts were not run against the engine for each case: the table pins words, not engine behavior.
- `#ERROR!` is the engine's parse-failure code. A cell with a formula that cannot be read already carries the `unparsable` mark (9.7), and a marked cell has no `errorValue` Finding (10.6), so this row is the fallback for an unmarked cell that still shows the code. It makes no claim about the cause.
- `#CYCLE!` appears in an `errorValue` Finding for an unmarked cell that depends on a cycle without being in it and shows that code (analysis step 4), whether the cycle has one cell that refers to itself or several, and for an unmarked cell whose formula is the error literal `=#CYCLE!` (10.1). A dependent that shows another code (`=IFERROR(A1,NA())` shows `#N/A`) gets that code, and a dependent whose value is not an error (`=IFERROR(A1,0)`) gets no `errorValue` Finding. The text names a cycle only after "such as" or "for example" and does not claim that this cell depends on one, because HyperFormula also accepts the formula `=#CYCLE!` as an error literal, which has no precedents and lies in no cycle and still gets an `errorValue` Finding under 10.1. The wording is true for a dependent of a cycle of one cell or of several. The cells of the cycle itself are reported by the `circularReference` Finding below and by no `errorValue` Finding (10.3), whether or not they carry a mark.

`circularReference`: the cells are listed once each, each as `Sheet!Address` as in the `upstream` message, with the sheet name written exactly as the workbook has it. The order is the order of the sheets in the workbook, which is the **tab order** (the index of the sheet in `model.sheets`), and then by row number and by column number within a sheet (the order of Finding sorting, step 6). It is not the engine's sheet id: the engine numbers sheets in object key order, which puts integer-like names first (load step 3), so a workbook with `Ops' Q1` before `2026` has `2026` as engine sheet 0. The sort reads the model index, and rows and columns compare as numbers, so row 10 comes after row 9. The first cell in that order is the first one listed. `findCycles` returns its groups in no useful order, so the analysis sorts the cells before it builds the message and the `cells` field of the Finding. The list is written with `listNames`: `A and B`, or `A, B and C` for three or more. Every cell is named whatever the size of the cycle (10.3), so the message is not cut short.

| Cells in the group | Message |
| --- | --- |
| one (a cell that refers to itself) | `Sheet1!B4 refers to itself. Change its formula so that it no longer uses its own result.` |
| two or more | `These cells refer to each other in a circle: Sheet1!B4, Sheet1!C4 and Sheet1!D4. Change their formulas until none of these cells uses its own result, directly or through the others.` |

The second sentence says what the user can do. The one-cell text names the cell once and has no list. A group from `findCycles` is a strongly connected component, so it can hold several loops, for example `A1` and `B1` that each contain `=A1+B1` (each refers to itself, and they refer to each other). Changing one formula may not break every loop, so the advice states the goal for the whole group ("until none of these cells uses its own result") and does not say that one change is enough. It stays true for a group of two cells with one loop. A cell that only reads a one-cell self-reference is not in the group, and its `#CYCLE!` text (above) does not say that cells refer to each other.

**Notes on the 13-row Cannot_Test_Mark table (rows 1 to 13 above):**

- **The order is the requirement's.** Requirement 9.2 states it, and the table follows it: unreadable formula (9.7), array formula (9.8), unsupported function used directly (9.1), unsupported function through a defined name (9.13), link to another file (12.4), unusable defined name (9.10), defined name whose chain of names is circular (9.15, not an unusable name, listed right after the unusable names), unusable name through a defined name (9.14), volatile function used directly (9.9), volatile function through a defined name (9.11), empty-string match type (11.18), `VLOOKUP` or `HLOOKUP` over a table that 9.12 marks, dependency on a marked cell (9.3). The design does not choose it. `CANNOT_TEST_RANK` in Data Models holds the ranks.
- **Several marks from one reason.** The reasons that name a defined name or a file give one mark for each name or file: ranks 4, 5, 6, 7, 8 and 10. Those marks are sorted A to Z by the name they name, without regard to letter case, as 9.2 and 12.4 say. `compareReasons` compares the lower-cased names by code unit, so the order does not depend on the browser's locale. The two name reasons of ranks 6 and 7 are separate ranks, so every `unusableName` mark is listed before every `circularName` mark. A refused name never loads, so the engine cannot see it as circular: a refused name that is also written in a cycle of names gets the 9.10 mark when the formula uses it directly, gets the 9.14 mark (on the used name) when it is reached through a definition, and never gets the 9.15 mark. A circular name is always a loaded name, so it is never listed in a 9.14 mark.
- **Several functions or names inside one mark.** The unsupported-function reason (rank 3), the direct volatile reason (rank 9), and the name reasons (ranks 4, 8, 10) list every function or name once each, A to Z. The unsupported-function and direct volatile reasons list every function of the formula in one mark (9.6, 9.9). A formula that uses both kinds gets two marks, one for each reason.
- **Message wording for several functions.** 9.9 settles it: two functions read `A and B`, three or more read `A, B and C`, and the verb is `give` for two or more and `gives` for one. 9.11 uses the same rule for the verb. 9.13 and 9.14 use the `A and B` and `A, B and C` list with no verb change. A pure `listNames` helper builds the list and a pure `volatileMessage` builds the sentence, so all messages share one tested implementation.
- **INDIRECT and OFFSET.** `INDIRECT` is not registered in HyperFormula 3.5.0 (checked absent, see the table above), so a call to it is already an `unsupportedFunction` mark and never a `volatile` one. `OFFSET` is registered, is not one of the four functions of 9.9, and is not marked, because 9.9 says it gives the same result for the same inputs. A call to `OFFSET` (or `INDEX`) anywhere in the table argument of a `VLOOKUP` or `HLOOKUP` is marked under 9.12, which is a separate reason.
- **Unusable name vs workbook-defined `TRUE` or `FALSE`.** A workbook definition of `TRUE` or `FALSE` that Decision 6 skips is not an unusable name (9.10), and only produces a `nameConflict` Finding.
- **Unsupported function, unusable name or volatile function inside a defined name's expression.** These are now covered (9.13, 9.14, 9.11), by the name expansion step, also when the formula wraps the name in `IFERROR`. The scan of the formula text itself still reads only the formula's own calls (ranks 3 and 9).
- **A cell in an array range has no formula text of its own** (SheetJS gives the cached value only, Decision 9). Its `arrayFormula` reason comes from the anchor's `arrayRange` in the model, and for a spill with no `arrayRange` from the engine through the `holdsArrayFormula` query, not from a HyperFormula formula text. Dependents of such a cell receive an `upstream` reason through the dependency graph, which works on empty cells.

**MATCH with an empty-text match type (11.18).** During analysis the facade gets the value of the third argument slot of every `MATCH` call from `calculateFormula('=' + text, sheetId)`, as for any lookup argument. The reason `matchEmptyText` is attached exactly when that value is a text value of length zero. A reference to an empty cell returns `null` and a present-but-empty slot has no expression, so neither triggers it (both count as 0 under 11.11). A third argument written as `""` triggers it. A reference to a cell that holds `=""` also triggers it, because the value at load is `""`. Exception (PR #29 review round 4, should fix "volatile MATCH mode"): a third argument that contains a call to `RAND`, `RANDBETWEEN`, `NOW` or `TODAY` is not evaluated for the mark, so the draw is skipped and the cell gets the `volatile` reason and no `matchEmptyText` reason, even when the expression always gives empty text at load (`MATCH(2,A1:A3,IF(RAND()<1,"",0))`). A volatile lookup key next to a literal `""` mode (`MATCH(RAND(),A1:A3,"")`) still gets `matchEmptyText`, because the mode is not volatile. A third argument that reads a cell with volatile reach (Components, "Volatile reach") is not evaluated for the mark either, so the cell gets no `matchEmptyText` reason (`MATCH(2,A1:A3,H1)` with `H1 = IF(RAND()<0.5,"",0)` gets `upstream` naming `H1` only, owner decision 2026-11-25, "Lookup arguments that read volatile cells"). A third argument that uses a defined name whose definition calls `RAND`, `RANDBETWEEN`, `NOW` or `TODAY`, directly or through the names its definition uses (the same walk as the `volatileViaName` reason, with names inside a definition resolved at workbook scope), is not evaluated for the mark either. With a name `M` defined as `IF(RAND()<0.5,"",0)`, `A1:A3 = 1, 2, 3` and `B1 = MATCH(2,A1:A3,M)`, `B1` carries `volatileViaName` naming `M` and no `matchEmptyText` mark, the same on every fresh load (7.4; owner decision 2026-11-25, "Lookup arguments that use volatile names"). The lookup classification is separate (Components, "Lookup classification"): a call without a volatile argument, such as `MATCH(2,A1:A3,"")`, is also classified approximate and ascending, so a Lookup_Warning appears too when the range is not sorted ascending. `MATCH(RAND(),A1:A3,"")` gets no Lookup_Warning, because a volatile argument removes the order check (owner decision 2026-11-25, "Volatile lookup arguments"), and it keeps the `matchEmptyText` mark.

**Defined names (9.10, 9.11, 9.13 to 9.17).** The scan does not stop at the formula text. For every defined name that a formula uses, the name expansion step (Components, "Name expansion") walks the name's definition and the definitions of the names that definition uses, with cycle protection, and reports which unsupported functions, unusable names and volatile functions it reaches, and whether the walk reached a name already on its path. The five name reasons (ranks 4, 6 `unusableName`, 7 `circularName`, 8, 10) come from that one walk, with the check of circular names described in Components, "Name expansion". A walk is circular only when it reaches a name that is already on its own path (9.15). A shared name that the walk reaches a second time by a different path (a diamond) is not circular, and a used name whose walk leads into a cycle gets the circular mark too, whether or not it is part of the cycle. A circular chain is reported with the `circularName` reason (9.15), which replaces the unusable-name mark for that name and sits beside every other mark that the walk finds in the definitions it visited (a refused name, an unsupported function, a volatile function). A circular name is not an unusable name, so a circular name reached through a definition is never listed in an `unusableViaName` mark (9.14). The walk ends that branch at the repeated name and continues through every definition it has not yet visited, so the unsupported, volatile and unusable results still include everything found in the definitions it visited (9.16). A refused name ends its branch in the same way, but it is never reported as circular, because it never loads and the engine cannot see it as circular (9.10, 9.15): used directly it gives the 9.10 mark, reached through a definition it is listed in a 9.14 mark, and its own definition is not followed. The same walk scans each definition it visits for a call to `INDEX` or `OFFSET`, which the table shape step uses for 9.12 (Components, "Table shape"). The walk keeps two sets, the definitions on the current path and the definitions already finished, and the difference between them is what separates a cycle from a diamond (Components, "Name expansion"). Names inside a definition resolve by the engine's own scope rules (9.17): a workbook-scope definition cannot see a sheet-scoped name, a definition that does not parse is accepted and its definition text reads back as an error, and some names are refused. Those three behaviors were observed in HyperFormula 3.5.0 in the earlier defined-name check (Verification log, "defined-name checks"). A name that refers to a cell (`Sheet1!$A$1`) contains no function call, so a volatile function in that cell reaches the formula through the dependency graph and gives an `upstream` mark, not a name mark. What was and was not checked against HyperFormula 3.5.0 (scopes, chains, cycles, definitions that do not parse) is in the Components section and the Verification log.

**One-cell VLOOKUP and HLOOKUP (9.12).** The mark applies only to a `VLOOKUP` or `HLOOKUP` whose table argument is, as 9.12 states, (a) a reference or range of exactly one cell, with or without dollar signs and on any sheet, (b) a defined name that refers to exactly one cell, or a chain of defined names, followed by the Name_Walk, whose final definition refers to exactly one cell, or (c) an argument that contains a call to `INDEX` or a call to `OFFSET` anywhere in it (as the whole argument, inside a range expression such as `A1:INDEX(A1:A5,3)` or `INDEX(A:A,1):INDEX(A:A,5)`, or nested inside another function), whatever size of result the call returns, or (d) a defined name, used as the table argument or anywhere inside it, whose definition contains a call to `INDEX` or `OFFSET`, directly or through a chain of other defined names that the Name_Walk follows (each definition it visits is scanned for such a call, at any depth, like the argument itself). A chain of names that is a Circular_Chain is not marked under 9.12, because 9.15 covers it, and a refused name is not followed, because 9.10 covers it. The table is the second argument of both `VLOOKUP` and `HLOOKUP`. The shape is read from the argument text, not from values, because `calculateFormula` returns a plain scalar for a one-cell range, a one-cell reference, a name that points to one cell, and a one-cell `INDEX` or `OFFSET` result alike (observed). The reading is a pure function (Components, "Table shape"). The check results, as run:

- **Stored-formula check, run by the orchestrator in this session** (not by this agent; HyperFormula 3.5.0 installed with `npm i hyperformula@3.5.0` in `/tmp/hf2` inside a `docker compose run --rm -T dev` container). The sheet `Sheet1` held `A1:C3 = [[1,2,3],[4,5,6],[7,8,9]]`, a sheet `Data` held `[[1,2,3]]`, and a named expression `OneCell` was `=Sheet1!$A$1:$A$1`. The workbook was built with `HyperFormula.buildFromSheets` and `licenseKey: 'gpl-v3'`, the formulas were stored in cells of column E, and the values were read with `getCellValue`. `VLOOKUP` and `HLOOKUP` over `A1:A1` returned `#VALUE!` in exact and in approximate mode, and also over `$A$1:$A$1`, over `Data!A1:A1`, over the name `OneCell`, over `INDEX(A1:C3,1,1)` and over `OFFSET(A1,0,0,1,1)`. Over `OFFSET(A1,0,0,1,2)`, `OFFSET(A1,0,0,3,1)` and `OFFSET(A1,0,0,1,3)` they returned values (2, 1, 1). Over `INDEX(A1:C3,0,1)` (a column) and `INDEX(A1:C3,1,0)` (a row), `VLOOKUP` and `HLOOKUP` returned `#VALUE!` even though the result has several cells. `MATCH` over `A1:A1` with 0, 1 and -1, and over `A1` with 0, and `XLOOKUP` over `A1:A1` and over single references, in default mode, with match_mode 1 and -1, and with search_mode 2 and -2, returned 1 and are not marked. `XLOOKUP(5,A1:A1,A1:A1,"none")` returned `"none"` and `MATCH(5,A1:A1,0)` returned `#N/A`. Controls over several cells returned values: `VLOOKUP` over `A1:B1` gave 2 and over `A1:A3` gave 1, `HLOOKUP` over `A1:C1` and over `A1:A3` gave 1, and `MATCH` and `XLOOKUP` over `A1:A3` gave 1. `getCellFormula` read each formula back as stored. The stored-formula results match the earlier `calculateFormula` results below, and a one-cell table can come from a reference on any sheet, absolute or relative, or from a defined name.
- **One-cell lookups check, run by the orchestrator earlier in this session** (HyperFormula 3.5.0 installed with `npm i hyperformula@3.5.0` in `/tmp/hf` inside a `docker compose run --rm -T dev` container; each case evaluated with `hf.calculateFormula(formula, 0)` on a sheet `[[1,2,3],[0,0,0],[0,0,0]]` built with `buildFromArray` and `licenseKey: 'gpl-v3'`): `VLOOKUP(1,A1:A1,1,0)`, `HLOOKUP(1,A1:A1,1,0)`, and the same two with match type 1, all return `#VALUE!`. `MATCH(1,A1:A1,0|1|-1)` and `MATCH(1,A1,0|1)` return 1. `XLOOKUP(1,A1:A1,A1:A1)`, `XLOOKUP(1,A1,A1)`, `XLOOKUP(1,A1:A1,A1:A1,"none",1|-1)` and the same with search_mode 2 and -2 all return 1. `XLOOKUP(5,A1:A1,A1:A1,"none")` returns `"none"`, and `MATCH(5,A1:A1,0)` returns `#N/A`. Controls over several cells return values: `VLOOKUP(1,A1:B1,2,0)` 2, `VLOOKUP(1,A1:A3,1,0)` 1, `HLOOKUP(1,A1:C1,1,0)` 1, `HLOOKUP(1,A1:A3,1,0)` 1, `MATCH(1,A1:A3,0)` 1, `XLOOKUP(1,A1:A3,A1:A3)` 1. This agent re-ran the same cases the same way and got the same results (Verification log).
- **Chain of names, run by this agent** (`/tmp/hf3`, same container method, `Good` = `=Sheet1!$A$1`, `ChainB` = `=Sheet1!$A$1`, `ChainA` = `=ChainB`, formulas stored in cells): `VLOOKUP(1,Good,1,0)`, `VLOOKUP(1,ChainA,1,0)`, `VLOOKUP(1,ChainB,1,0)` and `HLOOKUP(1,ChainA,1,0)` all returned `#VALUE!`, and `VLOOKUP(1,Sheet1!A1:B2,2,0)` returned 2. So a chain of names that ends in one cell fails in the engine in this one case. 9.12 now marks such a chain, so the design and the requirement agree.
- **Conclusion:** only `VLOOKUP` and `HLOOKUP` over a one-cell table return `#VALUE!`, so only they are marked for a table of one cell. `MATCH` and `XLOOKUP` are not.
- **Range expressions with `INDEX` or `OFFSET`, run by the orchestrator in this session** (not by this agent; HyperFormula 3.5.0 installed with `npm i hyperformula@3.5.0` in `/tmp/hf4` inside a `docker compose run --rm -T dev` container; a sheet with `A1:A5` = 1 to 5, formulas stored in column E through `buildFromSheets`, read with `getCellValue` and `getCellFormula`). `VLOOKUP` and `HLOOKUP` over `INDEX(A:A,1):INDEX(A:A,5)` and over `INDEX(A:A,1):INDEX(A:A,1)` (and `SUM` over the same two range expressions) are parsing errors in the engine ("Expecting token of type RParen but found ':'"), in exact and in approximate mode. `A1:INDEX(A1:A5,3)` and `A1:INDEX(A1:A5,1)` are parsing errors ("Expecting: one of these possible Token sequences: [CellReference] [OffsetProcedureName]"). `OFFSET(A1,0,0,3,1):A5` is a parsing error ("Range offset not allowed here"). `A1:OFFSET(A1,2,0)` is accepted, and `getCellFormula` reads it back as `=VLOOKUP(3,A1:A3,1,0)` with value 3. `A1:OFFSET(A1,0,0)` reads back with `A1:A1` and gives `#VALUE!`. Controls: `VLOOKUP(3,A1:A5,1,0)` and `VLOOKUP(3,A:A,1,0)` give 3, `HLOOKUP(3,A1:A5,1,0)` gives `#N/A`, and `VLOOKUP(1,A1:A1,1,0)` gives `#VALUE!`. Limits: only these shapes were run, and nothing was compared with any other program. Consequences for the design: (a) the range-expression forms that the engine cannot parse also carry the 9.7 mark, so such a cell carries both the 9.7 mark and the 9.12 mark (several marks per cell, 9.2), and the shape reader works on the formula text, so it does not need the engine's own parse result. (b) The engine folds a static `OFFSET` range endpoint into a plain range and changes the formula text that it reads back (`A1:OFFSET(A1,2,0)` came back as `A1:A3`). This is one more reason that the model keeps the formula text from the file (4.1, 4.2) and that the design never reads formula text back from the engine for display or comparison (Components, "Passing formulas to HyperFormula").
- **The design marks every `INDEX` and `OFFSET` table argument.** 9.12 marks a call to `INDEX` or `OFFSET` anywhere in the table argument, whatever its size. `OFFSET` with a table of several cells worked in the orchestrator's first run (values 2, 1, 1), and `INDEX(A1:C3,0,1)` and `INDEX(A1:C3,1,0)` failed with several cells. For `OFFSET` this is more cautious than HyperFormula 3.5.0 requires (see the bullets below). It is kept because the shape reader works on the formula text and does not evaluate anything, and because a later engine version may accept cell references in the size or offset arguments of `OFFSET`, in which case the size of a result could follow input cells.
- **What this engine does with `OFFSET` size and offset arguments, run by the orchestrator in this session** (not by this agent; HyperFormula 3.5.0 installed with `npm i hyperformula@3.5.0` in `/tmp/hf6` inside a `docker compose run --rm -T dev` container; a sheet with data `A1:A5` and `C1` = 3, `C2` = 0, formulas stored in cells through `buildFromSheets`, read with `getCellValue`). `=SUM(OFFSET(A1,0,0,3,1))` gave 6 and `=VLOOKUP(1,OFFSET(A1,0,0,3,1),1,0)` gave 1. With a cell reference in a size or offset argument the engine reports a parsing error: `=VLOOKUP(1,OFFSET(A1,0,0,C1,1),1,0)`, `=SUM(OFFSET(A1,0,0,C1,1))` and `=SUM(OFFSET(A1,0,0,C1+0,1))` ("Fourth argument to OFFSET is not a static number"), `=SUM(OFFSET(A1,C2,0,2,1))` and `=VLOOKUP(1,OFFSET(A1,C2,0,1,1),1,0)` ("Second argument ... is not a static number"), and `=VLOOKUP(1,OFFSET(A1,0,C2,3,1),1,0)` ("Third argument ... is not a static number"). A first run in `/tmp/hf5`, also by the orchestrator, used `setCellContents` on `C1` and showed the same parsing errors before and after the change. Limits: only these formulas were run, the `/tmp/hf5` run is known only from the orchestrator's report of it, and nothing was compared with any other program.
- **What the runs show, stated plainly.** In HyperFormula 3.5.0 a cell reference in a size or offset argument of `OFFSET` is a parsing error, so a cell whose `OFFSET` takes a cell reference carries the unreadable-formula mark (9.7), and a static `OFFSET` is read as a fixed range. A scenario run therefore cannot change the size of an `OFFSET` result in this engine version, in the argument shapes that were run (a cell reference, a cell reference plus a number, and a static number). Limit: arguments built from a function call or a defined name were not run, and nothing was compared with any other program.
- **`INDEX` with cell-based index arguments, run by the orchestrator in the same `/tmp/hf6` session.** The engine reads them: `=VLOOKUP(1,INDEX(A1:A5,C1),1,0)` gave `#VALUE!` with `C1` = 3, and `=VLOOKUP(1,INDEX(A1:C5,0,C2),1,0)` gave `#VALUE!` with the message "Argument cannot be less than 1" with `C2` = 0. So the engine reads `INDEX` with cell-based arguments, the size of an `INDEX` result can follow input cells during a run, and marking every `INDEX` table is closer to what was observed.
- **Limits:** only the argument shapes listed were run. `XMATCH` and `LOOKUP` are unsupported, so they were not run. Nothing was compared with any other spreadsheet program. `HLOOKUP` over a one-row table with an index beyond the width was not run. The message of 9.12 claims nothing about any other program, and the design makes no such claim.
- **Not marked by 9.12:** an expression in parentheses, a union, any other computed table argument that is not one cell and contains no `INDEX` or `OFFSET` call (for example `IF(x,A1,B1)`), a defined name whose definitions on its Name_Walk hold no `INDEX` or `OFFSET` call and do not end in one cell (for example a name for `Sheet1!$A$1:$B$2`, for `7`, or for `Rate*2`), a chain of names that is a Circular_Chain (9.15 covers it), and a refused name (9.10 covers it, and the walk does not follow it). A `VLOOKUP` or `HLOOKUP` over one of them is not marked and shows `#VALUE!` as an error-value Finding when the engine fails on it. A call to `INDEX` or `OFFSET` anywhere in the argument text, including inside a range expression or nested in another function, is marked (9.12). So is a defined name, used as the table argument or anywhere inside it, whose definition contains such a call, directly or through a chain of names. The scan of a definition is the same scan as for the argument, on the stored definition text. Nothing was run for a name defined as an `INDEX` or `OFFSET` call, so what HyperFormula 3.5.0 returns for such a table is not recorded here.
- With the mark attached, 10.6 applies: the `#VALUE!` HyperFormula returns is not reported as an error-value Finding, and a scenario output on the cell returns a cannot-test result. A table of one cell is sorted, so no Lookup_Warning arises from it.

**Where a mark and a lookup warning meet (11.1, 11.4, 11.18).** A cell can carry both kinds of Finding and nothing merges them. `LOOKUP` cells always carry the `unsupportedFunction` mark, and also a Lookup_Warning when the lookup range is not sorted ascending. The lookup range is judged on the values the engine produced at load, even when the cell with the call carries a mark. If a range value is itself an error because it depends on a marked cell, the range counts as not sorted (11.16). The Findings_Panel lists the cell once under "cannot test" (one row per reason) and once under "lookup warning". Each row shows the cell, formula and its own message (Components, "UI components").

#### Decision 6: Bare TRUE and FALSE

**Problem confirmed.** In HyperFormula 3.5.0, `=TRUE` and `=IF(TRUE,1,2)` give #NAME? "Named expression TRUE not recognized". `=VLOOKUP(25,A1:B3,2,FALSE)` also fails. Only `TRUE()` works.

**Choice: global named expressions defined at build time.** `buildFromSheets(sheets, config, namedExpressions)` receives `{ name: 'TRUE', expression: true }` and `{ name: 'FALSE', expression: false }`.

Checked: with these names, `=TRUE`, `=false` (any case), `=IF(TRUE,1,2)`, `=AND(TRUE,FALSE)`, `=MATCH(20,A1:A3,FALSE)` and `=VLOOKUP(20,A1:B3,2,false)` all evaluate correctly, and `isItPossibleToAddNamedExpression('TRUE', true)` is true.

**Alternative rejected: rewriting formula text** (`TRUE` to `TRUE()`). It needs a tokenizer to skip strings and sheet names, and it changes the text handed to the engine, which makes 4.5 harder to check.

**Workbook definitions.**

- Workbook-defined names equal to `TRUE` or `FALSE`, in any letter case and any scope (global or one sheet), are **not loaded**. A sheet-scoped name would otherwise shadow the global one (HyperFormula allows adding a scoped `TRUE`).
- Each skipped definition yields one `nameConflict` Finding with the name and its scope.
- This satisfies 6.3 in effect: loading completes, and the built-in meaning applies to every formula. The workbook's definition never enters the engine, so there is no moment after loading at which a replacement happens.
- **Guarantee at load completion (6.3).** 6.3 says that once loading completes, every cell that depends on the name, directly or through other cells, holds the value that the built-in definition gives and no value computed from the workbook's definition exists. In this design that holds by construction: the engine never holds the workbook's definition, so no cell is ever computed from it, and each cell that depends on `TRUE` or `FALSE` is computed from the built-in definition when the engine is built (Decision 6 passes the two built-in names at build time). No recalculation step runs after loading, because there is no replaced definition to recalculate from. If a later change used a replace route such as `changeNamedExpression`, that change would have to recalculate the dependents before loading reports success. This design does not use that route. The guarantee is observable in the values at load completion, and Property 8 and an example test (Testing Strategy) check those values against the same workbook without the definitions. The test workbooks use deterministic dependents only: no `RAND`, `RANDBETWEEN`, `NOW`, `TODAY` or other volatile function, because a volatile dependent can differ between two loads with the override working correctly. Both tests exist: Property 8 and the 6.3 example are in `src/engine/workbookBooleanNames.property.test.ts`.
- Checked: HyperFormula can also replace an existing `TRUE` with `changeNamedExpression`, so the skip route and the replace route both work. Skipping is simpler and covers scoped names.

#### Decision 7: Worker protocol

Defined in Components under "Protocol". Summary of the choices:

- Requests carry a numeric `id` from a per-client counter. Responses echo it. A response with an unknown `id` is dropped, and a worker that has been terminated can no longer deliver anything because its listeners are removed.
- In a valid message, only structured-clone-safe types cross the boundary: plain objects, arrays, strings, finite numbers, booleans, `null`. No class instances, `Map`, `Set`, `undefined`-valued keys, or error objects. The one exception is `ImportRequest.bytes`, the file buffer, an `ArrayBuffer` posted as a transfer (see Protocol); the rest of that message is plain data. A `run` request carrying an invalid input (`NaN`, an infinity, an explicit `undefined` sheet value) still crosses by structured clone and reaches worker validation, which answers with its rejection.
- `Run_Duration` is measured inside the Engine_Worker with `performance.now()`.
- Library error text never crosses the boundary or reaches the UI or console. It can contain cell content. Faults carry only a category and a code.

#### Decision 8: Module layout

Defined in Components under "Module layout". The principle: everything that is not React or a browser API is a pure function that tests can run in Node, and each third-party library is imported by exactly one adapter file (`hyperformulaAdapter.ts`, `sheetjsAdapter.ts`).

#### Decision 9: Import specifics

Defined in Components under "Importer". The SheetJS options are `cellFormula: true`, `xlfn: true`, `sheetStubs: true`, `cellDates: false`. Two of these are not defaults and matter:

- Without `sheetStubs: true`, SheetJS **drops formula cells that have no cached value**. A handcrafted file with `<f>VLOOKUP(2,A1:B3,2,FALSE)</f>` and no `<v>` lost the cell entirely. Files written by code libraries often have no cached values (`docs/research.md`), so this would silently remove formulas.
- Without `xlfn: true`, SheetJS strips `_xlfn.` from formulas (`_xlfn.XLOOKUP(` became `XLOOKUP(`), which would change the stored text (4.2).
- With `cellFormula: true` and `xlfn: true`, a formula whose XML holds `&#13;&#10;` came back with a single `\n`. That matches 4.2 ("each line break normalized to a single line feed"). A lone `\r` and a lone `\n` in the XML were not tried.

Both options were observed on SheetJS 0.18.5 and again on the 0.20.3 CDN tarball with the same results, on one handcrafted workbook. They are rechecked on the sample workbooks by a planned task.

#### Decision 10: The Importer runs in its own short-lived worker

The reasoning was revisited for the 0.20.x build of Decision 11. The worker stays. One reason is weaker than before, and two others carry the decision.

- **Reason 1, security (weaker under 0.20.x).** The npm copy of SheetJS 0.18.5 has two published vulnerabilities: prototype pollution (CVE-2023-30533, fixed in 0.19.3) and a regular-expression denial of service (CVE-2024-22363, fixed in 0.20.2), per advisory pages found by web search and the SheetJS docs, which state that the prototype pollution issue is resolved in 0.19.3. 0.20.3 is newer than both fix versions, so these two advisories are not the reason any more. The design still treats the parser as the component that meets untrusted files: a future parser bug of the same kind in a disposable worker can affect only that parse. The fixes themselves were not tested here.
- **Reason 2, responsiveness.** Parsing a 10 MiB file can take seconds. Parsing off the UI thread keeps the page responsive during the visible wait, and 5.2 asks for that for the Engine_Worker load. The parse time on a large file was not measured here.
- **Reason 3, cancelling a slow parse (new with 3.10).** Requirement 3.10 says an import that takes longer than 30 seconds is cancelled. A synchronous parse on the main thread cannot be cancelled. A parse in the Import_Worker is cancelled by terminating the worker, which releases its memory.
- **Cost**: a second worker entry that reuses the same channel helper and the same lockdown module. The Import_Worker disables the Disabled_Network_APIs in its own global scope at startup, exactly as the Engine_Worker does (Decision 2, mechanism 5), because SheetJS runs in it and it handles the file content (5.6, 16.8).
- **Import timeout (3.10)**: 30 000 ms, with its own rejection `import_timeout` and the message "The file took too long to read (more than 30 seconds)." Requirement 3.10 (unchanged) says the span runs from the moment the Importer has the bytes of the file in hand to the moment it produces a Workbook_Model, and excludes the fetch of a bundled sample and the engine load (which has its own 10 000 ms limit, 13.3). The design follows it this way:
  - The main thread does all the work that comes before the bytes exist, outside the 30 second timer: the name, size and drop checks, then reading a dropped or picked `File` into an `ArrayBuffer` or fetching a sample into an `ArrayBuffer`. Those two steps have their own 15 second limit (3.11, 3.12, Decision 14).
  - **The Import_Worker is created when the bytes are in hand**, not before. This changed in this revision: 3.13 says a stopped read or fetch starts no import, and creating the worker only after the bytes arrive means a stop has nothing to clean up. The cost is that worker start-up is counted inside the 30 seconds, which is allowed because the span covers everything from the bytes in hand to the model.
  - **The timer starts when the `ArrayBuffer` is posted to the Import_Worker (transferred) and stops when the worker answers** with a Workbook_Model or a rejection. Everything the worker does counts: the zip directory, the package inspection, the parse and the model building. After a stopped read, fetch or import, opening the same file or sample again starts a new attempt, and the 30 seconds start at the moment the new bytes are in hand (3.14).
  - **What this means for the timeout code.** `import_timeout` is produced only by the `ImportClient` on the main thread, from its own timer. The Import_Worker and `importWorkbook` have no timer and no timeout response, because a worker that is stuck in a synchronous parse cannot report anything. `ImportResponse` therefore has no timeout variant, and the `import_timeout` code exists only in `ImportRejection` and the client. On expiry the client terminates the Import_Worker, removes its listeners so a late answer is dropped, and rejects with `import_timeout`. 3.8 and 3.9 apply as for any other rejection (keep the loaded workbook, or show the empty state).
  - **Limit.** The 30 seconds do not cover reading the `File` or fetching the sample. Those have their own 15 second limit (Decision 14), so a stalled read or fetch is now caught. A stalled read or fetch that stops under 3.11 or 3.12 never starts an import. The two limits do not add up in one timer: a read of 14 000 ms followed by an import of 29 000 ms succeeds.
- An Import_Worker failure (an `error` or `messageerror` event, or a `fault` response) is an Importer rejection with the code `unreadable`, not an engine failure. It does not discard the loaded workbook (3.8).

#### Decision 11: SheetJS build, 0.20.x from the SheetJS CDN (owner decision, 2026-11-21)

`docs/decisions.md` (2026-11-21) replaces the planned npm `xlsx` 0.18.5. The decision text: "use SheetJS 0.20.x from the SheetJS CDN tarball, pinned with its integrity hash and installed through the dev container, not npm 0.18.5."

- **Why not npm.** The SheetJS docs state that the npm registry copy is out of date and that its latest version is 0.18.5, and that the SheetJS CDN is the authoritative source. The 0.18.5 copy carries the two advisories in Decision 10. It is not used.
- **Version.** The SheetJS docs (read in this session, and recorded as listing 0.20.3 on 2026-11-21 in `docs/decisions.md`) list 0.20.3, at `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. The version to pin is the one current when the task runs, and it must be at least 0.20.2. The design uses 0.20.3 in its examples because it is the version that was checked.
- **How it is declared.** `package.json` lists the dependency by its tarball URL: `"xlsx": "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz"`. The URL carries the exact version, so it meets the "exact versions, no ranges" rule of 15.2. The test for 15.2 must accept a tarball URL that contains a full `major.minor.patch` version, and reject `^`, `~`, `*`, `x`, `latest` and a URL without a version.
- **How it is installed and pinned.** Inside the dev container: `docker compose run --rm dev npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. npm then writes the `resolved` URL and an `integrity` value (`sha512-...`) for the package into `package-lock.json`. `npm ci` (which the gate uses) checks the downloaded tarball against that hash, and is expected to refuse a tarball that does not match. That refusal was not run against a changed tarball here (a planned task checks it, see "Planned tasks to carry into the tasks phase"). The hash is trusted on first use, so the task also records the version and hash in the commit message or in the PR text for review. In this session the same install ran in a throwaway container directory and wrote this `package-lock.json` entry: version `0.20.3`, `resolved` `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, `integrity` `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`. This value is a cross-check for the task and is not itself the pin. The pin is whatever the repo's own install writes, compared with this value.
- **License.** The installed package's `package.json` reports `Apache-2.0` (read in the throwaway install, 0.20.3). The earlier decision recorded Apache-2.0 for 0.18.5. Apache-2.0 is compatible with the app's GPL-3.0-only license. The task confirms the license field again on the build it installs, as `docs/decisions.md` asks.
- **The tarball is not vendored, and the dependence on `cdn.sheetjs.com` is an accepted risk.** The SheetJS docs recommend vendoring the tarball for stability. The owner's decision names the CDN tarball with its integrity hash, so the design does not vendor it. Every install and every gate run (`npm ci` on a snapshot) therefore needs `cdn.sheetjs.com` to be reachable, and an outage there blocks installs until it returns. The integrity hash in the committed `package-lock.json` is the guard against a changed tarball: npm compares the downloaded file with that value. It does not help when the host is unreachable. The lockfile is committed, so the pinned hash is the one npm verifies. This design did not run an install against a tampered tarball, so the failure behavior of that check was not observed, and nothing here says that it passes.
- **Isolation.** The library is imported only by `sheetjsAdapter.ts`, so a later change of build touches one file.
- **What was checked on 0.20.3 and what was not.** All SheetJS behavior this design relies on was first observed on 0.18.5. In this session the same handcrafted-workbook script was run against both builds, in a throwaway container directory, with identical output for: `sheetStubs` (formula cells without a cached value are kept as `t: 'z'` stubs with `f`, and dropped with `sheetStubs: false`); `xlfn` (`_xlfn.` kept with `true`, stripped with `false`); the trailing comma in `MATCH(2,A1:A3,)` and `VLOOKUP(2,A1:B3,2,)`; shared formula expansion for the shape `A1*2+Rate`; hidden and very hidden sheets (`Workbook.Sheets[i].Hidden` 1 and 2); defined names including a sheet-local one (`Sheet` index); `date1904`; zip entry names through `CFB.read` (macro, pivot table and external link parts, and the external link rels target); password-protected OLE container (`File is password-protected`); truncated zip, plain text and empty input; and a zip without workbook parts. **Not checked on 0.20.3, and not checked on any build:** the sample workbooks (they do not exist yet), files written by Excel, a real macro-enabled file (`bookVBA` returned no `vbaraw` for a fake 3-byte `vbaProject.bin`, which is why macro detection reads entry names and not `vbaraw`), shared formula shapes beyond the one tried, error-constant cells, behavior of the ESM build inside a Vite worker bundle, memory and time on a 10 MiB file, and whether the two advisories are fixed in practice. A planned task (below) runs the installed build against every sample workbook and repeats these behaviors, and the Verification log carries the same list.

#### Decision 12: Scenario execution strategy

Per run: validate the whole request first (Components, "Validation"). A request with any invalid item is rejected once, with every invalid item listed once and every reason of every check it fails, and nothing is written. A valid request then applies all inputs in one `batch`, reads outputs, and restores in one `batch`. This follows 7.2 literally (restore on completion) and keeps `Run_Duration` to apply plus read. A restore that throws, or whose read-back differs from the load-time value, fails the run under 7.9 and returns no outcome (Components, `run` steps 6 and 7). The timing measurement below did not include a read-back. Measured in the container (Node, not a browser): 5 000 set, read and restore cycles on a 2 000-row sheet took 1.76 s (about 0.35 ms each), with a `VLOOKUP` over a dependent column at about 0.34 ms. That is indicative only. A lazy restore (revert on the next call) would be faster but could make a run observable between calls, so it is not used unless measurements in the browser show a problem.

#### Decision 13: Playwright and Chromium in the dev image

**What depends on it.** The CSP canary, the no-network-request test (16.11), the worker CSP test and the responsiveness check (5.2) need a real browser. They cannot run in the current dev image, which has no browser and none of the system libraries Chromium needs. Until this decision is built, those tests are written but cannot be run, and nothing may claim they passed.

| Option | What it means | Verdict |
| --- | --- | --- |
| A. Switch the `dev` service to Playwright's own image (`mcr.microsoft.com/playwright:v1.64.1-noble`, Ubuntu 24.04) | Browsers and libraries come ready-made. | Rejected |
| B. Extend the current `dev` image | Keep `node:26.13.1-bookworm-slim` as the base. Add the Chromium system libraries and the Playwright Chromium build in extra `RUN` steps of the existing `dockerfile_inline`. Keep one service, `dev`. | **Chosen** |
| C. Add a second compose service, `e2e` | Same extra steps, but in a separate service so `dev` stays small. | Fallback |

Reasons for B:

- **The 2026-11-20 decision stays true.** It records one service, `dev`, on the pinned Node 26.13.1 LTS image (arm64, non-root `node` user, `node_modules` in a named volume). B keeps the base image, the platform, the user, the volume and the single service. A would replace the base image (Ubuntu, and a Node version that Playwright's image sets, not the pinned one). C adds a second service.
- **Playwright documents this pattern.** Its Docker page shows building your own image from `node:26-bookworm` with `npx -y playwright@<version> install --with-deps`. The image run below used the same base family (`node:26.13.1-bookworm-slim`).
- **Cost of B.** The image is larger and the first build downloads the browsers (about 120 MiB for the headless shell in the run, and the browsers took about 680 MB on disk, `chromium-1248` 400 MB, `chromium_headless_shell-1248` 276 MB, `ffmpeg` 4 MB; the system libraries from apt were not measured). If the size or the build time becomes a problem, option C moves the cost out of everyday `dev` runs.

**Design of the image steps** (the exact text belongs to the task):

- Pass the Playwright version as one build argument in `compose.yaml`, and use it in the `RUN` steps. The same exact version is pinned in `package.json` for `@playwright/test`. Playwright's docs say a version mismatch between the package and the browsers makes it unable to find the browser executables, so a unit test reads both places and fails if they differ.
- Install the libraries and the browser as root during the build: `npx -y playwright@<version> install --with-deps chromium`, with `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright` set so the browsers go to a fixed, world-readable path, then `chmod -R a+rX /ms-playwright`, then return to `USER node`. The run in this session did exactly this, and the browser then launched as the non-root user (uid 1000) with Playwright's default flags, which include `--no-sandbox` (see the sandbox bullet below).
- **The browsers live in the image, not in a volume.** An image layer is reproducible and needs no download at test time. A volume would hide a version mismatch behind stale contents.
- **Chromium runs with `--no-sandbox` inside the dev container, and there is no root user at run time.** Playwright 1.64.1 adds `--no-sandbox` whenever `chromiumSandbox` is not `true` (playwright-core `coreBundle.js`: `if (options.chromiumSandbox !== true) chromeArguments.push("--no-sandbox")`). A launch with `chromiumSandbox: true` in this image fails with "Chromium sandboxing failed!", so the Chromium sandbox cannot start in the container and the tests use Playwright's default. The container is the isolation boundary. A renderer exploit would reach the container, which mounts the repo read and write, so tests load only local pages (the inline smoke page and, later, the local test server) and no test may visit an untrusted page. The browser still runs as the non-root `node` user. The Docker docs recommend `--init` and `--ipc=host` for Chromium, so the compose service gets `init: true` and `ipc: host`. These two options were not tried in compose.
- **Headless shell only, if it is enough.** The Playwright browsers docs describe an `--only-shell` install for headless-only runs, which skips the full browser (about 400 MB in the run). The run used the default `chromium.launch()`, which started the headless shell. Whether an `--only-shell` install alone is enough was not tried. The task tries it and falls back to the full install if a test needs the new headless mode.
- **No real network use at test time.** The canaries in Decision 2 fetch from a second local port, not from the internet. Playwright's Docker page says its image is for testing and development and is not meant for visiting untrusted sites, and the tests only visit the local test server.
- **The build needs network** (Debian packages and the Playwright download host). Test runs do not.

**arm64.** Playwright 1.64.1 (the version its Docker page named when read in this session) installed and launched Chromium 156.0.8078.4 on arm64 Linux in `node:26.13.1-bookworm-slim` under OrbStack. The npm install of the package, the `install --with-deps chromium` step and a launch from a non-root user all completed. This is a real run, but it is one small test, not a full suite, and it ran in a plain `docker run`, not through `compose.yaml`.

**What was not checked.** The compose build (`dockerfile_inline` with the extra steps), the `init` and `ipc` options, `--only-shell`, the apt package size, and the Playwright version choice at scaffold time (the npm registry may be ahead of 1.64.1, and the pin must match what the image installs).

#### Decision 14: Bounded read and fetch (3.11 to 3.14)

Requirements 3.11 and 3.12 put a 15 second limit on turning a dropped or chosen file, or a bundled sample, into bytes, before the 30 second import limit of 3.10 starts. This decision says how the page enforces it.

**Module.** `src/client/boundedBytes.ts`, on the main thread, with no spreadsheet logic.

```ts
export type BytesSource =
  | { kind: 'file'; file: File }
  | { kind: 'sample'; id: SampleId };

export type BytesOutcome =
  | { status: 'bytes'; bytes: ArrayBuffer }
  | { status: 'stopped'; rejection: ImportRejection }   // read_timeout or fetch_timeout
  | { status: 'failed'; rejection: ImportRejection };   // unreadable, or fetch_failed (3.15 to 3.17)

export function boundedBytes(source: BytesSource, deps: BoundedBytesDeps): Promise<BytesOutcome>;
```

- Every call makes a **fresh attempt**: a new timer of `BYTES_TIMEOUT_MS` (15 000), a new `AbortController`, and a `stopped` flag. Nothing is shared between calls, so a retry starts from the beginning with no bytes, partial result, timer or message carried over (3.14).
- The timer starts when the read or fetch starts (the call to `file.arrayBuffer()` or `fetch`) and ends when the bytes are in hand, as 3.11 and 3.12 say. For a sample the timer covers the response and the read of its body.

**Fetch (3.12).** `fetchSample(id, signal)` passes the signal to `fetch`. When the timer fires, the attempt sets `stopped`, calls `controller.abort()`, and resolves `stopped` with `fetch_timeout`. The `AbortError` that follows is caught and ignored because `stopped` is already set. If the abort did not reach the body read, any bytes that arrive later are dropped by the `stopped` check, so "ignore any bytes that arrive later" holds either way. That aborting a `fetch` also aborts the read of its body rests on the Fetch specification and was not run in a browser here.

**File read (3.11).** `File.arrayBuffer()` takes no `AbortSignal`, so the read itself cannot be cancelled. The attempt races it against the timer:

1. Start `file.arrayBuffer()` and the timer together.
2. If the bytes arrive first, clear the timer and resolve `bytes`.
3. If the timer fires first, set `stopped`, resolve `stopped` with `read_timeout`, and **stop waiting**. The `arrayBuffer()` promise is left to finish on its own. Its `then` handler checks `stopped` and returns without storing or forwarding the buffer, so a late result is discarded and nothing keeps it alive (it can be freed once the promise settles).
4. The browser may keep reading in the background until it finishes. The cost is bounded, because the size check of 3.5 runs on `file.size` before the read starts, so the file is at most 10 MiB. Requirement 3.11 now says the app stops waiting for the read and discards any result that arrives later, which is what this design does. It starts no import, keeps a loaded workbook and its Findings unchanged, and shows the error that names the step "reading the file" and says the user can open the file again.

An alternative is to read with `file.stream().getReader()` and call `reader.cancel()` on the timer, which really stops the read. It costs a loop that collects chunks and a join into one `ArrayBuffer` (up to twice the file size in memory at the peak). It is not chosen, because the race is simpler to test with a fake `File`, and the size bound makes the background read harmless. This choice was not measured in a browser.

**Stale results.** `WorkbookService` numbers every open attempt. A result, late bytes, or an abort error that belongs to an attempt that is not the current one is dropped, so a late result of a stopped attempt cannot reach an importer, even if the user has opened the same file again meanwhile. Only one open is in flight at a time, but after a stop the service is free while the old read can still finish, which is why the check is needed.

**What a stop does (3.13, 3.8, 3.9).** A `stopped` outcome becomes an `importRejected` event in the workbook state (Components, "Workbook state"), so a loaded workbook and its Findings stay as they are, or the empty state shows when none was loaded. No Import_Worker is created (the worker is created only when bytes are in hand, Decision 10), and no engine load starts. The message names the step and says the user can open the file again (or select the sample again): `Stopped reading the file: it took longer than 15 seconds. You can open the file again.` and `Stopped fetching the sample: it took longer than 15 seconds. You can select the sample again.`

**Retry (3.14).** Opening the same file or selecting the same sample again calls `boundedBytes` again. The file input is reset after each selection (`value = ''`), so choosing the same file again fires a change event. That reset was not run in a browser here. The 30 second import timer of 3.10 starts at the moment the new bytes are in hand.

**A fetch that fails (3.15 to 3.17).** A sample fetch that fails because of a network error, or because the response is not a success, including a bundled sample file that is not found (a non-success response for the bundled file), other than the 15 second stop, ends as `fetch_failed`. The attempt aborts its `AbortController`, discards any bytes that arrive later (the same `stopped` flag as the timeout), and resolves `failed` with `{ code: 'fetch_failed', step: 'fetching the sample' }`. The message names the step and says the user can select the sample again: `Stopped fetching the sample: the request failed. You can select the sample again.` (3.15). It is a rejection, so a loaded workbook and its Findings stay, or the empty state shows when none was loaded (3.8, 3.9, 3.16), and no import and no load of a Workbook_Model starts (3.16). Selecting the same sample again calls `fetchSample` again from the beginning, with no bytes, partial result, timer or message carried over, and the 30 second import limit starts when the new bytes are in hand (3.17).

**A missing bundled sample file (2.5, 3.15).** 2.5 says that a bundled file that is not found (a non-success response for the bundled file) is a failed fetch under 3.15. So a 404 for a manifest path needs no separate code: it ends as `fetch_failed`, with the step "fetching the sample" and the 3.15 message above, and 3.16 and 3.17 apply (a rejection, no import, a new fetch from the beginning when the sample is selected again). `fetchSample` treats any response whose `ok` is false as a failure. If a host answers a missing path with a success response that is not a workbook (a page served as a fallback), the file is not a non-success response, so the file then fails the signature check and shows `not_workbook`. A test that every manifest entry has a file under `public/samples/` additionally makes a missing file a build-time failure. The behavior of the `fetch` with a real 404 was not run in a browser here.

**A `File` read that rejects.** A `File` read that rejects (for example the file is no longer readable) is `unreadable`, keeps the workbook as 3.8 and 3.9 say, and starts no import. The requirements do not cover this case, which is a minor gap that the design's handling closes by following 3.3 and 3.8 to 3.9.

**Timers.** `setTimeout` on the main thread, injected as a dependency so tests use a fake clock. How a browser throttles timers in a background tab was not checked.

### Known engine limits (reported, not fixed)

- A cell that uses an undefined name, or a name whose definition uses an undefined name, is not marked: HyperFormula returns `#NAME?` (checked), and the cell shows an error-value Finding. A name whose definition calls an unsupported function, uses an unusable name, calls a volatile function, or is circular is marked (9.10, 9.11, 9.13 to 9.17, name expansion step), also when the formula wraps the name in `IFERROR`. How HyperFormula resolves names inside a sheet-scoped definition was checked in PR #28 review round 2 (`hyperformulaFacts.test.ts`): a name inside any definition resolves at workbook scope, and the design follows that (owner decision 2026-11-24, "Name bodies resolve at workbook scope"). Excel would use the sheet-local name in such a body, and that was not compared.
- `OFFSET` is registered in HyperFormula and is not marked as a volatile function, as 9.9 states. Anywhere in the table argument of a `VLOOKUP` or `HLOOKUP` it is marked under 9.12. In HyperFormula 3.5.0 the size and offset arguments of `OFFSET` must be static numbers, so a cell reference there is a parsing error and the cell carries the 9.7 mark (Decision 5). A scenario run therefore cannot change the size of an `OFFSET` result in this engine version, while the size of an `INDEX` result can follow input cells. `INDIRECT` is not registered, so it is already an unsupported-function mark.
- `VLOOKUP` and `HLOOKUP` are marked under 9.12 when the table argument is a reference or range of one cell, a defined name or a chain of defined names that ends in one cell (the engine returned `#VALUE!` for a chain of two names in the one case run), or contains an `INDEX` or `OFFSET` call anywhere in it. A chain of names that is a Circular_Chain gets the 9.15 mark and not this one. A one-cell table from a computed argument that is not one of these forms is not recognised, and shows `#VALUE!` as an error-value Finding. A defined name, used as the table argument or anywhere inside it, whose definition (or a definition on its chain of names) contains an `INDEX` or `OFFSET` call is marked too, and a refused name is not followed. `MATCH` and `XLOOKUP` over one cell returned values in both runs (`calculateFormula` and formulas stored in cells, the second run by the orchestrator), so they are not marked.
- HyperFormula's 1900 date system gave `DATE(1900,3,1)` 61 and `DATE(2020,1,1)` 43831 (observed). Dates before 1900-03-01 were not checked, and the serials were not compared with any other program. The 1904 system is set with `nullDate` (`DATE(2020,1,1)` gave 42369).
- Iterative calculation (`calcPr iterate`) is not supported. A workbook that relies on it shows circular-reference Findings.
- Text ordering in the sort check uses case-folded UTF-16 code unit comparison, as 11.14 describes it (text compares without regard to letter case). Collation for punctuation and accents was not studied, and no other ordering was compared.
- The engine is configured for the address limits of 8.2 (`maxRows` 1 048 576, `maxColumns` 16 384 accepted by the config), but the allocation cap in "Load limits" can still stop a sheet.

## Components and Interfaces

### Module layout

Standard Vite layout. Tests sit next to the code (`*.test.ts`, property tests `*.property.test.ts`). `src/engine` has no DOM or React imports, per `.kiro/steering/typescript.md`.

```text
src/
  main.tsx                         React entry
  app/                             React only; no spreadsheet logic
    App.tsx, DropZone.tsx, SampleList.tsx, WorkbookSummary.tsx,
    FindingsPanel.tsx, MessageBanner.tsx
    useWorkbookService.ts          binds the service state to React
  model/                           plain types and pure helpers, no library imports
    workbook.ts                    WorkbookModel and cell types
    address.ts                     parseCellAddress (grammar of 8.2), A1 format, limits, canonical form
    findings.ts                    Finding types, builders, message text
    results.ts                     CellResult, ScenarioRequest, ScenarioOutcome
    rejections.ts                  ImportRejection, ScenarioRejection, text
    isPlainData.ts                 structured-clone-safety check (used by tests and a dev assertion)
  import/                          the Importer, no React
    constraints.ts                 MAX_FILE_BYTES (10 485 760), IMPORT_TIMEOUT_MS (30 000),
                                   BYTES_TIMEOUT_MS (15 000, read and fetch),
                                   MAX_UNCOMPRESSED_BYTES, accepted extensions
    zipDirectory.ts                pure zip central-directory reader (names and sizes)
    inspectPackage.ts              pure: entry names + rels text -> features
    sheetjsAdapter.ts              the only file that imports 'xlsx'
    toModel.ts                     pure: SheetJS-shaped object -> WorkbookModel
    importWorkbook.ts              orchestration: checks, read, model, notices
  engine/                          the Formula_Engine, no DOM or React
    formula/
      tokenize.ts                  tokenizer, string and sheet-name aware
      calls.ts                     function calls with argument slots, and hasIndexOrOffsetCall
                                   (a scan of a token stream for INDEX or OFFSET at any depth)
      normalize.ts                 strip _xlfn./_xlws., build the engine formula text
      externalRefs.ts              find [n]Sheet!A1 style references
      names.ts                     name expansion (9.10, 9.11, 9.12, 9.13 to 9.17): names used by a formula,
                                   and the unsupported functions, refused (unusable) names, volatile
                                   functions, INDEX or OFFSET calls and circular chains each name reaches
                                   (path set and finished set; a refused name ends its branch and is
                                   never circular)
      tableShape.ts                is a VLOOKUP or HLOOKUP table argument one cell, a name or chain of
                                   names that ends in one cell, or does it contain an INDEX or OFFSET
                                   call anywhere in it, or use a name whose definitions do? (9.12)
      listNames.ts                 "A", "A and B", "A, B and C" and the volatile sentence (9.9, 9.11)
    lookup/
      classify.ts                  classifyLookup (approximate? required order?)
      order.ts                     compareValues, isSortedAscending, isSortedDescending
      vector.ts                    selectLookupVector (which row or column is searched)
      warnings.ts                  lookup Findings from classification + range values
    graph/
      cycles.ts                    cycle groups from a node graph
      propagate.ts                 mark propagation with upstream attribution
    hyperformulaAdapter.ts         the only file that imports 'hyperformula'
    config.ts                      buildEngineConfig (licenseKey, nullDate, limits)
    planLoad.ts                    pure: which sheets can load
    loadWorkbook.ts                model -> LoadedWorkbook (engine instance + metadata)
    analyze.ts                     Findings and marks for a loaded workbook
    scenario.ts                    validateRequest, runScenario
    cellResult.ts                  engine value -> CellResult, error code table
    FormulaEngine.ts               facade: load, run, formulaTextOf
  worker/
    protocol.ts                    message types
    lockdown.ts                    makes the five Disabled_Network_APIs throw in the worker's own global
                                   scope at startup (fetch, XMLHttpRequest, WebSocket, EventSource,
                                   importScripts); imported first by both worker entries
    engine.worker.ts               Engine_Worker entry (imports lockdown first)
    import.worker.ts               Import_Worker entry (imports lockdown first)
    host.ts                        message handler for a FormulaEngine (testable with a fake port)
  client/
    channel.ts                     request ids, serialization of requests, timers
    EngineClient.ts                owns the Engine_Worker; failure and restart
    ImportClient.ts                one Import_Worker per file, created when the bytes are in hand
    boundedBytes.ts                read a File or fetch a sample into bytes with a 15 s limit (3.11, 3.12),
                                   abort, discard late results, fresh attempt on retry (3.14)
    WorkbookService.ts             open(file or sample), reducer, keep-old rules
    workbookState.ts               pure reducer and types
  samples/
    manifest.ts                    fixed list: id, label, description, path
  net/
    fetchSample.ts                 the only module allowed to call fetch; takes an AbortSignal
  log/
    safeLog.ts                     the only module allowed to write to the console
  security/
    csp.ts                         policy source of truth
public/samples/                    bundled invented .xlsx files
e2e/                               Playwright tests, harness page, probe worker, and a test-only static
                                   server that applies the `/*` rule of the built dist/_headers file
scripts/                           sample generator (build-time, not shipped)
vite.config.ts                     dev and preview headers, worker format, plugin that emits dist/_headers
```

### Data flow in code

- `WorkbookService.open(source)` is the single entry for a dropped file, a picked file and a sample. After the drop, name and size checks, it calls `boundedBytes` (Decision 14), which turns the `File` (`file.arrayBuffer()`) or the sample (`fetchSample`) into an `ArrayBuffer` within 15 seconds (3.11, 3.12). If that stops, the service raises a `read_timeout` or `fetch_timeout` rejection, and a sample fetch that fails raises `fetch_failed` (3.15, 3.16), and nothing else starts: no Import_Worker is created and no engine load begins (3.13, 3.16). If the bytes arrive in time, the service creates the Import_Worker, posts the bytes (transferred) with the file name (from the manifest for a sample), and the 30 second import timer starts at that post (Decision 10).
- **A sample loads with the same behavior as a user-supplied file (2.4).** `WorkbookService.open` owns this. The two sources differ only in how the bytes are obtained (`boundedBytes`, a `File` read or `fetchSample`). From the moment the bytes are in hand, a sample takes the same path as a file: the same `importWorkbook` steps in an Import_Worker, the same `EngineClient.load`, the same `planLoad`, `analyze` and Findings, and the same `workbookState` events, with the file name taken from the manifest entry. No branch of this path tests whether the source is a sample. Property 36 checks it.
- Only one open can be in flight. While one is loading, further opens are ignored and the UI disables the drop zone and sample list. This is a design choice (the requirements do not cover concurrent opens).

### Importer

`importWorkbook(bytes, fileName)` returns an `ImportOutcome`. The steps run in this order and stop at the first failure.

Steps 1 to 3 read no file content, so the service runs them on the `File` object (`name`, `size`) before it reads any bytes, and `importWorkbook` repeats steps 2 and 3 on the bytes it receives, so a caller that skips the service is still checked. The service then reads the bytes into an `ArrayBuffer` (or fetches the sample), under its own 15 second limit (Decision 14), and only then creates the Import_Worker and posts the bytes to it. The 30 second timer of 3.10 (Decision 10) starts at that post and covers steps 4 to 9. The read or fetch before the post is not part of the 30 seconds, and has its own limit.

1. **Drop check** (outside `importWorkbook`, in the service): more than one file gives `multiple_files` (3.7).
2. **Extension** (3.1): the name must end in `.xlsx` or `.xlsm`, case-insensitive. The rejection carries the received extension, or the words "no extension".
3. **Size** (3.5): a file of at most `MAX_FILE_BYTES` passes, and more than `MAX_FILE_BYTES` gives `too_large` with the actual size in bytes and the limit. `MAX_FILE_BYTES` is 10 MiB, which is 10 485 760 bytes, as 3.5 now states. The message gives the size and the limit in both units, for example `This file is 12.50 MiB (13 107 200 bytes). The limit is 10 MiB (10 485 760 bytes).` MiB is shown with two decimals (rounded to nearest), bytes are exact with a space as the thousands separator. A file of exactly 10 485 760 bytes is accepted and one of 10 485 761 bytes is rejected.
4. **Signature** (3.2, 3.4), reading only the first bytes:
   - `50 4B 03 04` is a zip, continue.
   - `D0 CF 11 E0 A1 B1 1A E1` is an OLE container. SheetJS's `CFB.read` lists its streams. A container with `EncryptedPackage` or `EncryptionInfo` gives `password_protected`. Any other OLE file with a readable directory (a legacy `.xls`) gives `not_workbook`, and an OLE directory that `CFB.read` cannot read gives `unreadable`.
   - Anything else gives `not_workbook`.
   - This step is needed because SheetJS accepts plain text, CSV and even an empty buffer as a one-sheet workbook (checked), so it cannot be the judge of "is this a workbook".
5. **Zip directory** (3.2, 3.3): `readZipDirectory(bytes)` parses the end-of-central-directory record and the central directory. It returns entry names and uncompressed sizes. A missing or inconsistent directory (truncation) gives `unreadable`. The entries must include `[Content_Types].xml` and `xl/workbook.xml`, otherwise `not_workbook` (a zip that is not a workbook, for example a Word file). A total uncompressed size above `MAX_UNCOMPRESSED_BYTES` (200 MiB) or a zip64 marker gives `unreadable`, which blocks zip bombs before anything is inflated. This is new code; Property 25 covers it with truncation and corruption mutations.
6. **Package features** (12.x): `inspectPackage(entryNames, readText)` is pure.
   - Macros: an entry `xl/vbaProject.bin` or any `xl/macrosheets/` entry.
   - Pivot tables: entries `xl/pivotTables/pivotTable*.xml`. The sheet name comes from `xl/worksheets/_rels/sheetN.xml.rels` and the workbook rels. If the mapping cannot be resolved, the notice says "a sheet" rather than guessing.
   - External links: entries `xl/externalLinks/externalLink*.xml`. The linked file's name comes from `xl/externalLinks/_rels/externalLinkN.xml.rels`, in the order of `<externalReference>` elements in `xl/workbook.xml`, so formula text `[1]Sheet1!A1` maps to the first.
   - Reading those small XML parts needs the zip contents, and so do four other uses. The step therefore calls SheetJS `CFB.read` on every zip, whether or not a feature exists. In the order `importWorkbook` runs them:
     1. Local-size copy: `withLocalSizes(bytes, fixes)` returns the original bytes when no entry needs it. Otherwise it copies the bytes and, for each stored entry that carries its sizes in a data descriptor, writes the CRC-32 and both sizes into the local header (the fixes come from step 5). `CFB.read` and the step 7 parse both read the result, called `readable`. If `CFB.read` cannot read it, the result is `unreadable`.
     2. CRC check: SheetJS 0.20.3 does not compare entry checksums, so each file entry in the directory is checked against the content `CFB.read` returned for its name. A missing entry or a different CRC-32 gives `unreadable` (3.3).
     3. Package features: `inspectPackage` runs on the entry names and the text reader, as above.
     4. Formula text decoding: step 7 reads the worksheet entries to replace SheetJS's formula text with the XML-decoded text (4.2).
     5. Shared formulas and data tables: step 7 reads the worksheet entries again, to restore formula followers and data tables.
   - `CFB.read` on a zip reports each path with a `Root Entry/` prefix and adds a pseudo entry named `\u0001Sh33tJ5` (observed on 0.18.5 and 0.20.3), so the adapter strips the prefix and ignores that entry before the pure `inspectPackage` sees the names.
   - **Cost.** Because the entries are read on every zip, the archive is inflated twice: once by `CFB.read` here and once by SheetJS in step 7. The adapter also requests worksheet entries as text for the restore passes before checking whether a sheet holds a shared formula or data table. This cost is not measured. Task 25.6 measures the time of both inflate passes on a workbook near 10 MiB against the 30 second import limit (3.10, 5.2). No threshold is stated until that run.
7. **Parse** (3.3, 3.4): `sheetjsAdapter.readWorkbook(readable)`, that is, SheetJS reading the same `readable` bytes a second time, with these options, in a `try`:

   ```ts
   { type: 'array', cellFormula: true, xlfn: true, sheetStubs: true, cellDates: false,
     cellNF: false, cellStyles: false, cellHTML: false, bookVBA: false, bookFiles: false }
   ```

   Any exception becomes `unreadable`, with one exception: `importWorkbook` rethrows a `NetworkDisabledError` unchanged, so the worker host (task 13.11) answers with the fault code `network_disabled`. `importWorkbook` throws nothing else. A SheetJS message containing "password-protected" becomes `password_protected` (defensive; step 4 normally catches it). After the parse, three restore passes run in this order on the entries of step 6: formula text decoding, then shared formulas, then data tables. Any of them that cannot place a cell gives `unreadable`.
8. **Model** (4.x): `toModel` (pure) builds the `WorkbookModel`. A workbook with no sheets, or only sheets with no non-empty cell, gives `empty` (3.6).
9. **Return** the model and the Out_Of_Scope notices. The model is produced even when notices exist (12.5), and no notice is produced when no feature exists (12.6).

**What `toModel` reads** (checked against one handcrafted workbook with SheetJS 0.18.5 and with the 0.20.3 CDN tarball, with the same results; the sample workbooks and files written by spreadsheet programs are not yet checked, see Decision 11):

- Sheet order and hidden state: `SheetNames`, and `Workbook.Sheets[i].Hidden` (0 visible, 1 hidden, 2 very hidden). Hidden sheets are in `SheetNames` and are loaded like any other (1.3).
- Date system: `Workbook.WBProps.date1904`.
- Defined names: `Workbook.Names` entries with `Name`, `Ref` (text such as `Sheet1!$A$1` or `7`) and an optional `Sheet` index for local scope. Names starting with `_xlnm.` or `_xlfn.` are skipped.
- Cells: for each key not starting with `!`:
  - `f` present: a formula cell with `formula = f`. The text is what SheetJS returns with `xlfn: true`, that is, XML-decoded with each line break normalized to a single `\n`. This is the text that requirement 4.2 now describes (after XML decoding, line breaks normalized), so the model holds it unchanged.
  - Shared formulas are expanded by SheetJS (`B2` of a shared group came back as `A2*2+Rate`, and mixed absolute and relative references shifted correctly in the cases tried: `$A$1`, `A$1:A3`, `$A1:B$2`, sheet-qualified references). Other shapes were not tried.
  - No `f`, type `n`, `s`, `b`: a constant. Type `e`: an error constant, with the code taken from the cell's display text `w` (`#N/A`).
  - Type `z` with no `f`: an empty styled cell, skipped.
  - `F` present on an `f` cell: an array formula anchor. Its `F` range becomes `arrayRange`. SheetJS also puts the same `F` on the other cells of the range, but those carry only a cached value and no `f` (observed on both builds: `D1` had `f` and `F: 'D1:D2'`, `D2` had `F: 'D1:D2'` and `v` only). So `toModel` never reads `F` alone as a sign of a formula. It first collects every anchor range, then skips every cell whose address lies inside one, so a cached result is never loaded as a constant. These cells are formula cells under the glossary (a cell inside an array range holds a formula), so the engine derives them from `arrayRange` for marks (9.8) and for the formula-cell check of 8.3. They are not counted in the per-sheet formula count of 1.4, which counts an array formula once, however many cells its range covers. The count is the number of `kind: 'formula'` cells in the model, and the model holds one such cell per array formula, the anchor.
- Cached values (`v`) of formula cells are ignored. They are not used in this feature.
- **Excel data tables (What-If Analysis, owner decision 2026-11-24, `docs/decisions.md`).** A data table is stored as `<f t="dataTable" ref="B5:B11" dt2D=".." dtr=".." r1=".." r2=".." del1=".." del2=".."/>` on the first cell of its range, with an empty formula body, and a plain cached value on every cell of the range. SheetJS drops those attributes and gives no `f`, so without this reading every cell of the range would load as a number constant and a scenario run could treat a computed table as inputs. The importer reads the attributes from the worksheet XML (a step after the shared formula restore, `src/import/dataTables.ts`; the element is matched under any namespace prefix, so `<x:f>` is read too), and `toModel` then sees a formula on each cell. The rules:
  - **Which cells.** Every cell in `ref` (the first cell alone when `ref` is missing) becomes a formula cell, each with the same text, no `arrayRange` (so the array-formula mark of 9.8 does not apply), and no constant. Their cached values are not used.
  - **The text** is what Excel shows between the braces, without the braces and without a leading `=`, `TABLE(row input,column input)`, with no space after the comma. One-variable with `dtr` false (a column of input values, the input cell is the column input): `TABLE(,r1)`. One-variable with `dtr` true (a row of input values, the input cell is the row input): `TABLE(r1,)`. Two-variable (`dt2D` true): `TABLE(r1,r2)`, `r1` the row input and `r2` the column input. An input whose `del1` (for `r1`) or `del2` (for `r2`) is true is written `#REF!` in that argument, as Excel shows it, for example `TABLE(,#REF!)`. `dt2D`, `dtr`, `del1` and `del2` are true for `1` or `true`. The cell references are kept as written, with no sheet name, because Excel allows input cells only on the sheet of the table.
  - **A data table that cannot be placed** (no input cell where one is needed, a `ref` that is not a cell range, or a range of more than 100 000 cells) gives `unreadable`, like a shared formula with no address.
  - **The mark.** HyperFormula 3.5.0 has no `TABLE` function, so the unsupported-function rule (9.1, criterion 1) marks each cell with "This cell uses TABLE, which Coldspot cannot calculate, so it cannot be tested.", and every cell that depends on one gets the `upstream` mark (9.3). No requirement text changes. Whether HyperFormula also fails to parse the empty argument of `TABLE(,A1)` (which would add the unreadable-formula mark of 9.7 first) was not checked, because the engine is not built; the tokenizer finds the call in the formula text either way.
  - **Not checked.** Only handcrafted packages were tried. A data table written by Excel itself was not run through the importer.

**Passing formulas to HyperFormula** (`engine/formula/normalize.ts`): the text handed to the engine is `'=' + toEngineFormula(formula)`, where `toEngineFormula` strips `_xlfn.` and `_xlws.` prefixes from function names (checked: HyperFormula fails to parse `_xlfn.XLOOKUP(`, "Parsing error"). The model text is never changed. The facade answers `formulaTextOf` from the model, not from `hf.getCellFormula`, which returns the engine's normalized text. The engine also rewrites some formulas, for example a static `OFFSET` range endpoint is folded into a plain range (`A1:OFFSET(A1,2,0)` read back as `A1:A3`, Decision 5), so the design never reads formula text back from the engine for display, comparison or classification. Classification (tokenizer, calls, table shape, names) always works on the model's text.

**Text constants.** HyperFormula parses string cell content: `"123"` becomes the number 123, `"007"` becomes 7, `"TRUE"` becomes true, `"=1+1"` becomes a formula, `"1/2/2020"` becomes a date, `"#N/A"` becomes an error. Loading text constants as-is would silently change the workbook. A leading apostrophe makes HyperFormula keep the text and strip exactly one apostrophe. Checked for `''`, `'abc`, `'`, `x'y`, `=1+1` and `#N/A`. So the engine loads and sets every text value as `"'" + text`, and error constants as their code string.

### Formula tokenizer and call extraction

`tokenizeFormula(text): FormulaToken[]` is lossless: concatenating `token.text` over the result gives the input. Token kinds: string literal (`"..."` with `""` escape), quoted sheet name (`'...'` with `''` escape), bracketed text (`[1]` or `[Table1]`), error literal, number, name or function name, operator, comma, semicolon, parenthesis, brace, whitespace.

`findFunctionCalls(tokens): FormulaCall[]` returns every call, nested ones included, as a flat list:

```ts
export type ArgSlot =
  | { kind: 'empty' }                          // comma written, nothing between
  | { kind: 'expression'; text: string };      // trimmed source text of the argument

export interface FormulaCall {
  name: string;          // upper case, _xlfn./_xlws. removed
  args: ArgSlot[];       // omitted arguments are simply not in this list
  start: number;         // offsets into the formula text
  end: number;
}
```

Commas inside nested parentheses, array constants (`{1,2;3,4}`), strings and quoted names do not split arguments.

### Name expansion (pure, 9.10, 9.11, 9.13 to 9.17)

`src/engine/formula/names.ts` follows defined names so that an unsupported function, an unusable name, a volatile function or a circular chain hidden behind a name is found. It is one walk that reports all four, and also whether any definition it visits contains a call to `INDEX` or `OFFSET` (used for 9.12), so the five name reasons of Decision 5 and the 9.12 check cannot disagree with each other. The walk follows the Name_Walk and Circular_Chain definitions of the requirements: the path of a Name_Walk is the chain of definitions followed from the used name to the definition now being followed, a walk is a Circular_Chain only when a definition uses a defined name that is already on that path, and a shared name that the walk reaches again by a different path is not a Circular_Chain.

```ts
export interface NameDefinition {
  name: string;               // as the workbook defines it
  scope: string | null;       // sheet name, or null for workbook scope
  text: string;               // the stored definition without '=', e.g. 'NOW()', 'Sheet1!$A$1', 'Rate*2', '7'
  usable: boolean;            // false when the definition is not loaded: the engine refuses to add the name, or
                              // adds it and its definition text reads back as an error (9.10, "load steps");
                              // a loaded name whose value is an error stays usable
}                             // a workbook definition of TRUE or FALSE that Decision 6 skips is not in the list

export interface NameUse { name: string; sheet?: string }   // a name token, with an optional sheet qualifier

export interface NameExpansion {
  name: string;               // the defined name the formula uses, spelled as the workbook defines it
  ownUnusable: boolean;       // the name itself is refused (9.10); the walk then ends at once and follows nothing
  unsupported: string[];      // unsupported functions found in the definitions visited, upper case, A to Z, once each
  volatile: string[];         // RAND, RANDBETWEEN, NOW, TODAY found there, A to Z, once each
  unusable: string[];         // refused names reached through definitions, not counting the name itself, A to Z, once each (9.14).
                              // A refused name never loads, so it is never on a Circular_Chain and never leads into one,
                              // and a circular name is always loaded, so it is never in this list
  circular: boolean;          // the walk reached a loaded name that was already on the path being followed (9.15);
                              // never true because of a refused name
  indexOrOffset: boolean;     // a definition visited by the walk contains a call to INDEX or OFFSET at any depth (9.12)
}

// Candidate names in a formula or definition text, in order of first appearance.
export function namesUsedBy(text: string): NameUse[];

// Sheet scope first (the qualifier's sheet if written, else `fromSheet`), then workbook scope.
// `fromSheet` is null for a workbook-scope definition, so only workbook scope is searched.
export function resolveName(
  use: NameUse, fromSheet: string | null, defs: readonly NameDefinition[],
): NameDefinition | undefined;

// One entry for each defined name the formula uses directly, sorted A to Z by `name` without
// regard to letter case. `isSupported` tells whether a function name can be calculated.
export function expandNames(
  formula: string, formulaSheet: string, defs: readonly NameDefinition[],
  isSupported: (functionName: string) => boolean,
): NameExpansion[];
```

- **What counts as a name token.** A name-or-function token that is not followed by an opening parenthesis, is not a cell address, a row or column reference, `TRUE` or `FALSE`, and is not inside a string, a quoted sheet name or brackets. A token that resolves in no scope is not a used name (an undefined name is an engine `#NAME?` error, not a mark; HyperFormula gave `#NAME?` for a name that uses an undefined name, checked).
- **Scope: workbook versus sheet.** A name used in a cell formula resolves on the formula's sheet first (a sheet-scoped name), then at workbook scope. This matches HyperFormula 3.5.0 in the cases run: a name scoped to the first sheet gave its own value on that sheet and the workbook value on the second sheet, and a name scoped to the first sheet only gave `#NAME?` on the second sheet. Names compare without regard to letter case (checked for one name). A name that is not in scope on the formula's sheet is not a use. A **workbook-scope definition** that uses a name resolves it at workbook scope only: HyperFormula gave `#NAME?` on both sheets for a workbook name that used a name scoped to one sheet, and used the workbook-scope name when both existed. The walk copies that rule. For a **sheet-scope definition**, HyperFormula 3.5.0 resolves a name inside the definition at workbook scope too, not on the definition's sheet first (observed in the container: with a workbook `BaseRate` of 10, a sheet-local `BaseRate` of 1 and a sheet-local `PayRate` of `BaseRate*2`, `=PayRate` on that sheet is 20, in every order the three definitions are added, and a direct `=BaseRate` on that sheet is the local 1). The walk follows the engine: **inside any definition, names resolve at workbook scope only; a name written directly in a cell stays local first.** This replaces the earlier assumption, which was untested and wrong. The tests are in `hyperformulaFacts.test.ts` ("PR #28 review round 2, blocking 1 (characterization)") and `names.test.ts` ("PR #28 review round 2, blocking 1"), and with a workbook `BaseRate` of `RAND()` the walk of `=PayRate` reports the volatile call. The cost, chosen by the owner on 2026-11-24 (Decisions, "Name bodies resolve at workbook scope"): on such a workbook the value differs from Excel, which would use the local name, and Coldspot says nothing about that. A sheet-qualified name inside a definition (`S!Tax`) is a parsing error in the engine (observed), so the walk's reading of it at workbook scope never meets a value.
- **Name defined with a formula, a reference or a value.** `text` is whatever the workbook stores. A formula (`NOW()`, `Rate*2`) is tokenized like a cell formula, so its function calls and names are found. A reference (`Sheet1!$A$1`) and a plain value (`7`) contain no call and no name, so the walk reaches nothing through them. A volatile function inside the referenced cell reaches the formula through the dependency graph and gives an `upstream` mark, not a name mark. HyperFormula accepted a name defined as `=NOW()` and evaluated cells that used it to a number (checked), accepted a name defined as `=S1!$A$1` and gave the cell's value (checked), and returned `#NAME?` for a name defined with `LOOKUP(...)` (checked). A name qualified with a sheet in a formula (`Sheet1!Rate`) was not run.
- **The walk** starts at each name `N` that the formula uses and resolves to a definition, with fresh state for each `N`. It is a depth-first search that keeps **two separate sets**, which is what separates a cycle from a diamond:
  - `onPath`: the definitions on the path being followed now (scope plus lower-cased name). A definition is added when the walk enters it and removed when the walk leaves it.
  - `finished`: the definitions the walk has entered and left. A definition is added when the walk leaves it and never removed.

  ```text
  start(N):                                              // N is a name the formula uses, resolved as above
    if N is not usable: ownUnusable = true; stop         // refused name: nothing to follow, never circular (9.10, 9.15)
    visit(N)

  visit(def):
    onPath.add(key(def))
    read def.text: each call to an unsupported function  -> unsupported
                   each call to RAND, RANDBETWEEN, NOW, TODAY -> volatile
                   a call to INDEX or OFFSET at any depth     -> indexOrOffset = true   (hasIndexOrOffsetCall)
                   (names upper-cased, _xlfn. and _xlws. prefixes removed first)
    for each name M used by def.text, in order of first appearance,
        resolved by the rules above (9.17), skipping a name that resolves to nothing:
      if M is not usable:            add M.name to unusable   // refused name: end this branch here, do not follow its
                                                              // definition, never look for it on the path, never circular
      else if key(M) is in onPath:   circular = true          // a loaded name already on its own path: end this branch here
      else if key(M) is in finished: skip                     // shared name reached again by another path: not circular
      else:                          visit(M)
    onPath.remove(key(def)); finished.add(key(def))
  ```

  A definition is visited once per walk, because `finished` stops a second entry. The walk always terminates, because every call to `visit` adds a definition that is in neither set, and the number of definitions is finite.
- **Circular chains (9.15, 9.16).** `circular` is set only when the walk reaches a loaded name that is in `onPath` (the repeated name is on its own path). A refused name is never looked up on the path, so it never sets `circular`. Cases:
  - A name that uses itself (`Z = Z+1`): entering `Z` puts it on the path, and its text uses `Z`, so `circular` is set.
  - Two names that use each other (`X = Y+1`, `Y = X+1`), used as `=X`: `X` and `Y` are on the path and `Y` reaches `X` again, so `circular` is set.
  - A used name that only leads into a cycle (`N = A+1`, `A = B+1`, `B = A+1`, used as `=N`): the path is `N`, `A`, `B`, and `B` reaches `A`, which is on the path, so `N` gets `circular` although `N` is not part of the cycle (9.15 says the used name that leads into a cycle is a Circular_Chain).
  - A diamond (`Top = L+R`, `L = C+1`, `R = C+2`, `C = NOW()`): `C` is reached from `L` and again from `R`. When `R` reaches `C`, `C` is in `finished` and not in `onPath`, so it is skipped and `circular` stays false. `NOW` is found once, through `C` (the volatile-through-name mark applies, the circular mark does not).
- **The walk does not stop at a repeated name (9.16).** When a name in `onPath` is reached, only that branch ends. The walk continues through every definition it has not yet visited, so the unsupported functions, volatile functions and unusable names found in the definitions visited before the repeat, and in the rest of the walk, are still reported, and each definition is applied once to 9.11, 9.13 and 9.14. The same holds at a refused name: only that branch ends, its definition is not followed, and the walk continues through every definition it has not yet visited (9.16).
- **Engine behavior seen for these shapes** (earlier defined-name checks, one small workbook each, Verification log): `X`/`Y` that use each other, a name that uses itself, and `N` that leads into a cycle all evaluated to `#CYCLE!`, and the diamond evaluated to a number. The marks follow the requirements and do not depend on this engine behavior.
- **A refused name is never circular, and a circular name is always loaded (9.10, 9.14, 9.15, glossary).** A refused name never loads, so the engine cannot see it as circular. The walk therefore ends a branch at a refused name without following its definition, never looks for it on the path, and never reports it as circular, whether the formula uses it directly or reaches it through a definition. Used directly, a refused name gives `ownUnusable` and nothing else for that name, so the cell gets the 9.10 mark for it and never a 9.15 mark for it, even when the name is written in a cycle of names. Reached through a definition, it is added to `unusable`, so the used name gets the 9.14 mark that names it, and no 9.15 mark comes from the refused name. A circular name is always a loaded name, so the `unusable` list never holds one, and a circular name reached through a definition is listed in no 9.14 mark. A loaded name that is on a cycle, used directly, gets the 9.15 mark and no 9.10 mark, because its definition is loaded. No filter runs after the walk: the refused names and the circular names are disjoint by construction. A used name whose own walk is circular keeps every other mark that the same walk finds: the 9.14 mark for a refused name, the 9.13 mark for an unsupported function and the 9.11 mark for a volatile function, each beside the 9.15 mark, because 9.15 and 9.16 apply those criteria to every definition that the walk visited. The 9.15 mark replaces only the unusable-name mark of 9.14 for the circular name, and a circular name is never listed in a 9.14 mark.
- **Names inside a definition resolve by the engine's scope rules (9.17).** The walk uses `resolveName` as described above, with a name written inside a definition resolved at workbook scope only (the engine does the same in every load order, PR #28 review round 2, blocking 1). That is the rule the engine applied in the runs listed under "Scope" (a workbook-scope definition did not see a sheet-scoped name, an unparsable definition was accepted and read back as an error, and some names were refused), so the walk and the engine cannot disagree on those cases.
- **From expansion to marks.** For each `NameExpansion` of a formula: `ownUnusable` gives an `unusableName` mark (9.10), `circular` gives a `circularName` mark (9.15), a non-empty `unsupported` gives one `unsupportedViaName` mark (9.13), a non-empty `unusable` gives one `unusableViaName` mark (9.14), and a non-empty `volatile` gives one `volatileViaName` mark (9.11). A name used twice in one formula gives one expansion. Two names give two expansions, and their marks of one reason are sorted A to Z by name (9.2). `indexOrOffset` gives no name mark: the table shape step reads it for 9.12 (Components, "Table shape").
- **Not checked.** The walk is built, with an independent reference walk in its tests, and follows the observations above. No run covered a refused name that is also written in a cycle of names, so what the engine does with one is not recorded, and the rule for it rests on the requirements and not on an observation. How HyperFormula resolves names inside a sheet-scoped definition was checked in PR #28 review round 2 (`hyperformulaFacts.test.ts`, "blocking 1 (characterization)"): a name inside any definition resolves at workbook scope, in every load order, and the walk follows that (owner decision 2026-11-24, "Name bodies resolve at workbook scope"). Not checked: names loaded through SheetJS (the `Ref` text), a sheet-qualified name in a formula, and any comparison with other spreadsheet programs (Excel would use the sheet-local name in such a body). Name comparison uses `toLowerCase()` for sheets and for names, and the case rule for names was checked in one case only.

### Table shape (pure, 9.12)

`src/engine/formula/tableShape.ts` decides whether the table argument of a `VLOOKUP` or an `HLOOKUP` (the second argument of either call) is one of the forms that 9.12 marks: a reference or range of exactly one cell, a defined name that refers to exactly one cell, a chain of defined names whose final definition refers to exactly one cell, an argument that contains a call to `INDEX` or `OFFSET` anywhere in it, or a defined name, used as the table argument or anywhere inside it, whose definition (or a definition on its chain of names) contains such a call. It reads the argument text, and the stored text of the definitions that the Name_Walk visits, from the tokenizer, because values cannot tell: `calculateFormula` returned the plain scalar 10 for a one-cell range, a one-cell reference, a name that points to one cell, and a one-cell `INDEX` or `OFFSET` result alike, and the scalar 5 for a literal (Verification log). It works on the formula text alone, and does not need the engine's own parse result, which matters because some of these forms are parsing errors in the engine (Decision 5).

```ts
// 'oneCell': a reference or range of one cell, or a name (or chain of names) that ends in one cell reference.
// 'containsIndexOrOffset': the argument contains a call to INDEX or OFFSET at any depth, or uses a loaded, non-circular
//                          defined name whose Name_Walk visits a definition that contains such a call, whatever size it returns.
// 'other': anything else, including ranges of several cells and whole rows or columns.
export type TableShape = 'oneCell' | 'containsIndexOrOffset' | 'other';

export function tableShape(
  slotText: string, formulaSheet: string, defs: readonly NameDefinition[],
): TableShape;
```

1. Tokenize the slot text and trim whitespace tokens at both ends.
2. **A call to `INDEX` or `OFFSET` anywhere in the argument (9.12 form c).** Scan the **whole token stream** of the argument, at any depth: as the whole argument, inside a range expression (`A1:INDEX(A1:A5,3)`, `INDEX(A:A,1):INDEX(A:A,5)`, `OFFSET(A1,0,0,3,1):A5`, `A1:OFFSET(A1,2,0)`), or nested in another function (`IF(x,INDEX(...),A1)`, `N(OFFSET(...))`, `INDEX(...)+0`). A name token whose upper-cased text, with `_xlfn.` removed, is `INDEX` or `OFFSET`, and whose next token that is not whitespace is an opening parenthesis, gives `containsIndexOrOffset`. Tokens inside string literals, quoted sheet names and brackets are not read, and a defined name that is called `Index` and is not followed by a parenthesis is not a call. This step runs first and does not depend on whether the engine can parse the formula. A table argument that the engine cannot parse therefore carries the 9.12 mark and, from the parse failure, the 9.7 mark (Decision 5). The scan is the pure helper `hasIndexOrOffsetCall(tokens)` in `calls.ts`, which step 4 reuses on definitions. Steps 2 and 4 are checked before steps 3 and 5, and either one gives `containsIndexOrOffset`.
3. **A reference or range of one cell (9.12 form a).** Drop one sheet qualifier (`Sheet2!` or `'My Sheet'!`) at the front, because the requirement counts a one-cell reference on any sheet of the workbook. Remove dollar signs. Then:
   - One cell address (`B4`, `$B$4`, `b4`) gives `oneCell`.
   - Two cell addresses joined by `:` give `oneCell` when both corners have the same canonical address (column letters in upper case, row without a leading zero), so `A1:A1`, `$A$1:a1` and `Sheet2!$B$2:B2` give `oneCell`, and `other` when the corners differ. Column ranges (`A:A`) and row ranges (`1:1`) give `other`, judged by what is written and not by the sheet's used range.
4. **A defined name whose definitions contain an `INDEX` or `OFFSET` call (9.12, names).** For every defined name used anywhere in the argument (`namesUsedBy`, which skips strings, quoted sheet names, brackets and names that resolve in no scope), the reader calls `expandNames` on the argument text (its `isSupported` argument is not read here, so a function that returns true is passed). `expandNames` makes the Name_Walk of "Name expansion" for each used name. While it follows a name into its definition it scans that definition's token stream with `hasIndexOrOffsetCall`, at any depth, exactly as step 2 scans the argument, and it does the same for every definition reached through a chain of names. An expansion with `indexOrOffset` true and `circular` false gives `containsIndexOrOffset`. An expansion whose walk is a Circular_Chain is ignored here, even when a definition on the chain contains the call, because 9.12 does not mark a circular chain and 9.15 covers it with its own mark. A refused name is not followed (the walk ends its branch there and 9.10 covers it), so a used name that is refused, or a refused name that a chain reaches, adds nothing from its own definition. A name used inside the argument, as in `IF(x,Idx,A1)` or `Idx+0`, is covered as well as a name that is the whole argument.
5. **A defined name or a chain of defined names that ends in one cell (9.12, one cell).** When the argument is a single name token, the reader makes a Name_Walk, the same walk as in "Name expansion" (the `onPath` set, and the engine's scope rules of 9.17 through `resolveName` for the first name, which is the one written in the cell, so it is local first; every name written inside a definition resolves at workbook scope only, whatever the scope of the definition that holds it, as the engine does: owner decision 2026-11-24, "Name bodies resolve at workbook scope"):
   - The name must resolve to a definition that is loaded (`usable`). A name that does not resolve, or is not loaded, gives `other`.
   - A definition whose text is exactly one cell reference (rules 2 and 3 applied to the definition text, and only `oneCell` kept) gives `oneCell`.
   - A definition whose text is exactly one other name token continues the walk with that name, through any number of names.
   - A name that is already on the path of the walk makes the chain a Circular_Chain. The reader gives `other` and does not loop, because 9.12 does not mark a circular chain and 9.15 covers it with its own mark.
   - A definition of any other text gives `other`. A definition that contains an `INDEX` or `OFFSET` call has already given `containsIndexOrOffset` in step 4, so it never reaches this step.
6. Anything else gives `other`: an expression in parentheses, a union, a bracketed external reference, a literal, any other call that is not `INDEX` or `OFFSET`, and a name whose definitions hold no such call and do not end in one cell reference (for example a name for `Sheet1!$A$1:$B$2`, for `7`, or for `Rate*2`).

A `VLOOKUP` or `HLOOKUP` call gets the `oneCellLookup` reason when its second argument slot (the table, with the lookup value as the first) is an `expression` slot and `tableShape` returns `oneCell` or `containsIndexOrOffset`. The other arguments play no part. A formula with several such calls gets one mark if any of them qualifies. `LOOKUP`, `MATCH` and `XLOOKUP` are never marked by this reason.

- **The message** is exactly `Coldspot's formula engine can't calculate this lookup, so this cell is not tested.` It makes no claim about any other spreadsheet program, and the design makes none for this reason.
- **What was checked.** Three one-cell runs, listed under "One-cell VLOOKUP and HLOOKUP (9.12)" above and in the Verification log (the orchestrator's range-expression and `OFFSET` runs are recorded there too): a `calculateFormula` run by the orchestrator (the Verification log records an earlier re-run of it), a stored-formula run by the orchestrator (a reference on another sheet, a name, `INDEX` and `OFFSET`), and a stored-formula run by this agent over a name and a chain of two names. `VLOOKUP` and `HLOOKUP` returned `#VALUE!` over `A1:A1`, over `$A$1:$A$1`, over `Data!A1:A1`, over a name for one cell, over a chain of two names, over `INDEX(A1:C3,1,1)` and `OFFSET(A1,0,0,1,1)`, and also over `INDEX(A1:C3,0,1)` and `INDEX(A1:C3,1,0)`. `OFFSET` over a table of several cells returned values.
- **What was not checked.** Only the argument shapes listed were run. `HLOOKUP` over a one-row table with an index beyond its width was not run. `XMATCH` and `LOOKUP` are unsupported and were not run. Nothing was compared with any other spreadsheet program. The parenthesised and nested forms were run only as far as the range-expression run of Decision 5 shows, and the design reads them from the text and not from the engine. A table that is a defined name whose definition is an `INDEX` or `OFFSET` call, or a chain of names that ends in one, was not run in the engine, so what HyperFormula 3.5.0 returns for it is not recorded, and the scan of definitions in step 4 is not code yet.
- **More cautious than the engine.** Marking every `OFFSET` table is more cautious than HyperFormula 3.5.0 requires: multi-cell static `OFFSET` tables returned values, and a cell reference in a size or offset argument of `OFFSET` is a parsing error, so a scenario run cannot change the size of an `OFFSET` result in this engine version (Decision 5). It is kept because the shape reader works on the formula text and does not evaluate anything, and because a later engine version may accept references there. The size of an `INDEX` result can follow input cells in this engine, because it reads `INDEX` with cell-based arguments.
- With the mark attached, 10.6 applies: the `#VALUE!` HyperFormula returns is not reported as an error-value Finding, and a scenario output on the cell returns a cannot-test result. A table of one cell is sorted, so no Lookup_Warning arises from it.

### Volatile reach (pure analysis term, 9.9, 9.11, 7.4)

A formula cell has **volatile reach** when it carries its own `volatile` or `volatileViaName` reason, or when it reads, through any chain of precedents (defined names followed through their definitions), a cell that carries one. Owner decision 2026-11-25, "Lookup arguments that read volatile cells". The term is used by the lookup argument rule below, by the `matchEmptyText` check, and by Property 10.

- **A formula or argument reads a cell** when its text names that cell, or a range that holds it, directly or through a defined name whose definition reads it. Names are followed through their definitions, and a relative reference is taken from the formula's own cell.
- **Known first.** `volatile` and `volatileViaName` come from the formula text and the name expansion, and no argument is evaluated for them. Volatile reach, and the volatile result of each name an argument uses, are therefore found in a pass of their own, before the own reasons that evaluate arguments (`matchEmptyText`) and before the lookup order check run (`analyze` step 1, below).
- **It is not the `upstream` reason.** `upstream` names one marked cell and comes from every kind of root. Volatile reach follows only the volatile roots, whatever other reason a cell carries, so a cell that reads both a volatile cell and another cannot-test cell has volatile reach even when its one `upstream` reason names the other cell.

### Lookup classification (pure)

```ts
export type ArgValue =
  | { type: 'number'; value: number }
  | { type: 'boolean'; value: boolean }
  | { type: 'text'; value: string }
  | { type: 'error' }
  | { type: 'empty' };                         // empty cell, or present-but-empty slot

export type RequiredOrder = 'ascending' | 'descending' | 'none';
export interface LookupClass { approximate: boolean; requiredOrder: RequiredOrder; }

export function classifyLookup(name: string, args: ReadonlyArray<ArgValue | 'omitted'>): LookupClass;
```

Truth table implemented (numbers refer to the requirements):

| Call | Argument | Approximate | Required order |
| --- | --- | --- | --- |
| VLOOKUP, HLOOKUP | 4th omitted | yes (11.2) | ascending |
| | 4th empty, FALSE or 0 | no | none |
| | 4th anything else (TRUE, non-zero number, text, error) | yes | ascending |
| MATCH | 3rd omitted | yes (11.3) | ascending |
| | 3rd number greater than 0, TRUE, text, error | yes | ascending |
| | 3rd number less than 0 | yes | descending |
| | 3rd 0, FALSE or empty | no | none |
| LOOKUP | any | yes (11.4), and the cell also carries the `unsupportedFunction` mark (9.1) | ascending |
| XLOOKUP | match_mode -1 or 1, or search_mode 2 or -2 | yes (11.10) | see below |
| | search_mode 2 | | ascending (11.12) |
| | search_mode -2 | | descending (11.12) |
| | match_mode -1 or 1 with search_mode 1, -1 or omitted | yes | none, so no warning (11.13) |
| | anything else | no | none |

A separate pure function covers 11.18:

```ts
// True only for a MATCH call whose third argument has a text value of length zero.
// Not true for an omitted argument, a present-but-empty slot, or a reference to an empty cell.
export function hasEmptyTextMatchType(name: string, args: ReadonlyArray<ArgValue | 'omitted'>): boolean;
```

A call is warned about only when `requiredOrder !== 'none'` and the lookup vector is not sorted in that order. The warning does not depend on whether the cell carries a Cannot_Test_Mark (11.1). XLOOKUP booleans and text in the mode arguments match none of the listed values and give the "anything else" row; HyperFormula returns #VALUE! for them (checked for an empty reference), so the cell shows up as an error Finding.

`selectLookupVector(name, args, matrix)` returns the searched values per 11.17: first column for VLOOKUP, first row for HLOOKUP, the lookup vector for the 3-argument LOOKUP, the first row (if the array is wider than tall) or the first column for the 2-argument LOOKUP, and `lookup_array` for MATCH and XLOOKUP. For a MATCH or XLOOKUP array with more than one row and more than one column the first column is used (HyperFormula returns #N/A for such a MATCH, read in `doMatch`).

The range matrix comes from `calculateFormula('=' + argText, sheetId)` evaluated at load. **`calculateFormula` always evaluates at A1 of the given sheet and HyperFormula 3.5.0 has no variant that takes an address** (pinned in `hyperformulaFacts.test.ts`, "PR #28 review round 2, blocking 3 (characterization)": `=ROW()` and `=COLUMN()` give 1 anywhere, and `=INDEX($H$1:$H$20,ROW(),1)` reads H1). So before an argument (the lookup mode and every other argument) is evaluated, each argument-less `ROW()` and `COLUMN()` in it is replaced by the row and column number of the formula cell the call is in, written as a plain number. `ROW(A5)` and `COLUMN(B2)`, with an argument, are unchanged. A mode argument such as `INDEX($H$1:$H$20,ROW(),1)` in a cell copied down then reads its own row. Other position-dependent forms, for example `INDIRECT` in R1C1 relative style, stay unhandled; the spec names none of them. Owner decision 2026-11-24 ("Lookup mode at the formula cell"). The code comes with task 16.3. Checked shapes: `A1:A4`, `T!A1:A2`, a named range, `A:A` (clipped to used rows), `1:1`. Results are cached per (sheet, substituted range text): that key identifies the evaluated matrix only. A sort verdict is not a property of the matrix, because two `MATCH` calls over the same ascending `$A$1:$A$3`, one with mode `1` and one with `-1`, need opposite verdicts, and `VLOOKUP` and `HLOOKUP` can select different vectors from one matrix. So any cached verdict is keyed by (sheet, substituted range text, selected vector, required order), and the matrix itself may be cached under the shorter key. The substituted text is the argument text after each argument-less `ROW()` and `COLUMN()` has been replaced by the formula cell's numbers, so two copied formulas whose original text is identical but whose substituted ranges differ (for example `FILTER($A$1:$A$8,$B$1:$B$8=ROW())` in two rows) are evaluated and judged separately, and a sort verdict is never reused across them (11.9). An argument that fails to evaluate gives a `not sorted` verdict only if the range itself evaluated to an error value; if evaluation throws, the call yields no warning and no crash (see Error Handling).

**Computed range arguments, volatile arguments and rectangular modes (PR #29 review round 1, owner decisions 2026-11-25).** Three rules refine the evaluator above, each tested in `src/engine/analyze/lookups.round1b.test.ts`.
- *Computed lookup ranges* ("Computed lookup ranges", test "decision A"). A range argument that is neither one plain reference (as `declaredShape` reads it) nor one defined name is evaluated as `calculateFormula('=ARRAYFORMULA(' + substitutedText + ')')`, so it yields the array that the engine computes when the argument sits inside a function such as `FILTER`. A standalone `=A1:A3*1` gives the scalar 3, which hid the unsorted `3,1,2` in `=FILTER(B1:B3,B1:B3>=MATCH(2,A1:A3*1,1))`. Whether `ARRAYFORMULA` matches the engine's array mode was pinned first: `calculateFormula('=ARRAYFORMULA(A1:A3*1)')` returns the matrix `3,1,2`, the same three values the engine uses inside `FILTER`, so the owner's fallback (skip the order check for computed ranges) is not used. The origin substitution and the cache key are those of the plain text, since the wrapper is a function of that text. A plain reference or name range is evaluated as before. Limit: the same `MATCH(2,A1:A3*1,1)` in a plain cell is read by the engine as one value (implicit intersection, `#N/A`), but it is judged as the array and so also warns. One more engine fact is relied on: that `ARRAYFORMULA` evaluates its argument in array mode in HyperFormula 3.5.0.
- *Volatile lookup arguments* ("Volatile lookup arguments", test "decision B"). A lookup call with a call to `RAND`, `RANDBETWEEN`, `NOW` or `TODAY` (the set of the volatile mark, `VOLATILE_FUNCTIONS` in `ownReasons.ts`) in any argument gets no order check, and none of its arguments is evaluated by the lookup analysis. The cell is already marked volatile, so it is unprovable anyway, and one draw is no longer shared across copied cells. Cost: no lookup warning on those calls. An argument that uses a defined name whose definition calls one of those four functions, directly or through the names its definition uses, counts as volatile too, and so does an argument that reads a cell with volatile reach. Both are covered by the next paragraph.
- *Rectangular lookup modes* ("Rectangular lookup modes", test "decision C"). In the evaluator (`evaluateArg.ts`), an argument that evaluates to a matrix of more than one cell is an error value, as the engine's `#VALUE!` for a rectangular mode, so the 11.12 rule applies: an approximate call warns when the keys are unsorted and the function requires an order for the mode that results, whatever the top-left cell holds. The required order stays function-specific: a rectangular `XLOOKUP` `search_mode` requires none, so it adds no warning (task 17.15, Property 23). A matrix of one cell reads as that cell. The mark analysis shares the evaluator and reads the same value. Cost: a cell already showing `#VALUE!` can also get a lookup warning.

**Lookup arguments that read volatile cells or use volatile names (owner decisions 2026-11-25, "Lookup arguments that read volatile cells" and "Lookup arguments that use volatile names").** The volatile-argument rule above is extended twice. First, a lookup argument is also treated as volatile when it reads a cell with volatile reach (Components, "Volatile reach"). An argument reads a cell when its text names that cell, or a range that holds it, directly or through a defined name whose definition reads it, with names followed through their definitions and relative references taken from the formula's own cell. Second, a lookup argument is treated as volatile when it uses a defined name whose definition calls `RAND`, `RANDBETWEEN`, `NOW` or `TODAY`, directly or through the names its definition uses. That is the same walk as the `volatileViaName` reason (Components, "Name expansion"), with names inside a definition resolved at workbook scope, so the argument's name result is read from the expansion of each name the argument uses, per argument and not only per cell. Such an argument is not evaluated. The call gets no order check and no lookup warning, and a `MATCH` whose match type argument is such an argument gets no `matchEmptyText` mark. This holds for every argument, so a table, search vector or return range that holds a volatile-reach cell, or uses a volatile name, removes the order check too. Volatile reach and the volatile-name result are therefore known before the own reasons that evaluate arguments (the `matchEmptyText` check) and before the lookup order check run (`analyze` steps 1 and 5). Named example for cells: `A1:A3 = 1, 2, 3`, `H1 = IF(RAND()<0.5,"",0)`, `B1 = MATCH(2,A1:A3,H1)`. `B1` carries no `matchEmptyText` mark and no lookup warning on any load. Its reasons are exactly `upstream` naming `H1`, the same on every fresh load (7.4). Named example for names: a name `M` defined as `IF(RAND()<0.5,"",0)`, `A1:A3 = 1, 2, 3`, `B1 = MATCH(2,A1:A3,M)`. `B1` carries `volatileViaName` naming `M` and no `matchEmptyText` mark, the same on every fresh load (7.4). Without these rules one load would add `matchEmptyText` and another would not, because the argument is evaluated at load. Cost: no lookup warning and no empty-text mark on those calls, and the cell is already unprovable through its volatile precedent or its volatile name.

**Computed lookup ranges are judged on the load-time values (11.9).** Module `src/engine/analyze.ts` (step 5 of `analyze`, with `selectLookupVector` and `warnings.ts`) owns this. When the lookup range is computed by a formula (for example cells that hold `=B1*2`, or a range expression), the sort verdict is taken from the values that the range evaluates to in the workbook as loaded, with no Input_Assignment applied. The verdict is made once, inside `load`, and stored with the Findings. `run` never re-evaluates ranges or rebuilds Findings, so a Scenario_Run that changes an input and so changes a computed range during the run does not change a Lookup_Warning (this is also 11.8). The example test "computed lookup range" in the Testing Strategy cites 11.9, and Property 23 covers it with computed ranges in its generator.

### Sort order (pure)

```ts
export type SortValue =
  | { t: 'empty' } | { t: 'number'; v: number } | { t: 'text'; v: string }
  | { t: 'boolean'; v: boolean } | { t: 'error' };

export function compareValues(a: SortValue, b: SortValue): -1 | 0 | 1;
export function isSortedAscending(values: readonly SortValue[]): boolean;
export function isSortedDescending(values: readonly SortValue[]): boolean;
```

- Rank for ordering: number, then text, then boolean (11.14). Numbers compare numerically. Text compares by `toLowerCase()` code units. `false` is less than `true`.
- Empty values are skipped. A text `""` is text, not empty (Decision 4).
- Ascending: no value is less than the one before it. Descending: no value is greater than the one before it (11.15).
- Any `error` value makes both functions return false (11.16).
- A list with at most one non-empty value is sorted both ways.

### Cycles and propagation (pure)

- `findCycles(nodes, edges): CellKey[][]` returns the groups of cells that reach themselves: strongly connected components with more than one node, and single nodes with a self edge (Tarjan). The engine builds `edges` from `getCellPrecedents` restricted to cells whose value is a cycle error, and follows a named-expression node (a precedent that is a defined name) through to the cells that the name refers to, so that every node is a workbook cell. Ranges are expanded to the cycle-valued cells inside them.
- `propagateMarks(roots, dependentsOf)` returns, for every cell that depends on a marked cell (including a cell that has an own reason), the nearest marked cell it was reached from, found by breadth first search from the roots in sheet order and then row-major order. The `upstream` reason names that cell.

### Engine facade

```ts
export class FormulaEngine {
  load(model: WorkbookModel, notices: Finding[]): LoadOutcome;   // keeps the active workbook on 'partial'; orders notices with the engine Findings
  run(request: ScenarioRequest): ScenarioOutcome;   // throws ScenarioRejection; throws an engine fault when the restore fails (7.9)
  formulaTextOf(sheet: string, address: string): string | undefined;
}
```

**`load` steps**

1. `planLoad(model)`: pure. Returns the sheets that cannot load. If there are any, return `{ status: 'partial', ... }` and build nothing.
2. Build the named-expression list: `TRUE`, `FALSE`, then workbook names. Skip `TRUE` and `FALSE` in any case and scope. The `nameConflict` Findings for those skipped names are recorded after the engine is built, in the loop that adds the workbook names (Decision 6). A workbook name is added to the engine **after the build**, one at a time inside a `try`, with `addNamedExpression(name, '=' + toEngineFormula(Ref), scope)`, and the facade reads the stored definition back with `getNamedExpressionFormula`. Passing a refused name in the `namedExpressions` argument of the build call throws and stops the whole build (checked: the names `Chain1` and `Chain2` threw `NamedExpressionNameIsInvalidError` at build, and the reason they are refused was not examined), so only `TRUE` and `FALSE` go in at build time (Decision 6). That adding names after the build re-evaluates the cells that use them was observed for `TRUE` and `FALSE` only, so a load test covers a workbook name (Testing Strategy). A definition is **not loaded** (`usable: false`) in exactly the cases that 9.10 states, all observed in HyperFormula 3.5.0: the engine **refuses to add the name** (`addNamedExpression` throws: `isItPossibleToAddNamedExpression` is false, checked false for `A1`, `R1C1`, `1abc`, `a b` and true for `Valid_Name`, `x.y`, and adding `1abc` threw `NamedExpressionNameIsInvalidError`; a relative reference such as `S1!A1` threw `NoRelativeAddressesAllowedError`; a second name that differs only in letter case threw `NamedExpressionNameIsAlreadyTakenError`), or the engine **adds the name but cannot read the definition**: the stored definition reads back as `=#ERROR!` because the text does not parse (`=1+` and `=S1!A1:` were accepted and then read back that way). A definition that the engine adds and can read is **loaded**, including one that refers to a sheet the workbook does not contain. In the check run for this revision, `=Nope!$A$1`, `=Nope!$A$1:$B$2` and `=Nope!$A$1+1` were accepted both at build time and after it, `getNamedExpressionFormula` read each back as written, and the name's value was `#REF!` ("Sheet does not exist"), so these are loaded and a cell that uses one gets an error-value Finding. The test is therefore on the **stored definition text** (a definition whose text reads back from the engine as an error is not loaded) and not on the name's value, because a loaded name whose value is an error stays loaded, as 9.10 says. Cells that use a name that is not loaded get the `unusableName` reason (9.10). A definition is passed as `'=' + toEngineFormula(Ref)`, the same normalization that cell formulas get (it removes the `_xlfn.` prefix from function names), so the same function behaves the same in a cell and in a name: a name defined as `_xlfn.XLOOKUP(...)` is usable, and a cell that uses it gets the value that the same call written in a cell gets (Decisions, 2026-11-24, "Defined name formula prefixes"). A named-formula test covers this.
3. Build the sheet arrays. Sheet insertion order follows JavaScript object key order, which puts integer-like names first (checked: `b, 2020, a, 1` came out as `1, 2020, b, a`). Sheet ids for local names are therefore computed from `Object.keys` of the actual object, never from the model order. A formula cell whose text calls `OFFSET` and uses a defined name that has a sheet-scoped definition on any sheet (the name compared ignoring letter case, read from the tokens of the formula, so a name inside a string literal does not count) is built empty, and its load content is kept for the write of step 5. HyperFormula 3.5.0 throws "There is no AST with such key in the cache" when such a cell is loaded before the names exist (Verification log, "Sheet-scoped names with OFFSET"). Owner decision 2026-11-25, "Sheet-scoped names with OFFSET".
4. `buildFromSheets(sheets, config, namedExpressions)` with `licenseKey: 'gpl-v3'`, `maxRows: 1048576`, `maxColumns: 16384`, `chooseAddressMappingPolicy: new DenseSparseChooseBasedOnThreshold(0.8)` (dense for well-filled sheets, sparse for sparse ones; `config.ts` holds it as plain data, `{ policy: 'threshold', threshold: 0.8 }`, and the adapter builds the object), and `nullDate: { year: 1904, month: 1, day: 1 }` when `date1904` is set. Why the policy: under the default address mapping, a sheet holding one number at `XFD1048576` ran HyperFormula out of memory (4 GB, one run by the orchestrator). With the threshold policy the same sheet built in 40 ms with 60 MB heap, and with `AlwaysSparse` in 38 ms with 60 MB, one run each. A pin test in the container (task 15.1) builds that sheet through the adapter and shows the build time. Speed on dense sheets under the threshold policy is not measured; task 25.6 times a dense sheet near the size limit. Other options keep their HyperFormula defaults, which were not reviewed one by one (see the Verification log).
5. **Write the deferred formula cells, then re-set array (spill) formulas** (after every name is added). First, the deferred formula cells of step 3 are written with their load content in one `batch`, after every workbook name has been added (also when a scoped name was refused or skipped). The re-set below runs after that write. A throw in that write is a load fault like any other (step 7). Then the re-set: HyperFormula 3.5.0 builds an array formula before the names exist, so a multi-row result keeps the dependencies it had then (observed in the container: with a workbook `Cutoff` of 100 and a sheet-local `Cutoff` of `S!$C$1` (C1 = 2), a multi-row `=FILTER(A2:A4,A2:A4>Cutoff)` loads as `#N/A`, because it used the workbook name, and stays `#N/A` after C1 changes; a scalar `=SUM(FILTER(...))` is correct, and passing the names at build time loads the right value but still does not follow C1). The loader therefore writes back into its anchor cell, with the content it was loaded with and in one `batch`, every formula cell that the engine reports as part of an array (an adapter method over HyperFormula's `isCellPartOfArray`), whether or not the model carries an `arrayRange` for it, so the engine rebuilds its dependencies. The engine's answer decides for every formula cell, annotated or not, so a scalar formula is not written even when the model stores it with a one-cell `arrayRange` (a scalar `SUM(FILTER(...))` stored with `arrayRange: 'B2'` writes nothing), and the re-set stays bounded to array formulas. `loadContent` is not changed. `cellKinds` keeps one entry per model cell and one range box per `arrayRange`, and nothing else: load adds no box for a spill (owner decision 2026-11-24, "Spill cells come from the engine"). Two queries on `LoadedWorkbook` give the answers that tasks 16 and 17 use. `cellKind(sheet, address)` is the model's kind first (a listed cell, or a cell of an annotated array range), and a cell the model does not list is a formula only if the live engine reports it as part of an array (`isCellPartOfArray`), so a blocked spill leaves an explicit constant a constant, a one-cell annotation does not hide the rest of its spill, a `ROW()`-dependent spill is covered, and the answer follows the engine after a scenario changes a spill. `holdsArrayFormula(sheet, address)` (the array-formula mark of 9.8) is true for a formula cell that lies in an annotated array range or that the engine reports as part of an array, whatever size the result has (one match, no match and `#N/A` included). The engine reports the footprint a spill was built with: observed in `hyperformulaFacts.test.ts` ("PR #28 review round 6 (characterization)"), a `FILTER(A2:A4,A2:A4>2)` that gives two rows is reported on B2, B3 and B4, so the empty B4 inside the footprint reads as a formula; a blocked spill reports its anchor only, and a scalar `SUM(FILTER(...))` reports nothing. Tests through `loadWorkbook` (task 15.3, `loadWorkbook.test.ts`, "PR #28 review round 2, blocking 2", "PR #28 review round 3, blocking 1", "PR #28 review round 4, blocking 1 and 2" and "PR #28 review round 5, blocking 1 to 4"): the multi-row case gives 3 and 5 on load and 5 alone after C1 becomes 4, with or without `arrayRange` in the model, the scalar case gives 8 and then 5 and is not written, annotated or not, an annotated multi-row array is still written, an array formula that uses no name is re-set when the workbook has an unrelated ordinary name and keeps its value, an unannotated multi-row `FILTER` reads as a formula on every cell the engine reports and as empty outside it, a blocked spill keeps `B3` a constant, a `ROW()`-dependent spill covers D4 and D5, a one-cell annotation still covers B3, a spill with one match or no match keeps its array status, the queries follow a `setCells` that grows, shrinks and empties a result, and `loadContent` is unchanged. Owner decisions 2026-11-24 ("Re-set spill formulas after names load" and "Spill cells come from the engine"). If the re-set does not give these values, stop and report to the owner.
6. `analyze(candidate, model)` produces the marks, the Findings and the metadata: `cellKinds` (the load-time map of each sheet's constants and formula cells and annotated array ranges, as `loadWorkbook` builds it, used with the engine through the `cellKind` query by validation), `loadContent` (the exact content each constant was loaded with, used by restore and its read-back), `sheetKeys` (lower-cased sheet name to model sheet name), and `marks` (the reasons per cell). `analyze` reads `cellKinds`, `cellKind` and `holdsArrayFormula` from the loaded workbook and does not rebuild them.
7. On success: destroy the old instance, make the candidate active, return `loaded`. If anything throws, destroy the candidate and rethrow (the host turns it into a `fault`). HyperFormula 3.5.0's `buildFromSheets` throws an internal error ("Unknown array") when one formula spills over its own range (a cycle, for example `A1 = SORT(A1:A3)`) and another formula reads that range as an array (for example `B15 = A1:A3` or `B15 = A1:OFFSET(A1,2,0)`), so such a load fails with the `load_exception` fault like any other build exception and the active workbook stays as it was (owner decision "Cyclic spill read as an array", 2026-11-25).

**`analyze` steps**

1. For each formula cell: tokenize, find calls, find external references and used names. **Volatile pass first.** Before any argument is evaluated, find the `volatile` and `volatileViaName` reasons of every formula cell (from the formula text and the name expansion step) and follow `getCellDependents` from those cells, through ranges and names, to every cell that reads one. The result is the set of cells with volatile reach (Components, "Volatile reach"). The same pass keeps, for each name the formula uses, whether the name expansion found a volatile function in its definition chain (the `volatile` list of `NameExpansion`), so a lookup argument that uses such a name can be recognized without evaluating it. A lookup argument that has a volatile call, reads a cell in that set, or uses a defined name whose definition chain calls a volatile function is skipped by the two steps that evaluate arguments: the `matchEmptyText` check below and the lookup order check of step 5 (owner decisions 2026-11-25, "Lookup arguments that read volatile cells" and "Lookup arguments that use volatile names"). Then compute the own reasons of Decision 5: `unparsable`, `arrayFormula` (the `holdsArrayFormula` query on the loaded workbook, not the model's `arrayRange` alone: a formula cell that lies in an annotated array range, or that the live engine reports as part of an array, gets the reason, so an unannotated spill is covered, for the anchor and every other cell the query reports), `unsupportedFunction` (calls in the formula text), `externalFile`, `volatile` (calls in the formula text), the five name reasons `unsupportedViaName`, `unusableName`, `circularName`, `unusableViaName` and `volatileViaName` (the **name expansion step**: `expandNames(formula, sheet, defs)` finds every defined name the formula uses and walks its definition and the definitions of the names that definition uses, with cycle protection, ends its branch at a refused name without following it and never reports a refused name as circular, Components "Name expansion"), `matchEmptyText` (from the value of the third argument of each `MATCH`), and `oneCellLookup` (the **table shape step**: `tableShape` of the table slot of every `VLOOKUP` and `HLOOKUP`, Components "Table shape", which marks all three shapes of 9.12: a one-cell table, a table argument that contains an `INDEX` or `OFFSET` call anywhere, and a defined name used as or inside the table argument whose definition or chain of names contains such a call). The marks are collected as a set of reasons per cell and then sorted into the order of 9.2 with `compareReasons`.
2. Propagate marks through `getCellDependents` and add `upstream` reasons.
3. **Error values (10.1, 10.6).** For each formula cell that carries **no** mark at all (own or upstream): read the value. An error value that is not part of a cycle gives an `errorValue` Finding, with the message of 10.7. A marked cell gives no `errorValue` Finding, whatever its engine value is, including the `#VALUE!` that HyperFormula returns for a `VLOOKUP` or `HLOOKUP` over a table that 9.12 marks, in any of its three shapes: a one-cell table (a reference or range of one cell, a name for one cell, or a chain of names that ends in one cell), a table argument that contains an `INDEX` or `OFFSET` call anywhere, or a defined name, used as or inside the table argument, whose definition (directly or through a chain of names) contains such a call. This follows 10.1 ("in a cell that carries no Cannot_Test_Mark") and 10.6.
4. **Cycles (10.3).** Cycle values go through `findCycles` and give one `circularReference` Finding per group naming every cell of the group, including a cell that carries a mark, sorted in tab order of the sheets (the index in `model.sheets`, not the engine's sheet id) and then by row number and column number, with the message of 10.8. A cell in a group is reported by this Finding and by no `errorValue` Finding, whether or not it carries a mark (10.3). A cell that only depends on a cycle, and is not in it, is not named in the group, whether the cycle is one cell that refers to itself or several cells. If it is unmarked and its value is an error, it gets an `errorValue` Finding with the code it shows: `#CYCLE!` for a plain dependent, another code for a dependent that shows one (`#N/A` for `=IFERROR(A1,NA())`). If its value is not an error (`=IFERROR(A1,0)`), it gets none. The message of step 3 does not say where an error started, so it is true for a cell that reads another error cell or a constant error (10.7). The group holds only workbook cells: the edges follow named-expression nodes through to the cells they refer to, so a name `LoopCell` that refers to `Sheet1!$A$1`, used in `Sheet1!A1`, gives the group `Sheet1!A1` and no entry for the name (10.3, 10.8).
5. For each formula cell with lookup calls, marked or not: classify, evaluate the lookup vector, and add a `lookupWarning` if required. A call with a volatile function in any argument, with any argument that reads a cell with volatile reach, or with any argument that uses a defined name whose definition chain calls a volatile function (step 1), gets no order check and no warning, and none of its arguments is evaluated. A `LOOKUP` cell therefore gets its mark from step 1 and its warning from this step (11.1, 11.4).
6. Sort Findings: by kind order, then sheet order, then row-major, then `compareReasons` for `cannotTest` (reason rank, then the defined name or file name A to Z without regard to letter case).

**What can coexist on one cell.** A cell can carry several `cannotTest` marks (one per reason) and a `lookupWarning`. A cell with any mark carries no `errorValue` Finding. A cell in a cycle carries the `circularReference` entry, and a mark if one applies. The `lookupWarning` is independent of all of those.

**`run` steps**

1. `validateRequest` (pure, no mutation, runs inside the Engine_Worker before any write) checks every item, applying the order below. When it finds one or more invalid items it throws **one** `ScenarioRejection` that lists all of them, in request order. It does not stop at the first. Nothing has been written, so 8.6 holds, and no input is applied before every item has passed (8.7, 8.8, 8.9, 8.10).
2. `start = performance.now()`.
3. One `batch` writes each input: numbers and booleans as they are, `null` as empty (it clears a constant, which 8.x allows), text as `"'" + text`.
4. Read each output in the listed order (duplicates included). An output cell that is also an Input_Assignment in this request gives the value of the request, not an engine read (7.7): the adapter read rounds `0.30000000000000004` to `0.3` and maps a number the engine reads as non-finite, such as `1e-300`, to `#NUM!`, and neither is what the caller assigned. Every other output is read from the engine. A cell with marks gives `{ kind: 'cannotTest', reasons }`. An engine error gives `{ kind: 'error', code }`. A cell that is empty in the workbook gives `{ kind: 'value', value: null }`.
5. `runDurationMs = max(0, performance.now() - start)`.
6. In a `finally`, one `batch` restores every written address to its load-time constant from `LoadedWorkbook.loadContent` (`cellKinds` holds only the kind, so it is not the source; an address with no entry there is an empty cell and is restored to `null`). The facade then reads each restored address back with `getCellSerialized` and compares the result with the same `loadContent` entry, the exact content that load handed to the engine for that constant: a number or boolean as it is, a typed error constant as its code string (`'#N/A'`), text as `"'" + text` (so the text "#N/A" is `"'#N/A"` and differs from the typed error), and an empty cell as `null`. The comparison is strict equality on that content. `getCellValue` is not used, because with the engine defaults it rounds numbers (observed: 0.1 + 0.2 stored as 0.30000000000000004 reads back as 0.3, and 1.2345678901234567 as 1.2345678901) and returns a `DetailedCellError` object for an error constant that the engine recognizes, so a comparison with the imported value would raise `restore_exception` after a correct restore. `getCellSerialized` returned the exact load content for a high-precision number, a typed `#N/A`, the text "#N/A", booleans, apostrophe text, `"'"` and an empty cell (`src/engine/hyperformulaFacts.test.ts`, HyperFormula 3.5.0, default configuration). The read-back is the check of 7.2 and 7.9.The read-back comes after step 5, so it is not part of `Run_Duration`. The read-back is part of this design only: its cost was not measured.
7. **A failed restore fails the run (7.9).** If the restore batch throws, or any read-back differs from the load-time constant, the Scenario_Run has failed. The facade discards the outcome that steps 4 and 5 built, so no Cell_Results and no Run_Duration leave `run`, and it raises an engine fault with the code `restore_exception`. The state of the instance is unknown, so this is not a `ScenarioRejection`: the worker host answers with a `fault` response, the client treats it as a worker failure (Decision 1), terminates the worker, and rejects this run and every run that is waiting (13.2). The service then discards the workbook and its Findings and shows the engine failure message (13.6, Error Handling). A throw in steps 3 to 5 is also a failed run, handled the same way, and the restore of step 6 still runs first. If the restore and its read-back succeed, the fault keeps the recognized cause: an error that already carries a fault code, such as `network_disabled`, is raised with that code, and any other throw is raised with `run_exception`. If the restore or its verification read fails, the code is `restore_exception`.

**Validation (8.1 to 8.10).**

- First check: no workbook loaded gives the rejection `no_workbook` (8.5). It applies to the whole request and has no item entries.
- Otherwise every item is checked against **every check that applies to it**, every Input_Assignment in the order listed and then every Output_Cell in the order listed, and **every invalid item is listed once**, in that same order, with **every reason of every check it fails**, in the order of 8.1 to 8.9 (`ITEM_REASON_ORDER`). Checking an item never stops the checking of the same item or of the next.
- The checks, in the order in which their reasons are listed, are below. `sheetKey` and `parseCellAddress` are defined after this list.
  1. **Unknown sheet (`unknown_sheet`, 8.1).** The sheet is not a string, or its `sheetKey` is not in the loaded workbook. Applies to inputs and outputs. A sheet value that is not text names no sheet of the workbook, so it fails this check (8.1) and carries `unknown_sheet`, and it has no normalized form, so 8.7 leaves it out of the duplicate comparison. The entry names such a sheet as `sheet N is a TYPE` (8.1). N is the 1-based position of the item in the whole request, counting the Input_Assignments first in the order listed and then the Output_Cells in the order listed. For an Input_Assignment N is therefore its position in the list of Input_Assignments (the position that 8.7 states), and for an Output_Cell N is the number of Input_Assignments plus its position in the list of Output_Cells. N is a property of the request and does not depend on which other items are rejected. TYPE is the type of the value, built by the pure function `describeSheetValue(value, requestPosition)` in `src/model/rejections.ts`: a null value has no TYPE word and no article, and reads `sheet N is null`. An array is `array`, and any other value is its `typeof` name. For a TYPE word, `an` takes the place of `a` before an array and before any TYPE word that starts with a vowel, and `a` is used before every other TYPE word. So an array reads `sheet N is an array`. Examples: `sheet 3 is a number`, `sheet 3 is null`, `sheet 4 is an undefined`, `sheet 1 is an object`, `sheet 2 is an array`. Requests cross the worker boundary by structured clone, so a function or symbol cannot arrive.
  2. **Invalid address (`invalid_address`, 8.2).** `parseCellAddress(address)` fails. It judges the address text alone, so it does not depend on the sheet. Applies to inputs and outputs. An item whose sheet is missing and whose address is valid gets `unknown_sheet` only, and an item whose sheet exists and whose address is malformed gets `invalid_address` only. An item on an unknown sheet with an invalid address carries **both** reasons, listed in the order of 8.1 to 8.9, as 8.2 states.
  3. **Formula cell (`formula_cell`, 8.3).** Inputs only. The sheet exists, the address is valid, and the `cellKind(sheet, address)` query of the loaded workbook says the cell holds a formula (annotated array range cells and cells the live engine reports as part of a spill included).
  4. **Invalid value (`invalid_value`, 8.4).** Inputs only. The value is not a number, string, boolean or `null`. A number that is `NaN`, `Infinity` or `-Infinity` has the type number, so it is not an invalid value.
  5. **Duplicate assignment (`duplicate_assignment`, 8.7).** Inputs only. The check compares the **normalized form** of 8.7: the sheet name by the Formula_Engine's own case-insensitive comparison (`sheetKey`, which is `toLowerCase()`), together with the address in upper case with the dollar signs removed (the canonical address). An item is a duplicate when an earlier Input_Assignment has an equal normalized form. The comparison is made on that pair as text and does not need the sheet to exist, so two assignments to the same cell on a sheet that the workbook does not contain are duplicates when their normalized forms match, and the second one carries `unknown_sheet` and `duplicate_assignment`. An item whose address is not valid has no normalized form, so it is left out of the comparison and is never a first or a duplicate. An item whose sheet value is not text is also left out, as 8.7 states, so it is never a first or a duplicate (it still carries `unknown_sheet` from check 1).
  6. **Empty cell (`empty_cell`, 8.8).** Inputs only. The sheet exists, the address is valid, and `cellKind` gives neither a constant nor a formula there.
  7. **Non-finite number (`non_finite_number`, 8.9).** Inputs only. The value is a number and is `NaN`, `Infinity` or `-Infinity`.
- Some checks cannot fail together on one item, for example unknown sheet and formula cell, because checks 3 and 6 need an existing sheet and a valid address. An entry lists only the reasons that apply.
- For one Output_Cell only checks 1 and 2 apply. An output may name a formula cell, a constant cell or an empty cell, and may repeat.
- **Each entry names its item.** Every entry carries the list it belongs to (`inputs` or `outputs`), its position in that list counted from 1 (the first item of the list has position 1, as 8.7 states), its position in the whole request (`requestPosition`: the same number for an input, and the number of inputs plus its position for an output), the sheet and address as written, and its reasons. A sheet value that is not text is written as the phrase `sheet N is a TYPE` of 8.1 (`sheet N is null` for a null value, `sheet N is an array` for an array), with N the `requestPosition` (the position in the whole request, inputs first and then outputs, and not the position of the entry in `items`). An address value that is not a string is written as `<number>`, `<undefined>` and so on. No object is copied into the rejection. A `duplicate_assignment` entry also carries `firstPosition`, the position of the first Input_Assignment for the cell.
- **Which assignment is the first.** The first is the first Input_Assignment in the list with a valid address that has the same `sheetKey` and canonical address. It can itself be invalid for other reasons (a formula cell, an unknown sheet, an invalid value). It is listed for those reasons, and every later assignment to the cell is listed with `duplicate_assignment` as well as with its own other reasons.
- **What counts as an invalid value (8.4 and 8.9).** A value is valid when it is a number, a string, a boolean or `null`, and a number must also be finite. Anything else (`undefined`, an object, an array, a bigint, a function) gives `invalid_value`. Requests cross the worker boundary by structured clone, which keeps `NaN` and the infinities, so the worker sees them as sent. A JSON hop would turn them into `null`, which is why the protocol does not use one.
- **Formula cell (8.3).** The check uses the `cellKind` query of the loaded workbook (the model's `cellKinds` first, which includes every cell of an annotated array range, and for a cell the model does not list, the live engine's `isCellPartOfArray`), so validation needs the engine instance, which the worker holds. It never asks HyperFormula whether a cell can be set (it answers true for formula cells, checked). It does not depend on whether a Scenario_Run is in progress: validation runs first and a request is handled to the end before the next one starts, because the client sends one request at a time.
- **Empty cell (8.8).** An address that `cellKind` gives neither a constant nor a formula for is an Empty_Cell, including an address beyond the used range and a valid address of a hidden sheet that holds nothing. A cell holding a zero-length text constant is a constant, so it is a valid target (Empty_Cell definition in the glossary). `null` may be assigned only to a constant cell, where it clears the constant for the run.

**Sheet key (8.1, 8.7).** `sheetKey(name) = name.toLowerCase()`. This is the function HyperFormula 3.5.0 itself uses to compare sheet names (`SheetMapping.canonicalizeSheetName`, read in the `commonjs` build). It was also observed: `getSheetId('sheet1')` finds `Sheet1`, `getSheetId('ÉA')` finds `Éa`, `getSheetId('STRASSE')` does not find `straße`, and adding `sheet1` beside `Sheet1`, or `é` beside `É`, throws `SheetNameAlreadyTakenError`. Using the same function means the facade and the engine cannot disagree about which sheet is meant. The facade maps the key to the model's sheet name once, at load, in `sheetKeys`, and `planLoad` already rejects a workbook with two sheets whose keys are equal (`duplicate_name`), so the map is one to one. Requirement 8.1 now says the sheet is compared with the sheets of the workbook in the same way as 8.7, and 8.7 says the Formula_Engine uses its own case-insensitive comparison, and this key is that comparison. Under it `ß` and `SS` are different sheets, as they are in HyperFormula. Non-ASCII case folding here follows HyperFormula and is unchecked against Excel. A sheet name that is not a string has no key and is an unknown sheet.

**Address grammar (8.2).** `parseCellAddress(text: unknown)` in `src/model/address.ts` is pure and returns `{ ok: true, column, row, canonical }` or `{ ok: false }`. It never throws.

```text
address = [ "$" ] column [ "$" ] row
column  = 1*3 letter          letter = "A".."Z" / "a".."z"   (ASCII only)
row     = nonzero *digit      nonzero = "1".."9"   digit = "0".."9"   (ASCII only, no leading zero)
```

- The text must be a string and match the grammar exactly. It is not trimmed, so spaces, tabs and line breaks make it invalid.
- The column value is read in base 26 with A as 1, and must be from 1 (`A`) to 16 384 (`XFD`), so the column letters run from `A` to `XFD` in either letter case. The row value is the number the digits spell and must be from 1 to 1 048 576. The row has **no leading zero**, as 8.2 states.
- The canonical address is the column letters in upper case followed by the row number, without dollar signs, so `a1`, `A1`, `$A$1`, `$a1` and `A$1` are one cell. Dollar signs may be present or absent in either place.
- Invalid by the grammar: a range (`A1:B2`), R1C1 notation (`R1C1`, `R[1]C[1]`), a whole row (`1:1`) or column (`A:A`), a column or row alone (`A`, `1`), a sheet prefix (`Sheet1!A1`), a dollar sign in another place (`A1$`, `$$A1`), non-ASCII letters or digits, and empty text. Note that `RC1` is the valid A1 address of column RC, row 1, because it fits the grammar.
- Invalid by the grammar or the limits: a row with a leading zero (`A01`, `A001`, and `A0` and `A00`, whose row is zero), a row above 1 048 576 (`A1048577`), a column above `XFD` (`XFE1`, and `AAAA1` fails the three-letter rule). Valid at the edges: `A1`, `XFD1048576`.
- **Leading zeros.** 8.2 says a row number with a leading zero, such as `A01`, is not a valid address, so the parser rejects it. This replaces the earlier design choice to accept `A01` as `A1`.
- A pure function is easy to test: a round trip from `(column, row, dollar placement, letter case, zero padding)` to text and back (Property 14's generator uses it), and a table of near misses.

**Duplicates are listed one by one.** Every Input_Assignment for one cell after the first is listed with `duplicate_assignment`, one entry for each. Each entry names the sheet and address as written in that assignment, its own position and the position of the first assignment. Three assignments to one cell give two entries.

**Outputs.** The same sheet key and canonical address are used to resolve outputs. An Output_Cell may repeat, and may name a cell that is also an input (7.6, 7.7).

### Protocol

```ts
// src/worker/protocol.ts  (all members are structured-clone safe)
export type EngineRequest =
  | { id: number; type: 'load'; model: WorkbookModel; notices: Finding[] }
  | { id: number; type: 'run'; request: ScenarioRequest };

export type EngineResponse =
  | { id: number; type: 'loaded'; summary: WorkbookSummary; findings: Finding[] }
  | { id: number; type: 'partial'; partialLoad: PartialLoadMessage }
  | { id: number; type: 'ran'; outcome: ScenarioOutcome }
  | { id: number; type: 'rejected'; rejection: ScenarioRejection }
  | { id: number; type: 'fault'; fault: Fault };

export interface Fault { category: 'engine' | 'import' | 'protocol'; code: FaultCode; }
export type FaultCode =
  | 'load_exception' | 'run_exception' | 'restore_exception'
  | 'out_of_memory' | 'license' | 'unexpected_message'
  | 'network_disabled';    // a call to a Disabled_Network_API threw (5.6, 16.8); new code of this design

export type ImportRequest = { id: number; type: 'import'; bytes: ArrayBuffer; fileName: string };
export type ImportResponse =
  | { id: number; type: 'imported'; model: WorkbookModel; notices: Finding[] }
  | { id: number; type: 'import_rejected'; rejection: ImportRejection }
  | { id: number; type: 'fault'; fault: Fault };
```

- `bytes` is sent as a transferable. It is the one member that is not plain data (`isPlainData` rejects an `ArrayBuffer`); every other member of every valid message passes `isPlainData`, including the `notices` of a `load` request. A `run` request carrying an invalid input is tested through the rejection path, not through `isPlainData`.
- **Import notices travel in the load message** (owner decision 2026-11-25, "Import notices travel in the load message"). The page sends the `notices` of the `imported` response unchanged in the `load` request. The engine worker host passes them to `FormulaEngine.load(model, notices)`, which orders them with the engine Findings in the Finding order. The page does not merge them.
- A `rejected` response is a normal answer that leaves the worker healthy. A `fault`, a worker `error` or `messageerror` event, or a 10 000 ms timeout is a worker failure. A browser Worker gives the client no termination signal, so the client cannot tell a termination it did not cause from silence: a worker that ends without an `error` or `messageerror` event is seen as a request with no answer, which is the 10 000 ms timeout (owner decision 2026-11-25, "Worker termination, IAC-620 calls and the lockdown scan"). The client's own `terminate()` call after a failure stops a worker and is not a failure kind.
- Library `Error` objects are caught in the worker host and mapped to a `FaultCode`. Their `message` text is dropped.

### Client

```ts
export interface EngineClient {
  load(model: WorkbookModel, notices: Finding[]): Promise<LoadOutcome>;
  runScenario(request: ScenarioRequest): Promise<ScenarioOutcome>;   // the call later features use
  readonly generation: number;                                       // increments on each new worker
}
// runScenario rejects with ScenarioRejectedError (carries one ScenarioRejection: either
// 'no_workbook' for the whole request, or a list of EVERY invalid item, inputs first and
// then outputs, in request order, each with every reason of every check it fails; nothing was applied)
// or EngineFailureError (carries an EngineFailure).

export type EngineFailure =
  | { kind: 'worker_error' }
  | { kind: 'timeout'; afterMs: 10000 } | { kind: 'fault'; code: FaultCode }
  | { kind: 'unsupported_browser'; missing: 'Web Workers' };
```

State machine:

| State | Event | Next | Effect |
| --- | --- | --- | --- |
| `idle` (no worker) | `load` or `run` | `starting` | create worker. If `Worker` is undefined, fail with `unsupported_browser` (13.5) |
| `ready` | request | `ready` | post message, start 10 s timer |
| any | matching response | `ready` | clear timer, settle promise |
| any | `error`, `messageerror`, `fault`, timer fires | `failed` | terminate worker, reject every pending request with the failure, emit one failure event |
| `failed` | next `load` | `starting` | new worker, `generation + 1` |

`WorkbookService` listens for the failure event and applies the discard rule.

### Workbook state (pure reducer)

```ts
export interface WorkbookState {
  phase: 'empty' | 'loading' | 'ready';
  current: LoadedWorkbook | null;         // kept while loading and after rejection or partial load
  partialLoad: PartialLoadMessage | null;
  rejection: ImportRejection | null;
  engineFailure: EngineFailure | null;
}
```

| Event | Result |
| --- | --- |
| `openStarted` | `phase: loading`, clear `partialLoad`, `rejection`, `engineFailure`, keep `current` (14.6: the partial entry lasts until the user opens another file) |
| `importRejected(r)` | `rejection = r` (any `ImportRejection`, including `import_timeout`, `read_timeout`, `fetch_timeout` and `fetch_failed`), `phase = current ? ready : empty` (3.8, 3.9, 3.13) |
| `loaded(w)` | `current = w`, `phase = ready` (1.5) |
| `partial(m)` | `partialLoad = m`, `current` unchanged, `phase = current ? ready : empty` (1.6, 3.8, 3.9) |
| `engineFailed(f)` | `current = null`, `partialLoad = null`, `engineFailure = f`, `phase = empty` (13.1, 13.6) |

`LoadedWorkbook` holds the summary and the Findings (import notices plus engine Findings), so replacing it replaces both (1.5, 14.1).

### UI components (React only)

- `DropZone`: accepts a drop or a file picker selection. Passes `File[]` to the service.
- `SampleList`: lists the manifest, shows the label "Invented test material" for each entry (2.2).
- `WorkbookSummary`: file name, sheet names with hidden marking, formula cell count per sheet (1.4).
- `FindingsPanel`: renders the view model from `buildFindingsView(findings, partialLoad)` (pure). Groups in fixed order: cannot test, lookup warning, error value, circular reference, name conflict, out of scope (14.3). Rows show sheet, address, formula text and the message (14.2). A cell that has Findings of several kinds appears once in each matching group, for example a `LOOKUP` cell over an unsorted range is a row under "cannot test" and a row under "lookup warning". A cell with several cannot-test reasons has one row per reason, in the order of 9.2 (Decision 5). Rows are never merged, and each carries its own message. With no Findings it shows "No Findings were found. This does not mean any rule has been tested." (14.4). It has no pass state and no success wording (14.5). The Partial_Load_Message is its own entry labelled as about the file that failed to load fully, above every other group (14.6).
- `MessageBanner`: import rejections and engine failures.

### Samples

- `src/samples/manifest.ts` is the only source of sample paths:

  ```ts
  export const SAMPLE_WORKBOOKS = [
    { id: 'commission-basic', label: 'Commission plan', fileName: 'commission-basic.xlsx',
      description: 'A small invented commission sheet.' },
    { id: 'findings-tour', label: 'Findings tour', fileName: 'findings-tour.xlsx',
      description: 'An invented workbook that shows each kind of Finding.' },
  ] as const;
  ```

- `fetchSample(id, signal)` builds `import.meta.env.BASE_URL + 'samples/' + fileName` from a manifest entry only, and calls `fetch` with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `mode: 'same-origin'`, and `signal` (the `AbortController` of the attempt, Decision 14). It takes no free-text input, so no Workbook_Data can reach the URL (16.3).
- The files are generated by `scripts/make-samples.ts` from typed fixtures and committed, so they are reviewable and reproducible. The fixtures are invented. The generator sets the file's title property to "Invented test material". The tour workbook exercises: an unsorted approximate `VLOOKUP`, an unsupported function (`RANK`), a `LOOKUP` over an unsorted range (both a cannot-test mark and a lookup warning on one cell), a reference to another file, a circular pair, a division by zero, a defined name `TRUE`, a volatile function (`NOW`), an array formula, a `MATCH` with an empty-text third argument, a defined name whose definition uses `LOOKUP`, a pair of defined names that use each other, and a `VLOOKUP` over a table of one cell. Array formulas, external links and a macro part are written as raw package XML by the generator, because they are not reliably produced through the SheetJS write API. That was not checked.
- The generator is not part of the shipped app and runs in the dev container.
- The sample workbooks are the input of the planned build test for the SheetJS tarball (Planned tasks), so they must exist before that test can run. The tour workbook is also the check that the macro, pivot table and external link notices work on a real package.

### Scaffolding assumptions (design level only)

- Every node, npm and test command runs as `docker compose run --rm dev <command>`. The dev server runs as `docker compose run --rm --service-ports dev npm run dev -- --host`.
- `package.json` pins exact versions with no ranges, and declares `"license": "GPL-3.0-only"`. Versions are chosen at scaffolding time. SheetJS is the one dependency that is a tarball URL with an exact version in it (Decision 11), and its integrity hash lives in `package-lock.json`. Latest on the npm registry when this was drafted: fast-check 4.11.0, vitest 5.1.1, @playwright/test 1.65.1, eslint 10.15.0, typescript-eslint 8.73.0, @vitejs/plugin-react 6.3.0, jsdom 31.0.1, @testing-library/react 16.3.3 (plus the pinned React 19.3.1, Vite 8.3.8, TypeScript 7.0.2, HyperFormula 3.5.0 in `docs/decisions.md`). These are candidates, not selections. The Playwright Docker docs named 1.64.1 when they were read, and 1.64.1 is the version that ran in Decision 13, so the Playwright pin must be chosen together with the image build and checked against both.
- Scripts: `typecheck`, `lint`, `test` (single run, no watch), `build`, `test:e2e`.
- `check_app` in `local-ci/gate.sh` runs, inside a snapshot of the committed head, `docker compose` with that snapshot as the project directory and executes `npm ci`, `npm run typecheck`, `npm run lint` and `npm test`. It must fail with exit 1 when Docker is unavailable, because a gate must not pass on code it never ran. The gate is wired in the same change that adds `package.json` or `src/`. A fresh snapshot directory means a fresh named `node_modules` volume per run, so each run installs from the lockfile. The exact command shape belongs to the tasks phase.
- The browser tests need Chromium and its system libraries. The current image (`node:26.13.1-bookworm-slim`, user `node`) has neither. Decision 13 plans extra build steps in the `dockerfile_inline` of `compose.yaml`, run as root during the build, with the runtime user staying `node`. The gate's app check runs the whole e2e suite (`npm run test:e2e`) after the unit tests.
- The gate's `npm ci` downloads the SheetJS tarball from `cdn.sheetjs.com`, so a gate run needs that host reachable. The tarball is not vendored, and this dependence is an accepted risk guarded by the integrity hash in the committed lockfile (Decision 11).

### Planned tasks to carry into the tasks phase

These are notes for the tasks phase, not a task list. The tasks phase decides the order, the sizes and the wording, and each landing follows the one-issue, one-branch, one-pull-request rule.

- **Scaffold the Vite, React and TypeScript app in the dev container**: `package.json` with exact versions and `GPL-3.0-only`, `tsconfig`, ESLint with the `no-console` and restricted-globals rules of this design, Vitest, fast-check, and the `typecheck`, `lint`, `test`, `build` scripts. A test for 15.2 that accepts the SheetJS tarball URL (Decision 11).
- **Wire `check_app` in `local-ci/gate.sh`** in the same change that first commits `package.json` or `src/`, so typecheck, lint and test run on the committed head and exit 1 on failure (15.4 to 15.6). The gate fails once app code is committed until this is done.
- **Install SheetJS 0.20.x from the CDN tarball with its integrity hash**: `docker compose run --rm dev npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` (or the then-current 0.20.x), commit `package.json` and `package-lock.json` (the committed lockfile makes the pinned hash the one npm verifies), check the `integrity` value in the lockfile and the license field of the installed package, and record both in the pull request. Do not vendor the tarball: the dependence on `cdn.sheetjs.com` is an accepted risk (Decision 11).
- **Test the SheetJS build against the sample workbooks**: after the sample workbooks exist, run the installed build against every sample workbook and repeat the behaviors that were only observed on a handcrafted file: `sheetStubs` keeps formula cells without a cached value, `xlfn` keeps `_xlfn.`, a trailing comma in a formula survives, shared formulas expand, hidden and very hidden sheets and sheet-local defined names are read, array formula ranges are skipped as results, macro, pivot table and external link parts are found through `CFB.read` entry names, a password-protected container is reported, and truncated, text and empty input are rejected. Also run it once through the Vite worker bundle in the browser test, and time and measure memory on a 10 MiB workbook. A failing observation changes the importer or this design, not the test.
- **Add Playwright and Chromium to the dev image** (Decision 13): extra build steps in `compose.yaml`, one pinned version shared with `package.json`, browsers in the image, `init` and `ipc` options, and a smoke test that launches Chromium as the `node` user. The CSP canary, the no-network-request test (16.11) and the worker CSP test depend on it. The decision is recorded in `docs/decisions.md` (2026-11-21, browser tests in the dev image).
- **Netlify `_headers` file and the CSP source**: `src/security/csp.ts`, the Vite plugin that emits `dist/_headers` with the single `/*` rule, dev and preview headers, the production meta tag, the test-only static server in `e2e/`, and the release check on the first Netlify deploy (`curl -sI` of the page and the worker script).
- **Check that `npm ci` refuses a SheetJS tarball that does not match its integrity hash** (the tarball is not vendored, Decision 11). Method, at design level, nothing in the repo changes: in the dev container, copy the project (without `node_modules`) to a throwaway directory under `/tmp`. First run `npm ci` there with the real lockfile and confirm it exits 0. Then alter the `integrity` value of the `xlsx` entry in the copied `package-lock.json` (or serve a modified tarball from a local server and point the copied lockfile's `resolved` URL at it), run `npm ci` again, and confirm it exits non-zero with an integrity error and installs nothing. If it does not refuse, the pin gives no protection and the gate needs another check (for example a script that hashes the tarball). Record the commands and the result in the pull request. Until this is run, the design does not say that the check passes.
- **Bounded read and fetch** (Decision 14): `boundedBytes` with a 15 second timer for a `File` read (a race, late result discarded) and for a sample fetch (`AbortController`, late result discarded), per-attempt state so a retry starts from the beginning, the `read_timeout` and `fetch_timeout` rejections, the Import_Worker created only when bytes are in hand, and tests with a fake clock and fake `File` and fetch at 14 999, 15 000 and 15 001 ms, with the late result arriving after a second open.
- **Import timeout and size rejection**: the 30 second timer starts when the bytes are posted to the Import_Worker, `import_timeout` comes only from the client timer (the worker has no timeout response), and the MiB message for `too_large`, with tests at 10 485 760 and 10 485 761 bytes and a slow read of up to 15 seconds that does not time out the import.
- **Address parser and scenario validation**: `parseCellAddress` with the grammar of "Address grammar (8.2)" and its table of near misses, then one rejection per request that lists every invalid item once, inputs then outputs, each with every failed check in the order of 8.1 to 8.9, 1-based positions and first positions for duplicates, `no_workbook` with no entries, sheet key canonicalization, and the tests for several invalid items, items that fail several checks, duplicates (also on a missing sheet), empty cells and non-finite numbers.
- **Marks and Findings**: the thirteen steps of 9.2 as the reasons of Decision 5 (one mark per reason, several marks per cell, marks of one reason sorted A to Z by name), `LOOKUP` always unsupported, `INDIRECT` unsupported, `OFFSET` unmarked, the name expansion step (unsupported, unusable, volatile and circular reasons through names and chains, with the path set and the finished set kept apart, 9.10, 9.11, 9.13 to 9.17, with a circular name never listed in a 9.14 mark, and with a refused name ending its branch and never circular), the table shape step and the `oneCellLookup` reason for `VLOOKUP` and `HLOOKUP` (9.12: one-cell reference or range, a name or chain of names that ends in one cell followed by the Name_Walk, an `INDEX` or `OFFSET` call anywhere in the argument, a name whose definition or chain of names contains such a call, with the 10.6 interplay and the 9.7 plus 9.12 marks together on a table that the engine cannot parse), a test that runs the one-cell lookup cases as formulas stored in cells of a loaded workbook, including a chain of names (the orchestrator's stored-formula run and this agent's chain run were made in throwaway scripts, not in the repo), and the Findings view with a cell appearing in several groups.
- **Error-value and circular-reference messages (10.7, 10.8)** (the authoritative description of these tests; the Testing Strategy and task 16.2 refer to it): one test asserts the exact text of every `ErrorCode` (ten strings). One asserts the circular-reference text for one, two and three cells and for a sheet name with a space. Checks on wording apply to the fixed words only: for the error-value messages the whole text, and for the circular-reference messages the text with the cell names removed, which names no spreadsheet program and holds no dash. A separate test shows that workbook-supplied names survive verbatim, with a sheet named `Excel` giving `Excel!A1` in a one-cell message. An ordering test builds a workbook whose tab order puts `Ops' Q1` before `2026` (the engine numbers `2026` first) and a cycle through `Ops' Q1!B4`, `Ops' Q1!Z4`, `Ops' Q1!AA4`, `Ops' Q1!B10` and `2026!A1`. It asserts the message (`... Ops' Q1!B4, Ops' Q1!Z4, Ops' Q1!AA4, Ops' Q1!B10 and 2026!A1 ...`, with the space and apostrophe written as the 9.3 builder writes them) and the order of `Finding.cells`, in tab order and then numeric row and column order, so `Z4` comes before `AA4` (a sort on the column letters as text would put `AA4` first) and `B10` follows `AA4`. Real-engine tests cover an unmarked cell that reads an error cell (`B1 = A1`, `A1 = 1/0`, both reported with `#DIV/0!` and the same text), an imported error constant (`A1` holds `#DIV/0!` as a value, `B1 = A1`: `B1` gets the `#DIV/0!` Finding and `A1` gets none), the same constant read through `B1 = IFERROR(A1,0)` (no Finding for `B1`, because its own value is not an error), the formula `=#CYCLE!` in an unmarked cell outside any cycle (an `errorValue` Finding with `#CYCLE!` and its approved text, and no `circularReference` Finding), a cell that reads a one-cell self-reference (`A1 = A1`, `B1 = A1+1`: `B1` gets `#CYCLE!` and no group entry), a dependent of that cycle with a value that is not an error (`C1 = IFERROR(A1,0)`: no `errorValue` Finding), a dependent that shows another code (`D1 = IFERROR(A1,NA())`: `#N/A` and the `#N/A` text), a cycle through a defined name (`LoopCell` refers to `Sheet1!$A$1` and `Sheet1!A1` holds `=LoopCell`: one `circularReference` Finding that names exactly `Sheet1!A1`, with the message of 10.8 and `Finding.cells` equal to `Sheet1!A1`), a group of two cells that each refer to themselves (one `circularReference` Finding, no `errorValue` Finding for either cell), and a marked cell in a cycle (named in the group, no `errorValue` Finding).
- **Summary count**: an array formula counts once in the per-sheet formula count (1.4).

## Data Models

### Workbook model

```ts
// src/model/workbook.ts
export type SheetVisibility = 'visible' | 'hidden' | 'veryHidden';

export type ErrorLiteral =
  | '#NULL!' | '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#NUM!' | '#N/A' | '#GETTING_DATA';

export type ConstantValue =
  | { type: 'number'; value: number }
  | { type: 'text'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'error'; code: ErrorLiteral };

export interface ConstantCellModel {
  address: string;               // canonical A1, upper case, no $
  kind: 'constant';
  value: ConstantValue;
}

export interface FormulaCellModel {
  address: string;
  kind: 'formula';
  formula: string;               // as SheetJS returns it with xlfn: true; no leading '='
  arrayRange?: string;           // present only on an array formula anchor, e.g. 'F1:F2'
}

export type CellModel = ConstantCellModel | FormulaCellModel;

export interface SheetModel {
  name: string;
  visibility: SheetVisibility;
  cells: CellModel[];            // non-empty cells only, sorted by row then column
}

export interface DefinedNameModel {
  name: string;
  scope: string | null;          // sheet name, or null for workbook scope
  reference: string;             // the stored text, e.g. 'Sheet1!$A$1' or '7'
}

export interface ExternalLinkModel {
  index: number;                 // 1-based, as written in formulas: [1]
  file: string | null;           // base name of the target, or null when unknown
}

export interface WorkbookModel {
  fileName: string;
  date1904: boolean;
  sheets: SheetModel[];          // file order, hidden sheets included
  names: DefinedNameModel[];
  externalLinks: ExternalLinkModel[];
}
```

Rules that make the model safe to clone and compare: it contains only objects, arrays, strings, finite numbers and booleans. Optional fields are omitted, never set to `undefined`. Cells are sorted, so deep equality is meaningful (4.3, 4.4).

### Load limits

`planLoad(model): { loadable: SheetModel[]; failed: FailedSheet[] }` marks a sheet failed when:

- its array allocation (number of rows up to the last used row plus the sum of used row lengths) is above `MAX_ALLOCATION` (2 000 000 slots). The count bounds the rows HyperFormula tracks. A lone cell at `XFD1048576` counts 1 064 960 slots (1 048 576 rows plus a row length of 16 384) and loads, because step 4 of the load steps sets the threshold address mapping policy. A sheet of 123 rows that each reach column `XFD` counts 2 015 355 slots and fails `too_large`;
- its name has the same sheet key as another sheet's name, where the key is `name.toLowerCase()` (HyperFormula refuses `s` when `S` exists, and `é` when `É` exists, checked, and it compares names with `toLowerCase()`, read in its source), or an address in its cells is outside the limits of 8.2 (columns A to XFD, rows 1 to 1 048 576).

`FailedSheet = { name: string; reason: 'too_large' | 'duplicate_name' | 'out_of_range' }`. This is the realistic source of a partial load (1.6).

### Summary and partial-load message

```ts
export interface WorkbookSummary {
  fileName: string;
  sheets: { name: string; visibility: SheetVisibility; formulaCellCount: number }[];
  // formulaCellCount = the number of formula cells of that sheet in the model. An array formula
  // counts once, however many cells its range covers: the model holds the anchor only, and the
  // other cells of the range are never counted (1.4). They still count as formula cells for
  // marks (9.8) and for the formula-cell check of 8.3.
}

export interface PartialLoadMessage {
  kind: 'partialLoad';
  fileName: string;                              // the file that failed to load fully
  failedSheets: { name: string; reason: FailedSheet['reason'] }[];
  text: string;                                  // plain-words message
}

export type LoadOutcome =
  | { status: 'loaded'; summary: WorkbookSummary; findings: Finding[] }
  | { status: 'partial'; partialLoad: PartialLoadMessage };
```

### Findings

```ts
// src/model/findings.ts
export interface CellRef { sheet: string; address: string; }

// One mark states exactly one reason (9.2). A cell can carry several marks.
export type CannotTestReason =
  | { type: 'unparsable' }                                   // 9.7
  | { type: 'arrayFormula' }                                 // 9.8
  | { type: 'unsupportedFunction'; functions: string[] }     // 9.1, 9.2, 9.6 (LOOKUP always); names sorted A to Z, once each
  | { type: 'unsupportedViaName'; name: string; functions: string[] }  // 9.13, one per name the formula uses
  | { type: 'externalFile'; file: string | null }            // 12.4, one per distinct file
  | { type: 'unusableName'; name: string }                   // 9.10, one per name; a refused name never also gets circularName
  | { type: 'circularName'; name: string }                   // 9.15, a loaded name only, never a refused name; not an unusable name, one per name
  | { type: 'unusableViaName'; name: string; unusable: string[] }      // 9.14, one per name; refused names sorted A to Z, once each, never a circular name
  | { type: 'volatile'; functions: string[] }                // 9.9 (RAND, RANDBETWEEN, NOW, TODAY), direct, sorted A to Z
  | { type: 'volatileViaName'; name: string; functions: string[] }     // 9.11, one per name the formula uses
  | { type: 'matchEmptyText' }                               // 11.18
  | { type: 'oneCellLookup' }                                // 9.12, VLOOKUP or HLOOKUP whose table is a one-cell reference or range,
                                                             // a name or chain of names that ends in one cell, or contains an
                                                             // INDEX or OFFSET call anywhere in the argument, or uses a defined
                                                             // name whose definition (or chain of names) contains such a call
  | { type: 'upstream'; upstream: CellRef };                 // 9.3

// The order of 9.2, as a rank for each reason. Used to list the marks of one cell, the Findings
// and the `reasons` list. It decides list order only and hides no reason. `circularName` is not an
// unusable name, so it has its own rank, right after `unusableName`, as 9.2 lists it.
export const CANNOT_TEST_RANK: Record<CannotTestReason['type'], number> = {
  unparsable: 1, arrayFormula: 2, unsupportedFunction: 3, unsupportedViaName: 4, externalFile: 5,
  unusableName: 6, circularName: 7, unusableViaName: 8, volatile: 9, volatileViaName: 10,
  matchEmptyText: 11, oneCellLookup: 12, upstream: 13,
};

// Marks of one cell are sorted by rank. Within a rank, marks that name a defined name or a file
// are sorted A to Z by that name, without regard to letter case (9.2, 12.4).
export function compareReasons(a: CannotTestReason, b: CannotTestReason): number;

export type ErrorCode =
  | '#NULL!' | '#DIV/0!' | '#VALUE!' | '#REF!' | '#NAME?' | '#NUM!' | '#N/A'
  | '#SPILL!' | '#ERROR!' | '#CYCLE!';

export type Finding =
  | { kind: 'cannotTest'; cell: CellRef; formula: string; reason: CannotTestReason; message: string }
  | { kind: 'lookupWarning'; cell: CellRef; formula: string; functions: string[]; message: string }
  | { kind: 'errorValue'; cell: CellRef; formula: string; code: ErrorCode; message: string }
  | { kind: 'circularReference'; cells: { cell: CellRef; formula: string }[]; message: string }
  | { kind: 'nameConflict'; name: 'TRUE' | 'FALSE'; scope: string | null; message: string }
  | { kind: 'outOfScope'; feature: 'macros' | 'pivotTable' | 'externalLink'; sheet?: string; message: string };
```

- `#CYCLE!` is Coldspot's code for HyperFormula's `CYCLE` error type. `#ERROR!` is its parse-failure type. The table `ERROR_TYPE_TO_CODE` in `cellResult.ts` maps `DIV_BY_ZERO`, `NAME`, `VALUE`, `NUM`, `NA`, `REF`, `CYCLE`, `SPILL`, `ERROR`. The mapping uses HyperFormula's `type` field, whose values were observed (`NAME`, `NA`, `VALUE`, `CYCLE`, `ERROR`, `REF`); the others come from the typings and were not each triggered.
- **A number that is not finite maps to `#NUM!`.** `toCellResult` turns an engine value that is a number but not finite (`NaN`, `Infinity`, `-Infinity`) into the error result `#NUM!`, and the adapter does the same for every value it reads, including each element of a `calculateFormula` matrix, so no non-finite number leaves the adapter and the plain-data check on a worker response holds. The reason: HyperFormula 3.5.0 reads some finite stored numbers back as `NaN` or infinity (observed: `1E-300` and `5E-324` read as `NaN`, `1.7976931348623157e308` as `Infinity`, while `1e-290` and `1e300` read as finite numbers within a relative 1e-9 of the stored value; `loadObservations.test.ts`). `#NUM!` is Excel's own code for a number that cannot be represented. The cost: a cell holding `1E-300` shows `#NUM!` even though Excel would show the number. The owner chose this on 2026-11-24 (Decisions, "Non-finite engine numbers"). The unit tests are in task 15.1.
- A `cannotTest` Finding holds one reason, so a cell with several reasons has several `cannotTest` Findings, one per reason. An `errorValue` Finding never exists for a cell that has any `cannotTest` Finding (10.6), and never for a cell that is in a cycle (10.3).
- `message` is built when the Finding is created, by pure builders in the same file (`src/model/findings.ts`), so tests can assert text directly. The message texts for each `cannotTest` reason are in the table in Decision 5. The texts of the `errorValue` and `circularReference` Findings are in the tables right after it in Decision 5, "Messages of the `errorValue` and `circularReference` Findings" (10.7, 10.8).
- The `lookupWarning` message follows 11.5: it names the function and states in plain words that the result of the lookup depends on the order of the data, so a person should check it. It names no spreadsheet program. For one function it reads: `The result of this VLOOKUP lookup depends on the order of the data, so a person should check it.` When a cell has approximate lookups with several functions over ranges that are not sorted, one Finding names every such function once each, sorted A to Z and joined with the `listNames` helper, and reads: `The results of these MATCH and VLOOKUP lookups depend on the order of the data, so a person should check them.` This wording stays as it is.
- Out-of-scope texts: `This file has macros. Coldspot does not run macros.`, `Sheet "Sales" has a pivot table. Coldspot does not test pivot tables.`, `This file links to other files. Coldspot does not follow links to other files.`

### Scenario types

```ts
// src/model/results.ts
export type ScalarValue = number | string | boolean | null;     // null is an empty cell

export interface InputAssignment { sheet: string; address: string; value: ScalarValue; }
export interface OutputCell { sheet: string; address: string; }
export interface ScenarioRequest { inputs: InputAssignment[]; outputs: OutputCell[]; }

export type CellResult =
  | { kind: 'value'; value: ScalarValue }
  | { kind: 'error'; code: ErrorCode }                          // '#CYCLE!' for 10.4
  | { kind: 'cannotTest'; reasons: [CannotTestReason, ...CannotTestReason[]] };
                                                                // never equal to a value or error (9.5).
                                                                // Reasons are in CANNOT_TEST_RANK order.

export interface ScenarioOutcome { results: CellResult[]; runDurationMs: number; }
```

`CellResult` is a discriminated union, so a caller cannot read `cannotTest` as a pass without writing code for it (9.5).

### Rejections and failures

```ts
export type ImportRejection =
  | { code: 'bad_extension'; received: string; accepted: readonly ['.xlsx', '.xlsm'] }
  | { code: 'not_workbook' } | { code: 'unreadable' } | { code: 'password_protected' }
  | { code: 'too_large'; bytes: number; limitBytes: 10485760 }   // 3.5, message in MiB and bytes
  | { code: 'empty' }
  | { code: 'multiple_files'; count: number }
  | { code: 'import_timeout'; limitMs: 30000 }                    // 3.10
  | { code: 'read_timeout'; step: 'reading the file'; limitMs: 15000 }      // 3.11
  | { code: 'fetch_timeout'; step: 'fetching the sample'; limitMs: 15000 }  // 3.12
  | { code: 'fetch_failed'; step: 'fetching the sample' };       // 3.15 to 3.17

// The requirements' Scenario_Rejection (glossary): one rejection per request.
// 'no_workbook' applies to the whole request and has no item entries (8.5).
// Otherwise the rejection lists every invalid item, Input_Assignments first and then
// Output_Cells, in request order (8.10). Each item appears once, with the reason of every
// check that it fails, in the order of 8.1 to 8.9 (the order of ITEM_REASON_ORDER).
export type ItemReasonCode =
  | 'unknown_sheet'          // 8.1
  | 'invalid_address'        // 8.2
  | 'formula_cell'           // 8.3 (inputs only)
  | 'invalid_value'          // 8.4 (inputs only)
  | 'duplicate_assignment'   // 8.7 (inputs only)
  | 'empty_cell'             // 8.8 (inputs only)
  | 'non_finite_number';     // 8.9 (inputs only)

export const ITEM_REASON_ORDER: readonly ItemReasonCode[] = [
  'unknown_sheet', 'invalid_address', 'formula_cell', 'invalid_value',
  'duplicate_assignment', 'empty_cell', 'non_finite_number',
];

export interface RejectedItem {
  list: 'inputs' | 'outputs';
  position: number;                       // 1-based within that list (8.7: the first item has position 1)
  requestPosition: number;                // 1-based over the whole request, inputs first and then outputs (8.1)
  sheet: string;                          // as written when it is text. A value that is not text is written as
                                          // 'sheet N is a TYPE' (8.1), with N = requestPosition and TYPE the typeof name
                                          // ('array' for an array, 'an' before an array and before a vowel). A null
                                          // value reads 'sheet N is null', with no article. For example
                                          // 'sheet 3 is a number', 'sheet 3 is null', 'sheet 2 is an array'
  address: string;                        // as written; a value that is not a string is shown as '<typeof>'
  reasons: [ItemReasonCode, ...ItemReasonCode[]];   // every failed check, in ITEM_REASON_ORDER
  firstPosition?: number;                 // present exactly when reasons holds 'duplicate_assignment':
                                          // the position of the first Input_Assignment for the cell
}

export type ScenarioRejection =
  | { code: 'no_workbook' }                                                             // 8.5
  | { code: 'invalid_request'; items: [RejectedItem, ...RejectedItem[]] };              // 8.1 to 8.4, 8.7 to 8.10
```

- The eight reasons are the eight of the glossary: unknown sheet, invalid address, formula cell, invalid value, duplicate assignment, empty cell and non-finite number as item reasons, and no workbook loaded as the whole-request code `no_workbook`.
- An entry carries the sheet and address as written, so the text builder can name the sheet for `unknown_sheet`, the address for `invalid_address`, and the cell (sheet and address) for the others, as the requirements say. An item with several reasons is one entry with several reasons. A `duplicate_assignment` entry carries its own position and `firstPosition` (8.7). `invalid_request.items` is never empty.
- `describeRejection` writes one plain-words line per entry that names the list and position and every reason, so a request with several invalid items shows every one of them, and an item that fails several checks shows all of its reasons on one line.
- The `too_large` text is `This file is 12.50 MiB (13 107 200 bytes). The limit is 10 MiB (10 485 760 bytes).` The `import_timeout` text is `The file took too long to read (more than 30 seconds).` (3.10). The `read_timeout` text is `Stopped reading the file: it took longer than 15 seconds. You can open the file again.` (3.11). The `fetch_timeout` text is `Stopped fetching the sample: it took longer than 15 seconds. You can select the sample again.` (3.12). The `fetch_failed` text is `Stopped fetching the sample: the request failed. You can select the sample again.` (3.15).

`describeRejection` and `describeEngineFailure` (pure) produce the user text. The failure text names the failure, says the engine stopped, and asks the user to open the file again (13.1, 13.6). The same function and the same form of text serve a failure during a load and a failure during a Scenario_Run, including a no-answer timeout and a failed restore (7.9). Only the failure that it names differs. A `fault` (every `FaultCode`, including `restore_exception` and `network_disabled`) and a `worker_error` have the one generic internal-fault text, `The engine stopped because of an internal fault. Open the file again.`, which names no fault code (the code goes only to the console record, 16.5, 16.8). `timeout` has its own specific text, `The engine stopped because it did not answer within 10 seconds. Open the file again.` There is no termination text: a worker that ends without an `error` or `messageerror` event is a request with no answer, so it shows the timeout text. The generic and timeout texts were merged with `src/model/rejections.ts` and its tests.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

**Reflection.** Of the criteria classified as properties in the prework, these were merged: 6.1 and 6.2 (one TRUE/FALSE property); 7.1, 7.4, 7.5 and 7.8 (one "equals a fresh load" property, with empty assignment lists and duration checks in its generator); 8.1 to 8.4, 8.6, 8.8, 8.9 and 8.10 (one rejection property that lists every invalid item with every reason it fails, with duplicate assignment 8.7 kept apart because its generator, its "same cell" rule and its positions are different); 9.1, 9.4 and 9.5 (one "never passes" property); 9.2, 9.7 to 9.10 and 11.18 (one "each reason once, in the order of 9.2" property), with the name expansion of 9.11 and 9.13 to 9.17 and the table shape of 9.12 kept apart as properties of their own pure functions and then used by the composite property; 10.1 and 10.2; 10.3 to 10.5; 11.2, 11.3, 11.4, 11.6, 11.10 to 11.13 (one truth-table property); 11.1, 11.5 to 11.8 (one warning property); 14.2 and 14.3 and 14.5 (one view-model property); and the reducer criteria 1.5, 1.6, 3.8, 3.9, 14.1, 14.6 (one state property). 3.10 is a property over the import duration with a fake clock, and 2.5 and 3.11 to 3.17 are a property over the read and fetch duration and a fetch failure, including a bundled sample file that is not found (Property 35) with a fake clock. 2.4 is a property over file and sample bytes (Property 36). 11.9 is covered by Property 23 and a named example test. 1.1, 1.2, 2.1 to 2.3, 5.1, 5.2, 5.4, 15.x, 16.3, 16.9 to 16.11 are examples, smoke or integration checks, covered in the Testing Strategy.

### Property 1: Workbook model is plain data and survives transfer

For any valid `WorkbookModel`, `isPlainData(model)` is true, and `structuredClone(model)` is deeply equal to `model`.

**Validates: Requirements 4.3, 4.4**

### Property 2: Import preserves cells and formula text

For any SheetJS-shaped workbook object (with sheets, constants of every type, formulas containing quotes, strings, sheet names, `_xlfn.` prefixes, trailing commas, spaces and line breaks, array formula anchors whose range cells carry only a cached value and the same `F` range, and hidden sheets), `toModel` returns a model whose cell set equals the non-empty cells outside array ranges, whose constants have the same type and value, whose formula text equals the input text unchanged (line breaks as single `\n`), and in which no cell inside an array range appears as a constant.

**Validates: Requirements 4.1, 4.2, 1.3**

### Property 3: Tokenizer is lossless and argument slots are correct

For any formula text generated from a grammar of nested calls, strings, quoted sheet names, array constants and optional empty or omitted trailing and interior arguments, concatenating the token texts reproduces the input, and `findFunctionCalls` returns for each generated call the same name and the same slot list (`empty` versus `expression`, with omitted arguments absent).

**Validates: Requirements 4.2, 11.11**

### Property 4: The engine reports the model's formula text

For any workbook model, except one that triggers a library limit (a formula that spills over its own range, where another formula reads that range as an array, which makes HyperFormula 3.5.0's `buildFromSheets` throw "Unknown array"; owner decision "Cyclic spill read as an array", 2026-11-25), after load, `formulaTextOf(sheet, address)` returns exactly the model's formula text for every formula cell.

**Validates: Requirements 4.5**

### Property 5: Load preserves constants and defines every sheet

For any workbook model of constants (including text that looks like a number, `TRUE`, a formula, an error literal, or starts with an apostrophe, and the empty string) and simple supported formulas, with any mix of visible and hidden sheets and any sheet names (including integer-like names), after load every sheet name is present, every constant cell reads back with the same type and value, and every supported formula cell has a value. The exception: a typed `#NULL!` or `#GETTING_DATA` error constant loads as the text "#NULL!" or "#GETTING_DATA" (HyperFormula 3.5.0 has neither error), so the read-back expects text for those two codes. The value rule for a number is exact: for every generated finite number the value read back is the number within a relative tolerance of `1e-9` (no absolute tolerance, and exact equality for 0), or, where the engine reads a finite stored number as `NaN` or infinity, the error `#NUM!` (below about 1e-290 in magnitude and about 1.8e308; owner decision 2026-11-24, "Non-finite engine numbers"). The adapter and the result conversion apply the same rule to every element of a matrix, and the generator reaches both outcomes, which the test counts.

**Validates: Requirements 1.3, 5.5**

### Property 6: Summary matches the model

For any workbook model, `summarize(model)` lists the sheet names in model order, and each `formulaCellCount` equals the number of formula cells of that sheet in the model, where an array formula counts once however many cells its range covers (its other cells are not counted). For any SheetJS-shaped input with array formulas of any range size, the count after `toModel` equals the number of formula cells outside array ranges plus the number of array anchors.

**Validates: Requirements 1.4**

### Property 7: Bare TRUE and FALSE evaluate as booleans

For any formula template that places a bare `TRUE` or `FALSE` (in any letter case) as an operand or as a function argument, including the fourth argument of `VLOOKUP` and the third argument of `MATCH`, the loaded cell value is not `#NAME?` and equals the value of the same formula written with `TRUE()` or `FALSE()`.

**Validates: Requirements 6.1, 6.2**

### Property 8: Workbook names TRUE and FALSE do not change results

For any workbook that defines a name equal to `TRUE` or `FALSE` (any letter case, workbook scope or any sheet scope, any value), loading completes, the value of every cell that depends on the name directly or through other cells equals the value in the same workbook without those definitions (so no value computed from the workbook's definition remains once loading completes), and exactly one `nameConflict` Finding exists per definition. The comparison covers only the cells that depend on the name, directly or through other cells, and only when those cells are deterministic (no `RAND` or other volatile function). Other cells of the workbook are not compared.

**Validates: Requirements 6.3**

### Property 9: A scenario run equals the same run on a fresh load

For any workbook, any valid inputs, any outputs (including an empty input list), the outcome of `run` equals the outcome of the same request (same inputs and same outputs) on a freshly built engine loaded from the original model, with `runDurationMs` left out of the comparison. This is requirement 7.4 as written: the reference is a fresh load of the original model, not a model with the inputs already written into its constants. The two differ when a mark depends on load-time values. Example: `B1 = MATCH(2,A1:A3,H1)`, `H1 = IF(C1=0,"",0)`, `C1 = 0` at load and keys 1, 2, 3 in `A1:A3`. `B1` carries the `matchEmptyText` mark (11.18). A run that assigns `C1 = 1` keeps that mark and returns `cannotTest` with the `matchEmptyText` reason, the same as that run on a fresh load of the original model. A model with `C1 = 1` written in would load without the mark and return 2. Every outcome carries a finite `runDurationMs` greater than or equal to 0. Owner decision 2026-11-25, "Property 9 follows requirement 7.4". Cost: the property no longer checks recalculation against a model with the inputs built in. Property 10 and the run unit tests still cover writes.

**Validates: Requirements 7.1, 7.4, 7.5, 7.8**

### Property 10: A run leaves the workbook as it was

For any workbook and any valid request, two things hold before and after the run. The serialized content of every cell of every sheet is equal. The value of every cell is equal, except a formula cell with volatile reach (Components, "Volatile reach"), whatever its own `upstream` reason names: its value may differ, and its scenario result stays `cannotTest`. A volatile formula such as `B1 = A1+RAND()` recalculates when a run writes and restores `A1`, so its raw value changes even though the restore is correct. A cell that reads both a volatile cell and another cannot-test cell carries one `upstream` reason that may name the other cell, and RAND can still change its value, so the exemption does not depend on which cell the reason names. Owner decisions 2026-11-25, "Property 10 compares content and stable values" and "Property 10 exempts any volatile reach". Cost: the raw value of a cell with volatile reach is not checked, because it cannot be.

**Validates: Requirements 7.2**

### Property 11: Runs are idempotent

For any workbook and any valid request, running it twice in a row returns equal `results`.

**Validates: Requirements 7.3**

### Property 12: Results follow the listed outputs

For any valid request whose output list may repeat cells, `results.length` equals `outputs.length`, and entries for equal listings are equal.

**Validates: Requirements 7.1, 7.6**

### Property 13: An assigned cell echoes its assigned value

For any constant cell and any assigned scalar (including numeric-looking text, `"TRUE"`, `"=1+1"`, `"#N/A"`, text with a leading apostrophe, the empty string, and `null`), listing that cell as an output returns `{ kind: 'value', value }` equal to the assigned value, with the same type.

**Validates: Requirements 7.7**

### Property 14: Invalid requests are rejected once, with every failed check listed for each invalid item, and change nothing

For any workbook and any request built from valid items with any subset of items (inputs and outputs, at any positions) replaced by invalid ones, `run` throws exactly one `ScenarioRejection` with code `invalid_request` whose `items` list every invalid item and no other, inputs first in request order and then outputs in request order, each item once. Each entry carries its list, its 1-based position in that list, its 1-based position in the whole request (inputs first, then outputs), the sheet and address as written, and the list of every check that the item fails, in the order of 8.1 to 8.9: unknown sheet, invalid address, formula cell, invalid value, duplicate assignment, empty cell, non-finite number. The list equals the output of a reference function written separately. So an unknown sheet gives `unknown_sheet`, and so does a sheet value that is not text (a number, `undefined`, an object, an array, `null`), for inputs and for outputs (8.1), and the entry names such a sheet as `sheet N is a TYPE`, where N is the 1-based position of the item in the whole request, counting the inputs first in the order listed and then the outputs in the order listed (so the first output of a request with three inputs is item 4, whatever other items are rejected, and an input has the same N as its position in the list of inputs) and TYPE is the `typeof` name of the value, or `array` for an array, with `an` in place of `a` before an array and before a TYPE that starts with a vowel, while a null sheet value reads `sheet N is null` with no article (`sheet 3 is a number`, `sheet 3 is null`, `sheet 1 is an undefined`, `sheet 2 is an array`), an address that is not exactly one cell in A1 form gives `invalid_address` (a range, R1C1 text, a whole row or column, a row with a leading zero such as `A01`, row 0, a row above 1 048 576, a column above `XFD`, in any letter case and with or without dollar signs, while `$a$1`, `a1` and `XFD1048576` are valid), and an item with both a missing sheet and a bad address gets both, an input on a formula cell or on a cell inside an array range gives `formula_cell`, an input value that is not a number, string, boolean or `null` gives `invalid_value`, an input on an Empty_Cell gives `empty_cell`, an input number that is NaN, Infinity or -Infinity gives `non_finite_number` (and not `invalid_value`), and an item that fails several checks (for example a formula cell with an invalid value, an unknown sheet with a malformed address, or an empty cell with Infinity) is listed once with all its reasons. An Output_Cell can only have `unknown_sheet` and `invalid_address`. A sheet name that differs from an existing sheet name only in letter case, by `toLowerCase()`, is accepted, for inputs and for outputs. A run on an engine with no loaded workbook rejects with `no_workbook` and no item entries, whatever the request holds. After any rejection every cell value equals its value before the call, and a later valid run returns the same results as the same run before the invalid request.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.8, 8.9, 8.10**

### Property 15: Unsupported functions are marked and never pass, directly and through names

For any formula that calls an unsupported function at any nesting depth (including `LOOKUP`, `INDIRECT`, and calls inside `IFERROR`), the cell has a `cannotTest` mark with the reason `unsupportedFunction` (alongside any other marks that apply, since a cell can carry several), no `errorValue` Finding, and a scenario output on that cell returns `{ kind: 'cannotTest' }` whose reasons include `unsupportedFunction`, never `value` or `error`. For any formula that uses a defined name whose definition calls an unsupported function, directly or through a chain of names, the cell has one `unsupportedViaName` mark for each such name that it uses, with the same guarantees, even when the formula wraps the name in `IFERROR`. The same holds for every cell that depends on a marked cell. This holds even when the engine's registry is replaced by one that registers `LOOKUP`. A call to `INDIRECT` is marked `unsupportedFunction` and not `volatile`.

**Validates: Requirements 9.1, 9.4, 9.5, 9.13**

### Property 16: Cannot-test messages are exactly the required text

For any formula containing between one and four distinct unsupported functions, the message starts with `This cell uses`, contains each distinct name exactly once, sorted A to Z, joined as `A`, `A and B` or `A, B and C`, and ends with `which Coldspot cannot calculate, so it cannot be tested.` For any formula calling between one and four distinct volatile functions (`RAND`, `RANDBETWEEN`, `NOW`, `TODAY`, any letter case), the direct volatile message contains each distinct name exactly once, sorted A to Z and joined the same way, and reads `which gives a different result each time` for one name and `which give a different result each time` for two or more. The `volatileViaName` message follows the same joining and verb rule for the functions its definition reaches, and names the defined name that the formula uses. The `unsupportedViaName` message follows the same joining rule for the unsupported functions its definition reaches. The `unusableViaName` message joins the unusable names it reaches the same way (once each, A to Z). The unusable-name message, the circular message ("whose chain of names is circular"), the one-cell lookup message ("Coldspot's formula engine can't calculate this lookup, so this cell is not tested.") and the empty-text match-type message ("Coldspot's formula engine can't calculate this lookup's empty-text match type, so this cell is not tested.") equal their templates exactly. For any formula with a bracketed external reference, the mark names the linked file when known and says "another file" when not, one mark for each distinct linked file, sorted A to Z by file name without regard to letter case.

**Validates: Requirements 9.2, 9.6, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 11.18, 12.4**

### Property 17: Propagation equals reachability

For any generated dependency structure (cells, ranges, defined names) and any set of cells that have own reasons, the set of cells with an `upstream` reason equals the set of cells reachable from a cell with an own reason through at least one dependency edge (a cell that has an own reason is included when it depends on another marked cell), and each such cell's named upstream is a marked cell it depends on directly or through a range or name.

**Validates: Requirements 9.3**

### Property 18: Error values are reported with their code, and only for unmarked cells

For any formula from a set that produces each of `#DIV/0!`, `#VALUE!`, `#REF!`, `#N/A`, `#NUM!` and `#NAME?` (for an unknown name) in a cell that carries no mark, the `errorValue` Finding code and the scenario `error` result code both equal the expected code. For any cell that carries a mark, whatever its engine value (including the `#VALUE!` that HyperFormula returns for a `VLOOKUP` over a table of one cell), no `errorValue` Finding exists for it.

**Validates: Requirements 10.1, 10.2, 10.6**

### Property 19: Cycles are reported completely and do not block other cells

For any generated formula graph with planted cycles (some of whose cells also carry a mark), the `circularReference` Findings' cell sets equal the reference cycle groups and name marked cells too, an output that is in a cycle and carries no mark returns an `error` result with `#CYCLE!`, an output that depends on a cycle and carries no mark returns the result for the value it shows (an `error` result with its code, or the value), an output that carries a mark returns `cannotTest`, and every cell outside and not depending on a cycle has the same value as in the workbook with the cycles removed.

**Validates: Requirements 10.3, 10.4, 10.5**

### Property 20: Lookup classification follows the truth table

For any lookup function and any combination of argument slots (omitted, empty, number, boolean, text, error, reference-to-empty), `classifyLookup` returns the `approximate` flag and `requiredOrder` given by the reference truth table in Components, including present-but-empty versus omitted, `TRUE` counted as 1, and the XLOOKUP mode rules.

**Validates: Requirements 11.2, 11.3, 11.4, 11.6, 11.10, 11.11, 11.12, 11.13**

### Property 21: Sort checks follow the definition

For any list of values (numbers, text, booleans, empty, errors), `isSortedAscending` is true exactly when every adjacent pair of non-empty values compares less than or equal under the rule (numbers before text before booleans, case-insensitive text, `false` before `true`), `isSortedDescending` is true exactly when every adjacent pair compares greater than or equal, any list containing an error is neither, and the reverse of a list that is ascending is descending.

**Validates: Requirements 11.14, 11.15, 11.16**

### Property 22: The searched vector follows the function

For any matrix of any shape and any lookup function, `selectLookupVector` returns the first column for `VLOOKUP`, the first row for `HLOOKUP`, the lookup vector for the 3-argument `LOOKUP`, the first row of a wide array or else the first column for the 2-argument `LOOKUP`, and the lookup array for `MATCH` and `XLOOKUP`.

**Validates: Requirements 11.17**

### Property 23: A warning exists exactly for an approximate lookup on a mis-sorted range

For any workbook with lookup calls over generated ranges (including computed ranges, `LOOKUP` calls, and `MATCH` calls with an empty-text third argument), a `lookupWarning` Finding exists on a cell exactly when some call in it is approximate with a required order and the range values at load are not sorted in that order, whether or not the cell also carries a Cannot_Test_Mark. A `LOOKUP` cell therefore carries an `unsupportedFunction` mark and, when its range is not sorted ascending, also a `lookupWarning`. The warning's message names every lookup function warned about in the cell (once each, sorted A to Z) and states that the result of the lookup depends on the order of the data, so a person should check it, and names no spreadsheet program. For a lookup range computed by a formula, the verdict is judged on the values that the range has in the workbook as loaded, with no Input_Assignment applied (11.9). Five cases follow the owner decisions of 2026-11-25 and are exceptions to "exactly when" above. A call with `RAND`, `RANDBETWEEN`, `NOW` or `TODAY` in any argument gets no order check, so it has no warning even over unsorted keys (for example `MATCH(RAND()*0+2,$A$1:$A$3,1)`). A call with any argument that reads a cell with volatile reach (Components, "Volatile reach") is treated the same way: that argument is not evaluated, the call gets no order check and no warning, and a `MATCH` whose match type argument is such an argument gets no `matchEmptyText` mark. This holds for every argument, so a table, search vector or return range that holds a volatile-reach cell removes the order check too. The generator includes arguments that read volatile-reach cells (a mode cell, a computed key range, and a table holding one) and checks that they give no warning and no mark, beside the same shapes without the volatile function, which keep theirs. Owner decision 2026-11-25, "Lookup arguments that read volatile cells". A call with any argument that uses a defined name whose definition calls `RAND`, `RANDBETWEEN`, `NOW` or `TODAY`, directly or through the names its definition uses (the walk of the `volatileViaName` reason), is treated the same way: that argument is not evaluated, the call gets no order check and no warning, and a `MATCH` whose match type argument uses such a name gets no `matchEmptyText` mark. The generator builds these shapes: a volatile call reached through a helper cell, through a name, and through a chain of two names; a volatile cell inside a bare table or return range, with no volatile text in the formula; and a stable name (one with no volatile call) as a control that keeps its warning. Named example: `XLOOKUP(2,A1:A3,B1:B3,,0,2)` over keys 3, 1, 2 in `A1:A3` has no warning when `B2 = 10+0*RAND()`, and warns when `B2 = 10`. Owner decision 2026-11-25, "Lookup arguments that use volatile names". A range argument that is neither one plain reference nor one defined name is judged on the array that `ARRAYFORMULA` gives, in a plain formula cell as well as inside a function such as `FILTER`; an operator before or after a sheet-qualified reference (`1*Data!A1:A3`, `Data!A1:A3*1`, `1*'My Data'!A1:A3`) makes it computed. A mode argument that is a rectangle of more than one cell is an error value (11.12), whatever its top-left cell holds, so a call whose function requires an order for the mode that results warns when the keys are unsorted, and an empty-text top-left cell gives no `matchEmptyText` mark. The required order stays function-specific (11.12): a rectangular `XLOOKUP` `search_mode` is error-valued, neither 2 nor -2, so it requires no order, and `XLOOKUP(2,A1:A3,B1:B3,,1,H2:I3)` over unsorted keys is approximate through `match_mode` 1 yet has no warning. After any number of valid runs, including runs whose inputs change the values of a computed lookup range during the run, the Findings list is unchanged.

**Validates: Requirements 11.1, 11.5, 11.6, 11.7, 11.8, 11.9**

### Property 24: Out-of-scope notices match the package contents

For any set of package entry names and rels text, `inspectPackage` returns a macros notice exactly when a macro part exists, one pivot notice per pivot table naming its mapped sheet, one link notice when external link parts exist, and no notice when none exist. Notices never prevent a model from being produced.

**Validates: Requirements 12.1, 12.2, 12.3, 12.5, 12.6**

### Property 25: Unreadable input is rejected, never thrown or half-read

For any valid workbook bytes truncated or with bytes damaged, any random bytes, any text, and any zip that lacks workbook parts, `importWorkbook` returns either an `imported` outcome or a rejection with code `unreadable` or `not_workbook`, and never throws. For any file name not ending in `.xlsx` or `.xlsm` (any case), the code is `bad_extension` and the message contains the accepted types and the received extension. For any size of at most 10 485 760 bytes the size check passes, and for any larger size the code is `too_large`, the carried size is the actual size, and the message states the size in MiB with two decimals and in exact bytes, and the limit as 10 MiB and as 10 485 760 bytes. For any drop of two or more files, the code is `multiple_files`. For any model with no non-empty cell, the code is `empty`.

**Validates: Requirements 3.1, 3.2, 3.3, 3.5, 3.6, 3.7**

### Property 26: Workbook state follows the open history

For any sequence of open attempts, each ending in rejected (for any rejection code, including `import_timeout`, `read_timeout`, `fetch_timeout` and `fetch_failed`), partial, loaded, or engine failure, the reducer's state equals a reference model: `current` is the last successfully loaded workbook since the last engine failure (kept through rejected and partial attempts), its Findings are exactly those of that workbook, the `partialLoad` entry is present exactly when the latest attempt was partial (and cleared when the next open starts), and with no loaded workbook a rejection or partial load leaves the empty state with no Findings.

**Validates: Requirements 1.5, 1.6, 3.8, 3.9, 3.10, 3.13, 3.16, 14.1, 14.6**

### Property 27: Engine failure always discards and recovers

For any interleaving of load and run requests with injected worker `error`, `messageerror`, fault, silence beyond 10 000 ms, or a failed restore after a run (the restore throws, or a restored cell reads back different from its load-time value), the client rejects every pending request, reports one failure, and a following open creates a new worker (generation + 1) whose results do not depend on the failed one. A termination is injected as a worker that stops answering, with no `error` or `messageerror` event, and the expected failure is the timeout (13.1, 13.2). A failure during a run, including a failed restore, discards the workbook, returns no Cell_Results and no Run_Duration for that run, and shows the same form of message as a failure during a load: it names the failure, states that the engine stopped, and asks the user to open the file again.

**Validates: Requirements 7.9, 13.1, 13.2, 13.4, 13.6**

### Property 28: The Findings view is a complete, passless partition

For any list of Findings and optional partial-load message, `buildFindingsView` places every Finding in exactly one group, matching its kind, in the fixed group order, so a cell that has Findings of two kinds (for example `cannotTest` and `lookupWarning`) appears once in each of those groups and a cell with several cannot-test reasons has one row per reason, in the order of 9.2. Each cell Finding row has its sheet, address, formula text and message, the partial-load entry (when present) comes first, and no row carries a pass status or pass wording.

**Validates: Requirements 14.2, 14.3, 14.5**

### Property 29: Workbook data never reaches the network or the console

For any workbook whose file name, sheet names, defined names, cell values and formulas contain unique marker strings, and any injected fault (including library errors whose text contains a marker), importing, loading and running scenarios produces no `fetch`, `XMLHttpRequest`, `WebSocket` or `sendBeacon` call whose URL, headers or body contains a marker, and no console output other than records made only of an error category and an error code. The spies sit on the page side, where `sendBeacon` exists. In each worker (Engine_Worker and Import_Worker), a call to any of the five Disabled_Network_APIs throws an error whose message holds no marker, and an uncaught error of that kind is handled like any other worker error, so the console receives one record made only of an error category and the code `network_disabled`, nothing is shown to the user about the call, and nothing is sent; the per-worker lockdown tests check these points (Testing Strategy, "Network and policy tests"). The lockdown is a behavior of the code and not part of what the property measures, and the property does not replace code review.

**Validates: Requirements 5.3, 5.6, 16.1, 16.2, 16.4, 16.5, 16.6, 16.7, 16.8**

### Property 30: Duplicate assignments are listed one by one, whatever the spelling

For any request in which two or more input assignments have equal normalized forms, where the sheet names compare equal by `toLowerCase()` (including non-ASCII letters) and the addresses are valid and differ only in the letter case of the column and the dollar signs (the address in upper case with the dollar signs removed is equal), `run` throws a rejection in which every such assignment after the first has `duplicate_assignment` among its reasons and the first does not. Each such entry names the sheet and address as written in that assignment, carries its own 1-based position (the first assignment of the list has position 1), and carries `firstPosition`, the position of the first assignment for the cell. This holds whether or not the sheet is in the workbook (two assignments to the same cell on a sheet that the workbook does not contain are duplicates when their normalized forms match, 8.7), when the first assignment is itself invalid for other reasons (it is listed for those), and when the same request also holds other invalid items (which are listed too, in request order). An assignment whose address is not valid, or whose sheet value is not text, has no normalized form and is left out of the comparison, so it is never a first and never a duplicate (an assignment with a sheet value that is not text still carries `unknown_sheet`, 8.1, named as `sheet N is a TYPE` (or `sheet N is null` for a null sheet value, with no article) with N the position of that assignment in the whole request, which for an input is its position in the list of inputs, and two assignments with the same non-text sheet value and the same address are not duplicates). That includes `A01` next to `A1`: the `A01` item is `invalid_address` only and the `A1` item is not a duplicate. No cell value changes. For any request whose inputs name pairwise different cells, no `duplicate_assignment` reason occurs, and a repeated Output_Cell is never rejected for being repeated.

**Validates: Requirements 8.7, 8.10, 7.6**

### Property 31: A cell carries one mark for each reason that applies, in the order of 9.2

For any formula built from a grammar that plants any subset of these features, and for any array formula, the cell carries exactly one `cannotTest` mark for each planted reason and none for an unplanted one: an unparsable fragment; an array formula (the anchor and every cell of its range); an unsupported function used directly; an unsupported function reached through a defined name (one mark per name that the formula uses); a reference to another file (one mark per distinct file); a defined name whose definition is not loaded (the engine refuses to add it, or adds it and its definition text reads back as an error; one mark per name; a definition that refers to a sheet the workbook does not contain is loaded, and a loaded name whose value is an error stays loaded, so neither gets such a mark); a refused name that is also written in a cycle of names, which gets the unusable-name mark (9.10) when the formula uses it directly, gets the 9.14 mark (naming the refused name, on the used name) when the formula reaches it through a definition, and never the circular mark (9.15), because a name that never loads cannot be seen as circular; a loaded defined name whose Name_Walk is a Circular_Chain, including a loaded name that is on a cycle (one mark per name, with its own reason, which is not the unusable-name reason, and no unusable-name mark; the circular mark replaces only that mark, so every other mark that the same walk finds, for a refused name, an unsupported function or a volatile function in the definitions it visited, is still present beside it); an unusable (refused) name reached through a defined name (one mark per name that the formula uses, which names the refused name, never a circular mark for the refused name, and never a mark that names a circular name reached through a definition); a volatile function called directly (`RAND`, `RANDBETWEEN`, `NOW`, `TODAY`, any letter case, any depth, including inside `IFERROR`); a volatile function reached through a defined name (one mark per name); a `MATCH` whose third argument is exactly the empty string at load; a `VLOOKUP` or `HLOOKUP` whose table argument is a reference or range of one cell, a defined name for one cell, a chain of defined names whose final definition is one cell (and not a Circular_Chain), an argument that contains an `INDEX` or `OFFSET` call anywhere in it (as the whole argument, inside a range expression, or nested in another function; such a table that the engine cannot parse also carries the unparsable mark, so the cell carries both), or a defined name, used as the table argument or anywhere inside it, whose definition or a definition on its chain of names contains an `INDEX` or `OFFSET` call (not a Circular_Chain, and not through a refused name); and a dependency on a marked cell (also for a cell that has own reasons). Each message equals the template for its reason. No reason hides another. The marks are listed in this order: unparsable, array formula, unsupported function, unsupported function through a name, link to another file, unusable name, circular name, unusable name through a name, volatile, volatile through a name, empty-string match type, one-cell `VLOOKUP` or `HLOOKUP`, upstream. Marks of one reason are sorted A to Z by the defined name or file name they name, without regard to letter case, and each function or name listed inside one message appears once, sorted A to Z. No `errorValue` Finding exists for the cell, and a scenario output on the cell returns `cannotTest` with the same reasons in the same order. A `MATCH` whose third argument is omitted, present but empty, or a reference to an empty cell never gets the empty-string reason. Neither does a `MATCH` whose third argument contains a volatile call (`MATCH(2,A1:A3,IF(RAND()<1,"",0))`): that argument is not evaluated for the mark, so the cell carries `volatile` only, while a volatile lookup key beside a literal `""` mode still carries both. A `MATCH` whose third argument reads a cell with volatile reach (`B1 = MATCH(2,A1:A3,H1)` with `H1 = IF(RAND()<0.5,"",0)`) is not evaluated either, so it carries no `matchEmptyText` mark and its reasons are exactly `upstream` naming `H1`, the same on every fresh load (7.4). A `MATCH` whose third argument uses a defined name whose definition chain calls a volatile function is not evaluated for the mark either. With a name `M` defined as `IF(RAND()<0.5,"",0)`, `A1:A3 = 1, 2, 3` and `B1 = MATCH(2,A1:A3,M)`, `B1` carries `volatileViaName` naming `M` and no `matchEmptyText` mark, the same on every fresh load (7.4). A call to `OFFSET` never gets a volatile reason, and a call to `INDIRECT` gets the unsupported-function reason only. A `MATCH` or `XLOOKUP` over a table of one cell, and a `VLOOKUP` or `HLOOKUP` over a table of several cells, never get the one-cell reason. A `LOOKUP` cell over a range that is not sorted ascending shows both a `cannotTest` Finding and a `lookupWarning`, and the Findings view lists it under both groups.

**Validates: Requirements 9.2, 9.3, 9.4, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 11.1, 11.4, 11.18, 12.4**

### Property 32: An import is cancelled exactly when it takes longer than 30 seconds, counted from the bytes

For any worker duration d (from the post of the bytes to the worker's answer), injected through a fake Import_Worker and a fake clock, for a file that would otherwise import, the outcome is the `import_timeout` rejection exactly when d is greater than 30 000 ms. At 30 000 ms and below the outcome is the normal result. The time spent before the post, reading a `File` into bytes (up to the 15 second limit of Property 35) or fetching a sample, does not change the outcome. On a timeout the Import_Worker is terminated, a later answer from it is ignored, and the loaded workbook (if any) is kept. For any engine load duration, the import outcome is the same, because the timer ends when the Workbook_Model is produced. The `import_timeout` code is produced only by the client's timer, and the fake worker never sends it. For any file opened again after a read, fetch or import stop, the 30 second timer of the new attempt starts when the new bytes are in hand and carries nothing over from the stopped attempt.

**Validates: Requirements 3.10, 3.8, 3.9, 3.14**

### Property 33: Name expansion equals reachability and ends on cycles

For any generated set of defined names (workbook and sheet scope, defined as formulas, as references, as plain values, and with text that does not parse; chains; names shared by several names; names that reach themselves directly or through a chain; names that reach a cycle that they are not part of; unusable names) and any formula, `expandNames` returns one entry for each defined name that the formula uses directly, and each entry equals the result of a reference graph search written separately from it: the set of unsupported functions found in the definitions visited from that name, the set of `RAND`, `RANDBETWEEN`, `NOW` and `TODAY` calls found there, the set of refused names reached (not counting the name itself, and never holding a circular name, because a circular name is loaded), whether any visited definition contains a call to `INDEX` or `OFFSET` at any depth (`indexOrOffset`), and whether the walk reached a loaded name that was **already on its own path** (circular), with the path set and the finished set kept apart as in the reference. A refused name ends its branch: its definition is not followed, it is never looked up on the path, and it is never reported as circular. So a refused name that is written in a cycle of names has `ownUnusable` true and `circular` false when the formula uses it directly, and is in the `unusable` set, and no cause of `circular`, when it is reached through a definition. A loaded name on a cycle has `circular` true and `ownUnusable` false. Each definition is visited once. The function always terminates. For a circular chain the walk ends that branch at the repeated name and continues through every definition not yet visited, so the unsupported, volatile and unusable results include every definition visited before the repeat and after it (9.16). In particular: a diamond (a shared name reached twice by different paths, whatever the depth) is **not** circular; a name that only leads into a cycle (it uses a name that is part of a cycle, and is not part of it) **is** circular; a name that uses itself, directly or through a chain, **is** circular; and the circular flag does not depend on the order in which a definition lists the names it uses. Names inside a definition resolve by the engine's scope rules (9.17): a name that resolves in no scope, a name inside a string, a quoted sheet name or brackets, a sheet-scoped name used on another sheet, a sheet-scoped name seen from a workbook-scope definition, and a call to `OFFSET` are never reported as a used name.

**Validates: Requirements 9.11, 9.13, 9.14, 9.15, 9.16, 9.17**

### Property 34: A VLOOKUP or HLOOKUP table is marked exactly for the forms of 9.12

For any `VLOOKUP` or `HLOOKUP` call, the second argument (the table) decides the mark, whatever the other arguments are. The cell gets the one-cell reason with the message "Coldspot's formula engine can't calculate this lookup, so this cell is not tested." exactly when the table is: a single cell reference written in any letter case, with or without dollar signs, with or without a sheet qualifier (the sheet may be any sheet, including one the workbook does not contain, because the check reads the text); a range whose two corners are the same cell (`A1:A1`, `$A$1:a1`, `Sheet2!B2:B2`); a defined name (workbook scope or sheet scope, by the engine's scope rules) whose definition is exactly one cell reference; a chain of defined names, followed by the Name_Walk with the engine's scope rules, whose final definition is exactly one cell reference; or an argument whose token stream contains a call to `INDEX` or `OFFSET` at any depth, whatever its arguments and whatever size it returns (any letter case, `_xlfn.` removed): as the whole argument, inside a range expression (`A1:INDEX(A1:A5,3)`, `INDEX(A:A,1):INDEX(A:A,5)`, `OFFSET(A1,0,0,3,1):A5`, `A1:OFFSET(A1,2,0)`), or nested in another function (`IF(x,INDEX(...),A1)`, `INDEX(...)+0`, `N(OFFSET(...))`); or a defined name used as the table argument or anywhere inside it (`Idx`, `IF(x,Idx,A1)`, `Idx+0`) whose definition contains a call to `INDEX` or `OFFSET` at any depth, or whose Name_Walk, with the engine's scope rules, visits a definition that contains one, through any number of names, whatever size the call returns. The reason is not attached for a range with two different corners (including one row or one column of several cells), a whole column or row range, a name whose definitions on its walk hold no `INDEX` or `OFFSET` call and are not one cell reference or another such name (for example a name for a range of several cells, for a number, or for `Rate*2`), a name that is not loaded (a refused name is not followed, even when its stored definition text contains an `INDEX` or `OFFSET` call, and neither is a refused name that a chain reaches), a call to any other function, an expression in parentheses, or a literal. Text inside string literals, quoted sheet names and brackets is never read as a call. No `LOOKUP`, `MATCH` or `XLOOKUP` call is ever given the reason. A chain of names that is a Circular_Chain is not given the 9.12 reason (9.15 covers it), even when a definition on the chain contains an `INDEX` or `OFFSET` call, and the reader does not loop on it. An `INDEX` or `OFFSET` call anywhere else in a formula (not as the table of a `VLOOKUP` or `HLOOKUP`) never gives the reason.

**Validates: Requirements 9.12**

### Property 35: A read or fetch is stopped exactly when it takes longer than 15 seconds or fails, and a late result is discarded

For any read duration or fetch duration d, injected through a fake `File` reader or a fake sample fetch and a fake clock, for a file or sample that would otherwise import, the outcome is the `read_timeout` rejection (naming the step "reading the file") or the `fetch_timeout` rejection (naming the step "fetching the sample") exactly when d is greater than 15 000 ms, and at 15 000 ms and below the bytes are used. On a stop, whatever bytes arrive later (at any later time, including after a second open) are discarded and never reach an importer, no Import_Worker is created and no engine load starts, the rejection leaves a loaded workbook and its Findings unchanged or the empty state with no Findings when none was loaded, and for a fetch the `AbortController` was aborted. For any sample fetch that fails before 15 000 ms with a network error or a non-success response (any status other than success, including a bundled sample file that is not found, 2.5), the outcome is `fetch_failed` naming the step "fetching the sample", with the same guarantees: bytes that arrive later are discarded, no Import_Worker is created, no engine load starts, and a loaded workbook and its Findings stay (3.15, 3.16). For any file or sample opened again after a stop or a failure, the new attempt reads or fetches from the beginning with a new timer, and no bytes, partial result, timer or message of the stopped attempt carry over (3.14, 3.17).

**Validates: Requirements 2.5, 3.11, 3.12, 3.13, 3.14, 3.15, 3.16, 3.17, 3.8, 3.9**

### Property 36: A sample loads exactly as the same bytes opened as a file

For any workbook bytes (valid generated workbooks, and damaged or non-workbook bytes) and any file name, once the bytes are in hand, opening them as a bundled Sample_Workbook (a fake fetch returns the bytes, and the manifest file name equals the name) produces the same outcome as opening them as a dropped or chosen file with that name: the same Workbook_Model, the same `WorkbookSummary`, the same Findings, the same loaded or partial-load result and the same import rejection, and the same state of the workbook state reducer. Only the byte-stage steps differ (the drop check, `read_timeout` against `fetch_timeout`, and `fetch_failed`), and those are covered by Property 35.

**Validates: Requirements 2.4**

## Error Handling

| Situation | Detected in | Result for the user | Console record (16.5) |
| --- | --- | --- | --- |
| Several files dropped | `WorkbookService` | `multiple_files` message, workbook kept | none |
| Wrong extension | `importWorkbook` | names accepted types and the type received | none |
| Over 10 MiB (10 485 760 bytes) | `WorkbookService` on the `File`, repeated in `importWorkbook` | states the size in MiB and bytes and the limit as 10 MiB and 10 485 760 bytes | none |
| Not an Office Open XML workbook, legacy `.xls`, plain text | signature and zip directory checks | "The content is not a supported workbook." (3.2) | none |
| Truncated, corrupt, zip bomb, SheetJS exception, Import_Worker error | zip directory, `sheetjsAdapter`, `ImportClient` | "the file could not be read" | `{ category: 'import', code }` for worker failures only |
| The Import_Worker takes longer than 30 000 ms from the post of the bytes to its answer (3.10) | `ImportClient` timer (the worker has no timer) | `import_timeout`: "The file took too long to read (more than 30 seconds)." The Import_Worker is terminated and a later answer is ignored. Workbook kept, or empty state (3.8, 3.9) | `{ category: 'import', code: 'timeout' }` |
| Password-protected | signature check | "password-protected files are not supported" | none |
| No sheets or no cells | `toModel` | "the workbook is empty" | none |
| Sheet that cannot load (`planLoad`) | `FormulaEngine.load` | `Partial_Load_Message` in the Findings_Panel, previous workbook kept | none |
| Exception during load or run, allocation failure, `#LIC!` value | worker host | engine failure message, which names the failure, states that the engine stopped, and asks the user to open the file again (13.1, 13.6), workbook and Findings discarded | `{ category: 'engine', code }` |
| The restore after a Scenario_Run throws, or a restored cell reads back different from its load-time value (7.9) | `FormulaEngine.run`, worker host | The run fails: no Cell_Results and no Run_Duration are returned, `runScenario` rejects with an `EngineFailureError` of kind `fault` with the code `restore_exception`, and every waiting run is rejected (13.2). The engine failure message and the discard are the same as in the row above (13.6) | `{ category: 'engine', code: 'restore_exception' }` |
| Worker `error` or `messageerror` | `EngineClient` | same failure message | `{ category: 'engine', code: 'worker_error' }` |
| No answer in 10 000 ms, which includes a worker that ended without an `error` or `messageerror` event (a termination: a browser Worker gives the client no termination signal, so it is seen as no answer) | `EngineClient` | same failure message | `{ category: 'engine', code: 'timeout' }` |
| `Worker` undefined | `EngineClient` | message naming "Web Workers" | `{ category: 'engine', code: 'unsupported_browser' }` |
| Reading a dropped or chosen file into bytes takes longer than 15 000 ms (3.11) | `boundedBytes` timer on the main thread | `read_timeout`: "Stopped reading the file: it took longer than 15 seconds. You can open the file again." The service stops waiting and discards any bytes that arrive later. No Import_Worker is created and no engine load starts (3.13). Workbook kept, or empty state (3.8, 3.9) | `{ category: 'import', code: 'read_timeout' }` |
| Fetching a bundled sample into bytes takes longer than 15 000 ms (3.12) | `boundedBytes` timer, `AbortController` aborts the fetch | `fetch_timeout`: "Stopped fetching the sample: it took longer than 15 seconds. You can select the sample again." Same handling as the row above | `{ category: 'import', code: 'fetch_timeout' }` |
| A sample fetch fails because of a network error or a non-success response, other than the 15 second stop (3.15) | `boundedBytes`, `AbortController` aborts the fetch and late bytes are discarded | `fetch_failed`: "Stopped fetching the sample: the request failed. You can select the sample again." It names the step "fetching the sample", is a rejection (3.16), starts no import and no engine load, and keeps a loaded workbook or shows the empty state. A new selection fetches again from the beginning (3.17) | `{ category: 'import', code: 'fetch_failed' }` |
| The selected bundled sample file is missing (a non-success response for the bundled file, 2.5) | `boundedBytes` | It is a failed fetch under 3.15, so it ends as `fetch_failed` above, with the step "fetching the sample" and the same handling (3.16, 3.17) | `{ category: 'import', code: 'fetch_failed' }` |
| Reading a `File` rejects | `boundedBytes` | `unreadable`: "The file could not be read." Same keep-the-workbook handling, no import starts | none |
| Invalid scenario request | `validateRequest` | `ScenarioRejectedError` carrying one `ScenarioRejection`: `no_workbook` for the whole request with no item entries, or `invalid_request` listing every invalid item once, inputs first and then outputs in request order, each with every reason of every check it fails (`unknown_sheet`, `invalid_address`, `formula_cell`, `invalid_value`, `duplicate_assignment`, `empty_cell`, `non_finite_number`, in the order of 8.1 to 8.9), its list and 1-based position, and the sheet and address as written. Nothing was applied | none |
| Lookup argument or range cannot be evaluated during analysis | `analyze` | no warning for that call, no failure. A throw in one cell's analysis cannot stop the load | none |
| Code in the Engine_Worker or the Import_Worker calls one of the Disabled_Network_APIs (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`) | `lockdown.ts`, which made the API throw a `NetworkDisabledError` at worker startup; the worker host maps it to a fault | The call throws an error whose message holds no Workbook_Data. It is handled like any other error (5.6, 16.8): the lockdown adds no alert, report or block of its own, nothing is sent, and nothing is shown to the user about the call. If the error ends a load, the user sees only the generic failure message that every fault produces, which names neither the call nor the API | `{ category: 'engine', code: 'network_disabled' }` from the Engine_Worker and `{ category: 'import', code: 'network_disabled' }` from the Import_Worker, one record each, with no message text (16.5). `network_disabled` is a new code of this design, added to `FaultCode` |

Rules that apply to every row:

- The lockdown applies to both workers and is a behavior of the code, not a runtime leak check. It is separate from the browser-enforced Content_Security_Policy of 16.9 and 16.10.
- No library error text is shown or logged. HyperFormula and SheetJS messages can contain cell content (checked: HyperFormula messages include names such as `Named expression TRUE not recognized`). Only the category and the code leave the worker host.
- `safeLog.logFault({ category, code })` is the only console writer. An ESLint `no-console` rule and a source scan enforce this.
- A worker failure, whether it happens during a load or during a Scenario_Run (including a failed restore), always ends in the same state: no workbook, no Findings, and one message built by `describeEngineFailure` that names the failure, states that the engine stopped, and asks the user to open the file again (13.1, 13.6). The failure message replaces any partial-load entry.
- Import rejections are not engine failures. They never discard a loaded workbook.
- The worker host catches every exception per request. An uncaught error in the worker still reaches the client through the worker `error` event and is treated as a failure.
- Per-call analysis catches (lookup warnings, task 16.3) skip one call on an ordinary throw and let an `EngineFaultError`, such as the adapter's `license` fault, and a `NetworkDisabledError` (`src/worker/lockdown.ts`) pass through to the worker host, which maps them to the faults `license` and `network_disabled` (task 18.1).

## Testing Strategy

### Approach

Unit tests and property-based tests are both needed. Property tests cover the universal rules in the Correctness Properties section. Unit tests cover specific examples, the integration points, and the boundaries.

- **Property-based testing library**: fast-check. It is not implemented by hand.
- **Iterations**: each property test runs at least 100 iterations (`numRuns: 100` or more). Properties that build a HyperFormula instance use small generated workbooks (up to about 6 sheets, 50 cells) to keep 100 runs fast.
- **Coverage floors**: when a property test asserts that its generator produced at least some number of cases of a shape (a coverage floor), the floor is met whatever the random seed: by `examples`, or by cases picked from a fixed-seed sample of the same generator, as Property 23 does (task 17.15). The random cases still run, and `numRuns` stays at least 100. A floor met only by the random sample can fail on a seed with no fault in the code.
- **One test per property**: each Correctness Property is implemented by a single property-based test.
- **Tag**: each test carries a comment in the form `Feature: workbook-import-formula-runner, Property N: <property text>`.
- **Where they run**: in the dev container with `docker compose run --rm dev npm test` (single run, never watch mode). Kiro runs property-based tests only in the IDE, so the same suites must also run in the container for the gate.
- **Environment**: Vitest in the Node environment for engine, import and model code. jsdom (or Testing Library) only for React components.

### Generators

- `arbWorkbookModel`: sheets with random names (including integer-like, spaces, apostrophes, mixed case), visibility, constants of every type (including adversarial text), formulas drawn from a small supported grammar, optional defined names.
- `arbFormula`: nested calls, strings, quoted sheet names, array constants, optional empty and omitted arguments, bare `TRUE` and `FALSE` in any case, supported and unsupported function names.
- `arbRange`: matrices with sorted, unsorted, mixed-type, empty and error cells.
- `arbFormulaFeatures`: formulas that plant any subset of the reasons of Decision 5: unsupported functions (`LOOKUP` always among the candidates), volatile functions in any letter case and any depth, unparsable fragments, external-file references, unusable defined names, `MATCH` third arguments that are omitted, present but empty, a reference to an empty cell, `0`, `FALSE`, `""` and a reference to a cell holding `=""`, array formula anchors with their range cells, defined names (workbook scope and sheet scope, defined as formulas, as references, as plain values, and by text that does not parse) whose definitions reach unsupported functions, unusable names or volatile functions directly, through chains, through shared names (diamonds, of any depth) and through cycles (a name in a cycle, a name that only reaches a cycle, a name that uses itself, directly or through a chain), names that refer to a sheet the workbook does not contain, formula cells that call `OFFSET` and use a sheet-scoped name (any letter case, on the name's own sheet and on another sheet, with dependent cells; owner decision 2026-11-25, "Sheet-scoped names with OFFSET"), and `VLOOKUP` and `HLOOKUP` calls whose table is written in each form of `tableShape` (one cell written four ways: `B4`, `$B$4`, `b4`, `Sheet2!B4`; `A1:A1` and `$A$1:a1`; a name for one cell; a chain of names to one cell; a range of several cells; a one-row table; a one-column table; a whole column; an `INDEX` or `OFFSET` call of any size, in any letter case, as the whole argument, inside a range expression, and nested in another function or expression, with the call text also placed inside a string literal or a quoted sheet name; a chain of names to one cell and a circular chain of names; a name defined as an `INDEX` or `OFFSET` call, used as the table and inside the table argument, alone and at the end of a chain of names; a literal), and defined names that are refused and also on a cycle.
- `arbAddress`: address strings from the grammar of "Address grammar (8.2)" and from its near misses: any case of the column letters, with and without each dollar sign, rows with a leading zero (`A01`, `A001`, which are invalid), row 0 and `A00` (invalid), row 1 048 576 and 1 048 577, columns `XFD` and `XFE`, four-letter columns, ranges (`A1:B2`), R1C1 text (`R1C1`, `R[1]C[1]`), whole rows and columns (`1:1`, `A:A`), a sheet prefix, spaces, non-ASCII letters and digits, empty text, and non-string values.
- `arbRequest`: valid and invalid scenario requests derived from a model, with these invalid shapes: unknown sheet (including a sheet value that is not text: a number, `undefined`, `null`, an object, an array), invalid address (from `arbAddress`), formula cell, array-range cell, empty cell (inside and beyond the used range), invalid value (`undefined`, object, array, bigint), non-finite number (`NaN`, `Infinity`, `-Infinity`), and duplicates spelled with different sheet-name case (including non-ASCII such as `É` and `é`), address case and dollar signs, also on sheets that are not in the workbook, and pairs such as `A1` and `A01` where the second has an invalid address and so is not a duplicate. Requests carry any number of invalid items (none, one, several, all) in random positions among inputs and outputs, including items that fail several checks at once (a formula cell with an invalid value, an unknown sheet with an invalid address, an unknown sheet with a non-finite number, a duplicate that also targets a formula cell or an empty cell), and three or more assignments to one cell. The expected rejection comes from a small reference function written separately from `validateRequest`: it lists every invalid item once, in request order, with every reason of every check that the item fails, in the order of 8.1 to 8.9, and it writes the phrase `sheet N is a TYPE` for a sheet value that is not text, with N the item's 1-based position in the whole request (inputs first, then outputs, each in the order listed) and TYPE the `typeof` name or `array` for an array, with `an` before an array and before a vowel, and with the form `sheet N is null` (no article) for a null sheet value.
- `arbPackage`: lists of zip entry names and rels text with and without macros, pivot tables and external links.
- `arbBytes`: valid generated `.xlsx` bytes plus truncation and byte-damage mutations, random bytes, text. For the size rule, a generator that produces a byte count around 10 485 760 (a test builds a buffer of that length, or calls the pure size check with a number, so no 10 MiB file is needed in the repository).
- `arbImportDuration`: worker durations around 30 000 ms (including 29 999, 30 000 and 30 001), paired with independent read or fetch durations before the post (from 0 up to and including 15 000 ms, which must not stop), used with a fake clock and a fake Import_Worker.
- `arbBytesDuration`: read and fetch durations around 15 000 ms (including 14 999, 15 000 and 15 001, and never finishing), for a dropped file and for a sample, with the late result arriving at any later time, with sample fetches that fail (a network error, a non-success status) before 15 000 ms, and with a second open of the same file or sample after a stop or a failure.
- `arbEventSequence`: opens (valid, rejected, partial) and worker events for the reducer and the client.

### Test doubles

- A fake `Worker` that runs `host.ts` in-process (through a fake port) for client and service tests. It can be told to drop a response, throw, emit `error`, stay silent, or fail the restore after a run (the restore batch throws, or leaves a cell at a different value), with fake timers for the 10 000 ms boundary (9 999 ms must not fail).
- A fake Import_Worker with a controllable answer delay, a fake File reader (an object whose `arrayBuffer()` settles when the test says so) and a fake sample fetch (honors an `AbortSignal` or ignores it, as the test chooses) with their own delays, and a fake clock, for the 30 000 ms import limit (Property 32) and the 15 000 ms read and fetch limits (Property 35). The check that the timer excludes the engine load uses a fake Engine_Worker with its own delay. A counting fake `Worker` constructor checks that no Import_Worker is created after a read or fetch stop.
- A reference evaluator for a small arithmetic grammar, used only in Property 5. It is independent of HyperFormula, so that test compares two implementations.
- A SheetJS-shaped object builder for Property 2, so the pure `toModel` is tested without zip bytes. Handcrafted real zips (built with SheetJS `CFB.write` as in the experiments) cover end-to-end examples.

### Unit and example tests

- Importer examples: shared formula expansion, `_xlfn.` kept, a value-less formula cell kept, a hidden sheet, a very hidden sheet, `date1904`, defined names with local scope, an array formula anchor whose range cell carries the same `F` and a cached value, a formula with `&#13;&#10;` that comes back with one `\n`, an Excel data table (one-variable column `TABLE(,B1)`, one-variable row `TABLE(B1,)`, two-variable `TABLE(B1,B2)`, a deleted input `TABLE(,#REF!)`, a prefixed `<x:f>`, with every cell of each range a formula cell with no constant and no `arrayRange`, counted in the summary, and a data table with no input cell or a range past 100 000 cells giving `unreadable`), macros (`xl/vbaProject.bin`), a pivot table with a sheet mapping, an external link with a file name, a password-protected container (handcrafted OLE with `EncryptedPackage` and `EncryptionInfo`, which SheetJS reports as "File is password-protected"), size boundary at 10 485 760 and 10 485 761 bytes with the exact message text (3.5), a worker that answers after 30 001 ms (3.10), a `File` read that finishes at 14 999 and at 15 000 ms and one that does not finish by 15 001 ms (3.11) with its late bytes discarded and no worker created (3.13), a sample fetch that does the same (3.12) with the `AbortController` aborted, the same file opened again after a stop with a new timer and a fresh 30 second import limit that starts when the new bytes are in hand (3.14), a read or fetch of 14 000 ms followed by an import of 29 000 ms that succeeds (the limits do not add), an array formula with a range of several cells that counts as one formula (1.4), and a drop of two files.
- Example workbooks built for the new reasons and rejections: a formula using `NOW()` and one using `RAND()` (both named in one mark when together, 9.9), an array formula and its range cells (9.8), an unparsable formula such as a structured table reference (9.7), an unusable defined name (9.10), `MATCH(x,r,"")` over a sorted and an unsorted range (11.18 with and without a warning), `LOOKUP` over a sorted and an unsorted range (11.1, 11.4), a request with the same cell spelled `Sheet1` `A1`, `sheet1` `$a$1` and `SHEET1` `A$1` that lists two duplicate entries with their 1-based positions (2 and 3) and the first position (1) (8.7), a request with an unknown sheet, an input on a formula cell, a duplicate and an invalid output together that lists all four in request order (8.10), an input on an unknown sheet with the address `A1:B2` that is listed once with `unknown_sheet` and `invalid_address` (8.1, 8.2), an input on a formula cell with a value that is an object that is listed once with `formula_cell` and `invalid_value` in that order (8.3, 8.4), an input on a formula cell with a second assignment to the same cell that carries `NaN` that lists `formula_cell` for the first, and `formula_cell`, `duplicate_assignment` and `non_finite_number` for the second (8.3, 8.7, 8.9), an input on an empty cell with `Infinity` that is listed with `empty_cell` and `non_finite_number` (8.8, 8.9), two assignments to `Nope!A1` and `nope!$a$1` on a sheet that the workbook does not contain (`unknown_sheet` for both, and `duplicate_assignment` for the second, because their normalized forms match, 8.7), an assignment to `Sheet1!A1` followed by one to `Sheet1!A01` (the second is `invalid_address` only, and is not a duplicate), an input on an unknown sheet with the address `A01` (both `unknown_sheet` and `invalid_address`), a request with no workbook loaded that carries invalid items and still returns `no_workbook` with no entries (8.5), an input on a cell beyond the used range (8.8), `NaN`, `Infinity` and `-Infinity` inputs (8.9), and the address table of "Address grammar (8.2)" (accepted: `A1`, `a1`, `$a$1`, `$A1`, `A$1`, `XFD1048576`; rejected: `A01`, `A0`, `A00`, `A1048577`, `XFE1`, `AAAA1`, `A1:B2`, `R1C1`, `R[1]C[1]`, `1:1`, `A:A`, `Sheet1!A1`, an address with a space, empty text, a non-string). Names, one-cell tables and the new reasons: a name defined as `NOW()`, a name that uses that name, two names that use each other (circular, with every other definition on the walk still reported), a name that uses itself (circular), a name that the engine refuses and that is also written in a cycle of names (used directly, the cell gets the 9.10 mark and never the 9.15 mark; reached through another name's definition, the used name gets the 9.14 mark that names the refused name and the refused name gets no 9.15 mark), a loaded name that is on a cycle (used directly, the 9.15 mark and no 9.10 mark, with every other mark of its walk still present), a name `N` that only leads into a cycle it is not part of (circular mark for `N`, 9.15), a diamond of names that ends at `NOW()` (volatile through a name, and **not** circular), a diamond whose shared name is also reached through a name that uses a cycle (circular only because of the cycle), a name whose definition refers to a sheet the workbook does not contain (its definition text reads back as written and its value is `#REF!`, so it stays loaded with no unusable-name mark, and a cell that uses it shows an error-value Finding), a name whose definition does not parse (`=1+`, not loaded, `unusableName`), a name the engine refuses (`1abc`, not loaded), a workbook-scope definition that uses a sheet-scoped name (the used name is not seen, 9.17), a name that points to a cell that holds `NOW()` (an `upstream` mark and no `volatileViaName` mark), a formula using two volatile names (two marks, sorted A to Z), a name defined as `LOOKUP(...)` (unsupported through a name, 9.13), a name defined as `LOOKUP(...)` that is wrapped in `IFERROR` (still marked), a name that uses an unusable name (9.14), a sheet-scoped name that shadows a workbook-scoped name, a sheet-scoped name used on another sheet (not a use), a workbook-scoped name whose definition uses a sheet-scoped name (not a use, as HyperFormula resolved it), `OFFSET` unmarked as a volatile function, `INDIRECT` marked unsupported, `VLOOKUP(x,A1:A1,1,0)`, `VLOOKUP(x,A1,1,0)`, `VLOOKUP(x,$A$1,1,0)`, `VLOOKUP(x,Sheet2!A1,1,0)`, `VLOOKUP(x,T,1,0)` with `T` pointing to one cell, `VLOOKUP(x,INDEX(A1:C3,1,1),1,0)`, `VLOOKUP(x,OFFSET(A1,0,0,1,1),1,0)` and `VLOOKUP(x,OFFSET(A1,0,0,3,1),1,0)` (a table of several cells, still marked by the owner's decision), `VLOOKUP(x,ChainA,1,0)` with `ChainA` defined as the name `ChainB` and `ChainB` defined as one cell reference (marked, 9.12), a chain of names that is circular (`ChainA` defined as `ChainB`, `ChainB` defined as `ChainA`: no 9.12 mark, the 9.15 mark), a name defined as `INDEX(...)` and used as the table (marked, 9.12), a name defined as `OFFSET(...)` and used as the table (marked), the same names used inside the table argument (`IF(x,Idx,A1)`, `Idx+0`) (marked), `ChainA` defined as `ChainB` with `ChainB` defined as an `INDEX(...)` call (marked, through a chain), a circular chain of names where one definition contains an `INDEX(...)` call (not marked by 9.12, the 9.15 mark), a refused name used as the table whose stored definition text contains an `OFFSET(...)` call, and a chain that reaches such a refused name (not marked by 9.12, the 9.10 mark and the 9.14 mark), a name whose definition has no such call and is not one cell (for example `Sheet1!$A$1:$B$2`, `7` or `Rate*2`) (not marked), `VLOOKUP(x,A1:INDEX(A1:A5,3),1,0)`, `VLOOKUP(x,INDEX(A:A,1):INDEX(A:A,5),1,0)`, `VLOOKUP(x,OFFSET(A1,0,0,3,1):A5,1,0)` and `VLOOKUP(x,A1:OFFSET(A1,2,0),1,0)` (an `INDEX` or `OFFSET` call inside a range expression: the 9.12 mark, and for the forms the engine cannot parse also the 9.7 mark, listed in the order of 9.2 with the 9.7 mark first), `VLOOKUP(x,OFFSET(A1,0,0,C1,1),1,0)` (a cell reference as the size argument: the 9.7 mark from the parse failure and the 9.12 mark), and the same shapes over `HLOOKUP` (all marked with the 9.12 message, and no error-value Finding), `VLOOKUP(x,IF(TRUE,A1,A1),1,0)` (not marked), `VLOOKUP(x,IF(TRUE,INDEX(A1:C3,1,1),A1),1,0)`, `VLOOKUP(x,INDEX(A1:C3,1,1)+0,1,0)` and `VLOOKUP(x,N(OFFSET(A1,0,0,3,1)),1,0)` (a call nested in another function or an expression: marked), `VLOOKUP("INDEX(",A1:B3,2,0)` and a table argument with `INDEX(` only inside a string or a quoted sheet name (not marked), `VLOOKUP(x,A1:B1,2,0)`, `VLOOKUP(x,A1:A3,1)`, `HLOOKUP(x,A1:C1,1,0)` and `HLOOKUP(x,A1:A3,1,0)` (not marked), and `MATCH(x,A1:A1,0)` and `XLOOKUP(x,A1:A1,A1:A1)` (not marked, no error), a sample fetch that fails with a non-success response, with a network error, and with a 404 for a manifest path (a bundled sample file that is not found, 2.5: `fetch_failed` naming "fetching the sample", the workbook kept, a second selection fetches again from the beginning, 3.15 to 3.17), a request whose input has a sheet value that is not text (a number, `undefined`, an object) and a second input with the same non-text sheet value and the same address (each carries `unknown_sheet`, neither is a duplicate, 8.1, 8.7, and the entries read `sheet 1 is a number` and `sheet 2 is a number`), an Output_Cell whose sheet value is an object in a request with two inputs (its entry reads `sheet 3 is an object`, because N counts the Input_Assignments first and then the Output_Cells in the order listed, 8.1), an input whose sheet value is `undefined` (`sheet 1 is an undefined`), an input whose sheet value is `null` (`sheet 1 is null`, with no article, and the same for an Output_Cell, for example `sheet 3 is null` for the third item of the request) and one whose sheet value is an array (`sheet 2 is an array`), an Output_Cell with a sheet value that is not text placed after a valid output in a request where an earlier input is also rejected (its N is its position in the whole request and does not change with the number of rejected items, 8.1), and a cell with several reasons that lists the marks in the order of 9.2 with names sorted A to Z without regard to letter case.
- Named example tests for criteria that a property does not cover alone:
  - **"computed lookup range" (11.9, 11.8).** A workbook where an approximate `VLOOKUP` reads a range whose cells hold formulas (for example `=B1*2` over input cells in column B). Case one: the range is sorted ascending at load, so there is no Lookup_Warning. A Scenario_Run assigns inputs that would make the computed range unsorted during the run, and after the run the Findings list is unchanged and still holds no Lookup_Warning. Case two: the range is unsorted at load, so the Lookup_Warning exists, and a run whose inputs would make the computed range sorted leaves the warning in place. Both cases use a fresh load as the reference for the load-time values.
  - **"sample and file are one path" (2.4).** Example companion of Property 36: a bundled sample (the manifest entry, read through a fake fetch) and the same bytes as a dropped file give equal `WorkbookState`, and a test counts the calls so that both sources reach the same `importWorkbook` and `EngineClient.load` once each.
  - **Verification of 5.3 (5.6).** Criterion 5.6 says how 5.3 is verified, so it adds no run-time behavior. The automated half of that verification is Property 29 (which cites 5.6), the source scan test, the import graph test and the browser request test, all described under "Network and policy tests". Code review is the other half and is a review step, not a test. A failing test among these is treated as a defect.
- Error-value and circular-reference messages (10.7, 10.8): the exact-text tests, the tab-order test with `Ops' Q1` before `2026`, the verbatim sheet name test and the real-engine tests for inherited errors and cycles are described once, in the Planned tasks bullet "Error-value and circular-reference messages (10.7, 10.8)", and in task 16.2. They are part of this section.
- Examples for the override recalculation (6.3), the restore failure (7.9) and the failure message (13.6). These tests do not exist yet.
  - **TRUE or FALSE override (6.3).** A workbook that defines `TRUE` as `0` (workbook scope) and `FALSE` as `1` (sheet scope), with cells `=TRUE`, `=IF(TRUE,1,2)`, and a cell that reads another cell that depends on the name. The dependents are deterministic: no `RAND`, no volatile function. After load, every one of those values equals the value in the same workbook without the definitions, no value computed from the workbook's definition is present, and one `nameConflict` Finding exists per definition.
  - **Restore failure (7.9).** A fake engine instance whose restore batch throws, and one that leaves one cell at a different value so the read-back differs. In both cases `run` returns no outcome object (so no Cell_Results and no `runDurationMs`), `runScenario` rejects with an `EngineFailureError` of kind `fault` with the code `restore_exception`, and a second request waiting at the time is rejected too (13.2). Separate tests, through the service, check that the workbook state is empty with no Findings (13.6). Three further cases show that a correct restore is not reported as a failure: a high-precision number (0.1 + 0.2 as 0.30000000000000004, and 1.2345678901234567), a typed `#N/A` constant, and the text "#N/A", each overwritten by an input and restored, with the read-back by `getCellSerialized` equal to the load content (design `run` step 6).
  - **Failure message during a run (13.6).** For a `fault` response to a Scenario_Run that carries `restore_exception` and for one that carries `run_exception`, for a worker `error` and for a no-answer timeout at 10 000 ms, the message that the banner shows (reached through the service, not by calling `describeEngineFailure` twice) is the generic internal-fault text for the fault and the worker error, and the timeout text for the timeout, with the same form as for the same failure during a load. The test asserts on the fixed words and holds no library text and no fault code. The service is also checked for the discard (13.6): the workbook state is empty with no Findings after each of these failures, in a load and in a run. The message comparison between a load and a run is rendered by the banner (the component tests of the Findings panel and message banner).
- Engine examples recorded from the experiments: the HyperFormula parity table in Decision 3; `LOOKUP` unsupported; `IFERROR(LOOKUP(...),0)` marked; `TRUE`/`FALSE` names; apostrophe-prefixed text; the one-cell lookup table results recorded in Decision 5 and the Verification log (`VLOOKUP` and `HLOOKUP` over one cell give `#VALUE!`, `MATCH` and `XLOOKUP` do not; they pin HyperFormula 3.5.0 behavior, so a library upgrade that changes it is noticed; the cases recorded from the orchestrator's stored-formula run are written as formulas in cells of a loaded workbook); the defined-name results of the Verification log (formula names, chains, cycles, a diamond, scoped and global names, a workbook-scope definition that does not see a sheet-scoped name, names that do not parse); date serials for 1900 and 1904; sheet name order with integer-like names; sheet lookup by `toLowerCase()` (`sheet1`, `ÉA` found, `STRASSE` not found for `straße`).
- `buildEngineConfig` test for `licenseKey: 'gpl-v3'` (5.4). Manifest tests (2.1, 2.2, file exists). `package.json` tests: no version ranges (15.2), where the SheetJS tarball URL passes because it carries a full version and a URL without a version fails, license `GPL-3.0-only` (15.3), and the Playwright version in `package.json` equals the one in the image build argument (Decision 13). A lockfile test checks that the `xlsx` entry has a `resolved` tarball URL and an `integrity` value.
- SheetJS build test (planned task): runs the installed `xlsx` build over every sample workbook and over the handcrafted package of this design, and asserts the behaviors listed in Decision 11. Until it exists and passes, nothing in this design may be described as verified on the 0.20.x build beyond the one handcrafted workbook run recorded in the Verification log.
- Component tests (React Testing Library): drop and picker call one open function (1.1, 1.2); the empty-state text (14.4); the sample label (2.2); the Partial_Load_Message entry (14.6); no pass wording anywhere (14.5).
- Gate tests (15.4 to 15.6): run `local-ci/gate.sh quick` against temporary git repositories with and without `package.json` and with a failing and a passing app check.

### Network and policy tests (5.6, 16.5, 16.8 to 16.11)

- **Lockdown tests, one set for each worker (Engine_Worker and Import_Worker; 5.6, 16.5, 16.8).** Each entry module is loaded in a Node test with a fake worker global scope (an object that carries the five names), and the same set runs once in the browser test against each real worker. After startup: (a) each of `fetch`, `XMLHttpRequest` (called with `new`), `WebSocket` (with `new`), `EventSource` (with `new`) and `importScripts` throws when called, in the global scope of that worker; (b) the message of each thrown error holds no marker string, where the test first puts unique marker strings in the file name, the sheet names and the cell values of the workbook being handled, and passes marker text as the arguments of each call; (c) when the error is caught by the test, the call itself writes nothing to the console, because the lockdown has no logger. When the error is uncaught (the test lets it escape a request handler of the worker host, as library code would), the host maps it to a fault with the code `network_disabled` and the worker's category (`engine` for the Engine_Worker, `import` for the Import_Worker), and a console spy behind `safeLog` receives exactly one record, an object whose only keys are `category` and `code`, with no other text and no marker string; over a whole import or load the console records only objects made of an error category and an error code (16.5); (d) no user-facing text about the call is produced: the test renders the app state after the uncaught error and asserts that no text names the call, the API or a marker string, and that the only visible text is the generic failure message that every fault produces (the test also asserts that a call made at the worker's top level outside a request is handled as any other worker error, with one record and the same generic message); (e) no network request is recorded for the call. The list under test is exactly the five Disabled_Network_APIs. `sendBeacon` is not in it, because it is not in a worker's scope. The Node set does not prove anything about a real browser worker, which is why the browser set exists, and the browser set cannot run until Decision 13 is built. Passing these tests says the code throws as designed. It does not say that no Workbook_Data left the browser, which rests on Property 29, the source scan, the import graph test, the browser request test and code review (5.6, 16.8).
- **Policy unit tests**: parse the generated policy. Assert `default-src 'none'`, `connect-src 'self'`, `worker-src 'self'`, no `*`, no `http:` or `https:` scheme source, no `unsafe-eval`, and that the meta content and `_headers` content are produced from the same function.
- **Source scan test**: fails if `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts`, dynamic `import(` of a non-relative specifier, or `console.` appears outside `src/net/fetchSample.ts` and `src/log/safeLog.ts`. ESLint `no-restricted-globals` and `no-console` enforce the same at edit time.
- **Import graph test**: `hyperformula` is imported only by `hyperformulaAdapter.ts`, `xlsx` only by `sheetjsAdapter.ts` (and the SheetJS `CFB` helper through the same adapter), and neither is reachable from `src/app` or `src/client` (5.1).
- **Browser test (Playwright, Chromium from the dev image of Decision 13, against the production build served with its own `dist/_headers`, see Decision 2)**: records requests from the page and from each worker (listening on both the page and the browser context, since which one reports dedicated-worker requests was not confirmed). It opens a marker workbook through the harness page `e2e/harness.html` (not part of the production build; it exposes the real `EngineClient` so scenario runs can execute), runs scenarios, and asserts every request is same-origin and on the allowed list (the built files and the fixed sample path). Canaries: the page and a probe worker (without the lockdown module) each try to fetch an external URL with a marker, and both must be blocked and raise a `securitypolicyviolation`. A separate check opens a sample and asserts exactly one request to the fixed path (2.3, 16.3). A responsiveness check dispatches an input event during a large load (5.2).
- **Release check, not automated here**: after the first Netlify deploy, request the page and the hashed worker script under `/assets/` with `curl -sI` and confirm both carry the `Content-Security-Policy` header with the production value.
- **What the browser tests cannot do until Decision 13 is built**: they need Chromium in the dev image. The tests can be written earlier, and the task notes must say they have not run until the image exists.

### Limits of the tests

- Property 5 compares the engine with a small reference evaluator. Property 9 compares the engine with itself (a run against the same request on a fresh load of the original model). Property 13 compares an output with the value assigned to it. Only Property 5 compares HyperFormula with another implementation, and only for the small arithmetic grammar of the reference evaluator.
- Nothing here compares results with Excel or LibreOffice.
- The tests use handcrafted and SheetJS-written files. Files written by spreadsheet programs were not available to this design pass.
- The browser tests run Chromium only, behind a test server that applies the `/*` rule of `_headers`. They do not run Firefox or Safari, and they do not reproduce Netlify's own rule matching.

## Verification log

### Verified by reading source and docs (HyperFormula 3.5.0 package, SheetJS 0.18.5 package, vendor docs)

- HyperFormula 3.5.0 `commonjs/DependencyGraph/SheetMapping.js`: `canonicalizeSheetName(name)` returns `name.toLowerCase()`, and sheet lookup goes through it.
- SheetJS installation docs (`docs.sheetjs.com`, Node.js installation page): tarballs at `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`, direct install by package manager, the npm registry copy is out of date with 0.18.5 as its latest, the CDN is the authoritative source, vendoring the tarball is recommended for stability, and the prototype pollution report is resolved in 0.19.3.
- Netlify docs, "Custom headers" (`docs.netlify.com`): `_headers` file syntax, wildcard paths, same-name headers joined, global for all deploys unless the build copies a context-specific file, and applies only to files served from Netlify's own store.
- Playwright docs, "Docker" and "Browsers": the Docker page names v1.64.1 and shows a build-your-own image from `node:26-bookworm` with `npx -y playwright@1.64.1 install --with-deps`, recommends `--init` and `--ipc=host`, and says the image is not for visiting untrusted sites. The browsers page documents `PLAYWRIGHT_BROWSERS_PATH`, and `--only-shell` and `--no-shell`.

- Registered lookup functions and their parameter defaults (`LookupPlugin`): `VLOOKUP` and `HLOOKUP` default sorted TRUE; `MATCH` type default 1; `XLOOKUP` match_mode default 0 and search_mode default 1, with accepted values `[0,-1,1,2]` and `[1,-1,2,-2]`. `LOOKUP` is not in the plugin.
- `MATCH` over a range with more than one row and one column returns #N/A (`doMatch`).
- An empty lookup key becomes 0 (`zeroIfEmpty`).
- `gpl-v3` resolves to the unrestricted entitlement, and function gating only applies to restricted entitlement keys (`LicenseEntitlement`, `FunctionCallLicenseGate`, `licenseResolution`).
- An `EMPTY` AST node exists for a written-but-empty argument and `FunctionPlugin` tracks it.
- SheetJS: `xlfn` option controls `_xlfn.` stripping; `sheetStubs` controls whether value-less cells are kept; shared formulas are expanded with `shift_formula_xlsx`; `bookVBA` fills `vbaraw`; there is no `bookFiles` option in 0.18.5.

### Verified by running (dev container, Node 26.13.1, hyperformula 3.5.0, xlsx 0.18.5)

- HyperFormula: the 423-name function list and the presence or absence of each name listed in Decision 5; empty versus omitted arguments (Decision 3 table); `""` versus empty in lookups; bare `TRUE` and `FALSE` failing and then working as build-time named expressions, and also working when added after the build (dependent cells re-evaluate); workbook-defined `TRUE` overriding and being replaceable; text coercion and the apostrophe prefix; `calculateFormula` shapes; `getCellDependents` and `getCellPrecedents` including named-expression nodes; cycle values (`CYCLE` type on every cell in and depending on the cycle); `isItPossibleToSetCellContents` returning true for formula cells (so the engine must keep its own formula-cell set); error object shape (`type`, `message`, `address`); 1900 and 1904 serials; integer-like sheet name ordering; `maxRows` 1 048 576 and `maxColumns` 16 384 accepted; `_xlfn.XLOOKUP(` and `[1]Sheet1!A1` giving parse errors; build and set-restore timings.
- SheetJS on handcrafted packages: formulas with no cached value are lost without `sheetStubs: true`; `_xlfn.` is stripped unless `xlfn: true`; shared formulas expand correctly for the shapes tried; `Workbook.Sheets[i].Hidden`, `Workbook.Names` (with `Sheet` for local scope), and `WBProps.date1904`; array formulas carry `F`; `CFB.read` lists zip and OLE entries; SheetJS accepts text, CSV and empty input as workbooks; truncated zips and zips without a workbook throw "Unsupported ZIP file"; an OLE container with `EncryptedPackage` throws "File is password-protected".

### Verified by running in this revision (throwaway container directories under `/tmp`, nothing in the repo, nothing on the Mac)

- **SheetJS 0.20.3 from the CDN tarball, and 0.18.5 from npm, same script, same handcrafted workbook, identical output.** Environment: dev container, Node 26.13.1, `npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`. The install wrote a lockfile entry with `version` 0.20.3, `resolved` the CDN URL, `integrity` `sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`, and `license` `Apache-2.0`. Observations on both builds: value-less formula cells kept as `t: 'z'` stubs with `f` under `sheetStubs: true` and the nine formula cells without a cached value lost under `sheetStubs: false` (the array anchor, which had a cached value, stayed); `_xlfn.XLOOKUP(` kept with `xlfn: true` and stripped with `false`; trailing commas in `MATCH(2,A1:A3,)` and `VLOOKUP(2,A1:B3,2,)` kept; shared formula `A1*2+Rate` expanded to `A2*2+Rate` and `A3*2+Rate`; `&#13;&#10;` in a formula became one `\n`; an array anchor with `f` and `F: 'D1:D2'` and a second range cell with only `F` and a cached value; `Workbook.Sheets[i].Hidden` 0, 1, 2 for visible, hidden and very hidden; `Workbook.Names` with a `Sheet` index for the sheet-local name; `WBProps.date1904` true; `CFB.read` on a zip lists `Root Entry/`-prefixed names plus a `\u0001Sh33tJ5` entry, and the macro, pivot table and external link parts and the external link rels text (target `Budget.xlsx`) were readable; a 3-byte fake `xl/vbaProject.bin` gave no `vbaraw` with `bookVBA: true`; an OLE container with `EncryptionInfo` and `EncryptedPackage` threw "File is password-protected"; a zip cut in half, a zip with the last 30 bytes cut, and a zip without workbook parts threw "Unsupported ZIP file"; plain text and an empty buffer parsed as a one-sheet workbook.
- **Playwright 1.64.1 Chromium on arm64 Linux.** Environment: `docker run --platform linux/arm64 node:26.13.1-bookworm-slim` on OrbStack, as root `npm install playwright@1.64.1` and `npx playwright install --with-deps chromium` with `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`, then a script run as uid 1000 (`runuser -u node`). Result: Chromium 156.0.8078.4 launched (headless shell, default `chromium.launch()`), `process.arch` `arm64`. Browser files on disk: `chromium-1248` 400 MB, `chromium_headless_shell-1248` 276 MB, `ffmpeg-1013` 4 MB. Headed mode, the full-browser new headless mode (`channel: 'chromium'`), `--only-shell`, `ipc` and `init` options, and a `compose.yaml` build were not run.
- **CSP on workers in that Chromium**, with a local server on one port and a target server on another. Six cases (no page CSP or a page CSP of `default-src 'self'; connect-src 'self'`, with or without a header `default-src 'none'; connect-src 'self'` on the worker script, each for a classic worker and a module worker): a header on the worker script blocked the cross-origin `fetch` and raised `securitypolicyviolation` for `connect-src` in all four cases that had it, with same-origin fetches still allowed; a page CSP without a header on the worker script did not block the worker's cross-origin `fetch` (the target server logged the request), in both classic and module workers; the page's own cross-origin fetch was blocked by the page CSP. Only Chromium was run. `blob:` workers were not run.
- **HyperFormula sheet names.** `getSheetId('sheet1')` found `Sheet1`, `getSheetId('ÉA')` found `Éa`, `getSheetId('STRASSE')` did not find `straße` while `getSheetId('STRAßE')` did, `addSheet('sheet1')` and `addSheet('ÉA')` threw `SheetNameAlreadyTakenError`, and `buildFromSheets` with sheets `S` and `s`, or `É` and `é`, threw the same error. `simpleCellAddressFromString` accepted `$A$1` and `a1`.
- **HyperFormula function names.** `getRegisteredFunctionNames('enGB')` again returned 423 names. A filter on RAND, NOW, TODAY, UUID, CURRENT, OFFSET, INDIRECT, LOOKUP, MATCH, INFO and CELL returned `NOW`, `TODAY`, `VLOOKUP`, `HLOOKUP`, `XLOOKUP`, `MATCH`, `RAND`, `RANDBETWEEN` and `OFFSET`.

### Verified by running in the revision for the owner's resolutions (throwaway directory `/tmp/hfcheck` inside the dev container, `npm install hyperformula@3.5.0`, Node 26.13.1, nothing in the repo, nothing on the Mac)

Two small scripts, run once each. The data was `A1:B3 = 10,100 / 20,200 / 30,300` on one sheet, built with `buildFromSheets`, `licenseKey: 'gpl-v3'`, and two named expressions (`T` = `Sheet!$A$1`, `U` = `Sheet!$A$1:$B$1`). No `TRUE` or `FALSE` names were defined, so `0` and `1` were used for the fourth argument.

- **Lookups over small tables (cell values).** `VLOOKUP(10,A1:A1,1)`, with the fourth argument `0`, and with `1`: all `#VALUE!` ("Wrong type of argument"). `VLOOKUP(10,A1,1)` (a single reference), `VLOOKUP(10,T,1)` (a name to one cell): `#VALUE!`. `VLOOKUP(10,A1:B1,2,0)` and `VLOOKUP(10,A1:B1,2)`: 100. `VLOOKUP(20,A1:A3,1)`: 20. `HLOOKUP(10,A1:A1,1)` and `HLOOKUP(10,A1:A1,1,0)`: `#VALUE!`. `HLOOKUP(10,A1:A3,1)`: 10. `HLOOKUP(10,A1:B1,2,0)`: `#REF!` ("Index too large"), which is a poor test of a one-row table for `HLOOKUP` (the index chosen was out of range), so that case is not used as evidence for anything.
- **`calculateFormula` shapes.** `=A1:A1`, `=A1`, `=T`, `=INDEX(A1:B3,1,1)`, `=OFFSET(A1,0,0)` and `=OFFSET(A1,0,0,1,1)` each returned the scalar 10, so a value cannot tell a one-cell range from a single reference or a literal (`=5` returned 5). `=A1:B1` and `=U` returned the matrix `[[10,100]]`.
- **`VLOOKUP` over a one-cell `OFFSET` or `INDEX` result:** `#VALUE!` in both cases (evaluated with `calculateFormula`). `VLOOKUP(10,U,2,0)` over a name that points to a 1 by 2 range returned 100.
- **Not run in that revision:** `MATCH`, `XLOOKUP` or `LOOKUP` over one cell (the next subsection covers `MATCH` and `XLOOKUP`; `LOOKUP` is unsupported and was not run), `HLOOKUP` over a one-row table of several cells with a valid index, a table argument that is a union, and anything in Excel or LibreOffice. Names (formula names, chains, cycles, scopes) were run in the next subsection.

### Verified by running in the latest revision (one-cell lookups, and defined names)

**One-cell lookup check, run by the orchestrator in this session and recorded here as it was run.** HyperFormula 3.5.0 was installed with `npm i hyperformula@3.5.0` in `/tmp/hf` inside a `docker compose run --rm -T dev` container. Each case was evaluated with `hf.calculateFormula(formula, 0)` on the sheet `[[1,2,3],[0,0,0],[0,0,0]]`, built with `buildFromArray` and `licenseKey: 'gpl-v3'`. Results:

| Formula | Result |
| --- | --- |
| `VLOOKUP(1,A1:A1,1,0)` and `VLOOKUP(1,A1:A1,1,1)` | `#VALUE!` |
| `HLOOKUP(1,A1:A1,1,0)` and `HLOOKUP(1,A1:A1,1,1)` | `#VALUE!` |
| `MATCH(1,A1:A1,0)`, `MATCH(1,A1:A1,1)`, `MATCH(1,A1:A1,-1)`, `MATCH(1,A1,0)`, `MATCH(1,A1,1)` | 1 |
| `XLOOKUP(1,A1:A1,A1:A1)`, `XLOOKUP(1,A1,A1)` | 1 |
| `XLOOKUP(1,A1:A1,A1:A1,"none",1)` and with `-1` (match_mode), and with search_mode 2 and -2 | 1 |
| `XLOOKUP(5,A1:A1,A1:A1,"none")` | `"none"` |
| `MATCH(5,A1:A1,0)` | `#N/A` |
| Controls over several cells: `VLOOKUP(1,A1:B1,2,0)` | 2 |
| `VLOOKUP(1,A1:A3,1,0)`, `HLOOKUP(1,A1:C1,1,0)`, `HLOOKUP(1,A1:A3,1,0)`, `MATCH(1,A1:A3,0)`, `XLOOKUP(1,A1:A3,A1:A3)` | 1 |

Conclusion: only `VLOOKUP` and `HLOOKUP` over a one-cell table return `#VALUE!`, so only they are marked (9.12). `MATCH` and `XLOOKUP` are not.

**Re-run by this agent.** In this revision the same cases were run again with the same method (`docker compose run --rm -T dev sh -c '...'`, `npm i hyperformula@3.5.0` in `/tmp/hf`, `calculateFormula(formula, 0)` on the same sheet, `licenseKey: 'gpl-v3'`). Every case in the table gave the same result. The `XLOOKUP` search_mode cases in the re-run were written as `XLOOKUP(1,A1:A1,A1:A1,"none",0,2)` and `...,0,-2)`.

Limits of that check: it used `calculateFormula` and not formulas stored in cells of a loaded workbook. Only the argument shapes listed were run. `XMATCH` and `LOOKUP` are unsupported in HyperFormula 3.5.0, so they were not run. Nothing was compared with Excel or LibreOffice. `HLOOKUP` over a one-row table with an index beyond the width was not run.

**Defined-name checks, run by this agent** (three throwaway scripts in `/tmp/hf` inside `docker compose run --rm -T dev` containers, `npm i hyperformula@3.5.0` each time because the container's `/tmp` does not persist, `buildFromSheets` and `addNamedExpression`, `licenseKey: 'gpl-v3'`, nothing written to the repo; a first attempt of the second script failed because `/tmp/hf` was missing, so `cd` failed and nothing ran). Results:

- A name defined as `=NOW()` and used in a cell evaluated to a number, and the cell's precedents were the name node (`sheet: -1`).
- A chain `Outer = Inner*2`, `Inner = NOW()` evaluated to a number with the names listed in either order.
- `X = Y+1`, `Y = X+1`, used as `=X`, gave `#CYCLE!`. `Z = Z+1`, used as `=Z`, gave `#CYCLE!`. `N = A+1`, `A = B+1`, `B = A+1`, used as `=N`, gave `#CYCLE!` while an unrelated cell using a name defined as `=1` gave 1. A diamond (`Top = L+R`, `L = C+1`, `R = C+2`, `C = NOW()`) evaluated to a number.
- A global name `Rate` (0.1) and a name `Rate` scoped to the first sheet (0.2): the first sheet's cell gave 0.2 and the second sheet's cell gave 0.1. A name scoped to the first sheet only, used on the second sheet, gave `#NAME?`.
- A name `rate` used as `RATE` gave its value (names compare without regard to letter case, one case).
- A name `=S1!$A$1` gave the cell's value. A name defined as `=LOOKUP(1,S1!$A$1:$B$1)` gave `#NAME?`. A name that uses an undefined name gave `#NAME?`.
- A global name `Outer = Loc+1` with a name `Loc` scoped to the first sheet only: both sheets gave `#NAME?`. With a global `Loc` (100) added as well as the scoped `Loc` (5), both sheets gave 101. So a workbook-scope definition resolved names at workbook scope only.
- `addNamedExpression("Q","=1+")` and `("Q","=S1!A1:")` were accepted, the stored formula read back as `=#ERROR!`, the value was `#ERROR!`, and a cell using the name gave `#ERROR!`. `=Nope!$A$1` was accepted and gave `#REF!`. A relative reference `=S1!A1` threw `NoRelativeAddressesAllowedError`. The name `1abc` gave `false` from `isItPossibleToAddNamedExpression` and threw `NamedExpressionNameIsInvalidError` when added. Adding `q` after `Q` threw `NamedExpressionNameIsAlreadyTakenError`.

Limits of the name checks: one small workbook per case. How a sheet-scoped definition resolves the names it uses was not run. Names loaded through SheetJS (the `Ref` text conversion) were not run. The walk code itself does not exist yet, so nothing says it matches these observations. Nothing was compared with Excel or LibreOffice.

### Verified by running in the revision for the owner's answers

**Run by this agent** (container `docker compose run --rm -T dev sh -c '...'`, `mkdir -p /tmp/hf3`, `npm i hyperformula@3.5.0` there, Node 26.13.1, `HyperFormula.version` printed `3.5.0`, `licenseKey: 'gpl-v3'`, nothing written to the repo, nothing run on the Mac). Two scripts. The first stopped partway: its first part printed seven cases (in which the names `Chain2` and `Chain1` were refused at build with `NamedExpressionNameIsInvalidError`, and the reason was not examined), and its second part then threw an uncaught `NamedExpressionNameIsInvalidError` when it added `Chain2`. The second script used the names `ChainA` and `ChainB`, which were accepted, and ran to the end.

- **A definition that refers to a sheet the workbook does not contain (9.10).** Each of `Missing = =Nope!$A$1`, `MissingRange = =Nope!$A$1:$B$2` and `MissingCalc = =Nope!$A$1+1` was passed as a named expression at build time, on a workbook with the sheets `Sheet1` and `Other`. The build succeeded in all three cases, `getNamedExpressionFormula` returned the text as written (`=Nope!$A$1`, `=Nope!$A$1:$B$2`, `=Nope!$A$1+1`), and `getNamedExpressionValue` returned an error value of type `REF` with the message "Sheet does not exist." (`#REF!`). A definition `=1+` passed at build time was accepted, `getNamedExpressionFormula` returned `=#ERROR!`, and the value was an error of type `ERROR` ("Parsing error."). `Good = =Sheet1!$A$1` gave 1. A cell formula `=Missing` stored on `Sheet1` (name added after the build) gave the `REF` error, and after `addSheet("Nope")` the same cell gave `null` (an empty cell), so a name that refers to a missing sheet follows the sheet if it is added later.
- **Result against the requirement.** 9.10 now says that a definition is not loaded when the engine refuses it or when its definition text reads back from the engine as an error, and that a loaded name whose value is an error stays loaded. This run matches that: the stored definition text of `=Nope!$A$1` reads back as written (so the name is loaded) while its value is `#REF!`, and `=1+` reads back as `=#ERROR!` (so the name is not loaded). The design tests the stored definition text.
- **Names after the build.** `Missing`, `Good`, `ChainB = =Sheet1!$A$1` and `ChainA = =ChainB` were added after the build with `addNamedExpression` and were accepted.
- **A chain of names that ends in one cell (9.12).** Formulas stored in cells of `Sheet1`: `=VLOOKUP(1,Good,1,0)`, `=VLOOKUP(1,ChainA,1,0)`, `=VLOOKUP(1,ChainB,1,0)` and `=HLOOKUP(1,ChainA,1,0)` all returned `#VALUE!` ("Wrong type of argument"). `=VLOOKUP(1,Sheet1!A1:B2,2,0)` returned 2. This was run only on this sheet (`[[1,2,3],[4,5,6]]`), one case for each of these.
- **Limits.** One small workbook per case. The names were added and read back through the API, not through a workbook file. Nothing was compared with any other spreadsheet program.

**Run by the orchestrator in this session, not re-run by this agent** (HyperFormula 3.5.0 installed with `npm i hyperformula@3.5.0` in `/tmp/hf2` inside a `docker compose run --rm -T dev` container): the stored-formula one-cell lookup check described in Decision 5 (`Sheet1` data `A1:C3 = [[1,2,3],[4,5,6],[7,8,9]]`, a sheet `Data = [[1,2,3]]`, a named expression `OneCell = =Sheet1!$A$1:$A$1`, built with `buildFromSheets`, formulas stored in cells of column E and read with `getCellValue`). Its results are recorded in Decision 5 as the orchestrator reported them. Its limits: only those argument shapes, no comparison with Excel or LibreOffice, names that refer to one cell directly (a chain of names was run only by this agent, above), and `XMATCH` and `LOOKUP` are unsupported and were not run.

### Run by the orchestrator in this session for the updated requirements (not re-run by this agent)

This agent ran no command in the revision that recorded these runs, and has no output of its own for them. They are recorded from the orchestrator's report. Each used `docker compose run --rm -T dev` with HyperFormula 3.5.0 installed by `npm i hyperformula@3.5.0` in a throwaway directory under `/tmp`, with nothing written to the repo and nothing run on the Mac.

- **Range expressions with `INDEX` and `OFFSET` (`/tmp/hf4`).** A sheet with `A1:A5` = 1 to 5, formulas stored in column E through `buildFromSheets`, values read with `getCellValue` and formula text with `getCellFormula`. `VLOOKUP` and `HLOOKUP` over `INDEX(A:A,1):INDEX(A:A,5)` and over `INDEX(A:A,1):INDEX(A:A,1)`, and `SUM` over the same two range expressions, are parsing errors ("Expecting token of type RParen but found ':'"), in exact and approximate mode. `A1:INDEX(A1:A5,3)` and `A1:INDEX(A1:A5,1)` are parsing errors ("Expecting: one of these possible Token sequences: [CellReference] [OffsetProcedureName]"). `OFFSET(A1,0,0,3,1):A5` is a parsing error ("Range offset not allowed here"). `A1:OFFSET(A1,2,0)` is accepted, and `getCellFormula` reads it back as `=VLOOKUP(3,A1:A3,1,0)` with value 3. `A1:OFFSET(A1,0,0)` reads back with `A1:A1` and gives `#VALUE!`. Controls: `VLOOKUP(3,A1:A5,1,0)` and `VLOOKUP(3,A:A,1,0)` give 3, `HLOOKUP(3,A1:A5,1,0)` gives `#N/A`, `VLOOKUP(1,A1:A1,1,0)` gives `#VALUE!`. Limits: only these shapes, no comparison with any other program.
- **`OFFSET` and `INDEX` with cell-based arguments (`/tmp/hf6`, and a first run in `/tmp/hf5`).** A sheet with data `A1:A5`, `C1` = 3, `C2` = 0, formulas stored in cells through `buildFromSheets`, values read with `getCellValue`. `=SUM(OFFSET(A1,0,0,3,1))` gave 6 and `=VLOOKUP(1,OFFSET(A1,0,0,3,1),1,0)` gave 1. With a cell reference in a size or offset argument the engine reports a parsing error: `=VLOOKUP(1,OFFSET(A1,0,0,C1,1),1,0)`, `=SUM(OFFSET(A1,0,0,C1,1))` and `=SUM(OFFSET(A1,0,0,C1+0,1))` ("Fourth argument to OFFSET is not a static number"), `=SUM(OFFSET(A1,C2,0,2,1))` and `=VLOOKUP(1,OFFSET(A1,C2,0,1,1),1,0)` ("Second argument ... is not a static number"), `=VLOOKUP(1,OFFSET(A1,0,C2,3,1),1,0)` ("Third argument ... is not a static number"). `=VLOOKUP(1,INDEX(A1:A5,C1),1,0)` gave `#VALUE!` with `C1` = 3, and `=VLOOKUP(1,INDEX(A1:C5,0,C2),1,0)` gave `#VALUE!` with the message "Argument cannot be less than 1" with `C2` = 0. The first run in `/tmp/hf5` used `setCellContents` on `C1` and showed the same parsing errors before and after the change. Limits: only these formulas, the effect of changing `C1` was examined only in the `/tmp/hf5` run, and nothing was compared with any other program.
- **What the two runs mean for the design.** They are used in Decision 5. They show that a scenario run in HyperFormula 3.5.0 cannot change the size of an `OFFSET` result (non-static arguments are parsing errors) while the size of an `INDEX` result can follow input cells. They do not show anything about any other spreadsheet program.

### Verified by running for the owner's decision "Sheet-scoped names with OFFSET" (2026-11-25)

Method: throwaway Vitest probes through the adapter in the `dev` container, 2026-11-25, HyperFormula 3.5.0. Nothing was kept in the repo and nothing was run on the Mac.

- **Throws.** Loading `Rate+OFFSET(A1,1,0)` on Sheet1 with `Rate` scoped to Sheet1 throws "There is no AST with such key in the cache" in `addNamedExpression`. Passing the name to `buildFromSheets` throws too. A lower-case use (`rate+offset(A1,1,0)`), a dependent cell `E1 = D1*2`, and two such cells all throw.
- **Built empty and written after the names,** the same cells load with the right values (7, 14, and 7 and 35).
- **Loads without a throw:** the same formula with only a workbook-scoped `Rate`; the cell on another sheet than the name's scope; `Rate+INDEX(A1:A3,2)`; `Rate+1` and `OFFSET(A1,1,0)` in separate cells; a scoped name whose definition holds the `OFFSET` call (`SUM(Rng)` with `Rng = OFFSET(Sheet1!$A$1,0,0,3,1)` gives 6); `"Rate"&OFFSET(A1,1,0)`.
- **`OFFSET` with a defined name as an argument** (`OFFSET(A1,0,0,Rate,1)`, `SUM(OFFSET(Start,0,0,3,1))`) evaluates to `#ERROR!` in HyperFormula 3.5.0, built directly or written later.
- **Limits.** Only these shapes were run. The rule that a scoped name on any sheet defers the cell is wider than the throw: the cell on another sheet than the name's scope loads without a throw, and is deferred anyway, so the rule is simple to test and does not depend on which sheet the name is scoped to. Nothing was compared with any other program.

### Found by web search

- npm `xlsx` 0.18.5 is affected by CVE-2023-30533 (fixed in 0.19.3) and CVE-2024-22363 (fixed in 0.20.2), per public advisory pages. Newer SheetJS builds are not on npm. The fix versions were not re-read in this revision, and the fixes were not tested.
- CSP specification text attaches policies to Documents and WorkerGlobalScopes, and describes local-scheme inheritance for documents. One forum answer reports a browser not enforcing a header on a worker script.

### Not verified (assumed)

- Any behavior of Excel or LibreOffice.
- Browser behavior other than the one Chromium run above: CSP on workers in Firefox and Safari, `blob:` worker inheritance, Playwright reporting of worker requests (the listening point for dedicated-worker requests), timing in a browser, the ESM build of SheetJS inside a Vite worker bundle.
- SheetJS 0.20.x on anything except the one handcrafted workbook: the sample workbooks (they do not exist yet), files written by Excel, a real macro-enabled file, shared formula shapes beyond the one tried, array formula layouts, error-constant cells, a 10 MiB file, and whether the two advisories are fixed in practice. SheetJS 0.20.x also was not checked for the other options in the importer's option list (`bookFiles`, `cellNF`, `cellStyles`, `cellHTML`).
- Netlify: nothing was deployed. That `/*` in `_headers` covers the worker script path under `/assets/`, and that a worker script served from Netlify carries the header, rest on the docs and on the Chromium run. The release check tests it.
- The compose build of the Playwright steps (Decision 13), `--only-shell`, the `init` and `ipc` options under OrbStack, the apt package size, and Playwright versions above 1.64.1.
- How non-ASCII sheet names are case-folded was not checked against Excel. The sheet comparison in this design follows HyperFormula. The design makes no other claim about Excel.
- How HyperFormula resolves the names used inside a sheet-scoped name definition was checked in PR #28 review round 2 (workbook scope, see "Names inside a definition"). Not checked: names loaded through SheetJS and every behavior of names in Excel or LibreOffice. The cases listed in the defined-name checks above were run, one small workbook each. The `INDEX`, `OFFSET` and name-to-one-cell results were observed in only one tiny workbook. The name expansion code is built and follows the workbook-scope rule.
- Whether npm refuses to install the SheetJS tarball when its bytes no longer match the lockfile hash: not run. A planned task checks it (see "Planned tasks to carry into the tasks phase").
- File reading and fetching: `File.arrayBuffer()` and `fetch` with an `AbortController` were not run in any browser here. That aborting a `fetch` also aborts the read of its body, and how long a stalled read keeps running after the app stops waiting, rest on the specifications, not on a run.
- Error-constant codes other than `#N/A`, `#REF!`, `#NULL!` and `#GETTING_DATA` loading as errors in HyperFormula (`#NULL!` and `#GETTING_DATA` load as text), and HyperFormula error type strings other than the ones observed.
- HyperFormula defaults other than those named (for example `matchWholeCell`, `useWildcards`, `accentSensitive`) were not compared with Excel.
- The code for this revision is partly built. The name walk, the name expansion and the shape reader exist. Not confirmed against the code in this edit: the `sheet N is a TYPE` text of a rejection entry.
- No command was run for a refused name that is also written in a cycle of names, for a defined name whose definition is an `INDEX` or `OFFSET` call used as a lookup table, or for a chain of names that ends in such a call. What HyperFormula 3.5.0 returns for those is not recorded, and the rules for them rest on the requirements and not on an observation.
- The revision for requirements 8.1, 9.10, 9.12 and 9.14 to 9.16 ran no command. The `OFFSET` and `INDEX` evidence it relies on is the orchestrator's `/tmp/hf4`, `/tmp/hf5` and `/tmp/hf6` runs recorded above, which this agent did not re-run.
- A real 404 for a bundled sample in a browser (2.5): not run.
