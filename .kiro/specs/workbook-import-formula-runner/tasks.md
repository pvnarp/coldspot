# Implementation Plan: Workbook Import and Formula Runner

## Overview

The design is written in TypeScript, so every task uses TypeScript (strict, no `any`, explicit return types on exports). The plan builds the feature from the bottom up: scaffold and gate, dev image, SheetJS install, pure helpers, the formula and name analysis, sample workbooks, the importer and Import_Worker, the engine and Engine_Worker, the clients and service, the policy files, the React UI, then browser tests and documentation. Each group ends with a checkpoint.

Conventions that apply to every task:

- Every node, npm and test command runs as `docker compose run --rm dev <command>`. Nothing runs or is installed on the Mac. Dependencies are pinned to exact versions.
- Tests are required. Never edit or delete a test to make it pass. If a test looks wrong, stop and say why.
- Property-based tests use fast-check with at least 100 runs and carry the tag `Feature: workbook-import-formula-runner, Property N: <title>`. Kiro runs property-based tests only in the IDE. The same suites also run in the container with `docker compose run --rm dev npm test`, which is what the gate uses.
- Browser tests (Playwright with Chromium) cannot run until task 2 builds the dev image. They are written in task 25 and must not be reported as passing until they have actually run in that image. The gate's app check runs the whole e2e suite (`npm run test:e2e`) after the unit tests.
- No task says a thing ran, passed or was verified unless it did. Record limits next to results.
- No em dashes or en dashes anywhere, including code, test names and messages.
- Do not use Kiro's "Run all" tasks. Run one task at a time.

## Tasks

- [x] 1. Scaffold the app and wire the gate
  - [x] 1.1 Scaffold the Vite, React and TypeScript project in the dev container
    - Create `package.json` (`"license": "GPL-3.0-only"`, `"private": true`, `"type": "module"`), `tsconfig.json` (strict), `vite.config.ts` (React plugin, `build.assetsInlineLimit: 0`, worker format `es`), a Vitest config (Node environment by default, jsdom chosen per file, excludes `e2e/**`), `eslint.config.js`, `index.html`, a minimal `src/main.tsx` and `src/vite-env.d.ts` so typecheck and build run. Task 24.3 replaces the placeholder entry.
    - Install through `docker compose run --rm dev npm install --save-exact ...`: TypeScript 7.0.2, React 19.3.1 and react-dom, Vite 8.3.8, HyperFormula 3.5.0, Vitest, fast-check, jsdom, Testing Library, ESLint, typescript-eslint, `@vitejs/plugin-react` and the type packages. The design's version numbers for the tools other than the four pinned ones are candidates: confirm each against the registry at install time and pin it exactly, with no `^`, `~` or ranges. Keep a one line reason for each dependency for the pull request.
    - Add scripts: `typecheck` (`tsc --noEmit`), `lint`, `test` (`vitest --run`, never watch), `build`, `dev`. The `test:e2e` script is added in task 2.2.
    - ESLint rules from the design: `no-console`, `no-restricted-globals` for `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts`, and `no-restricted-imports` so `hyperformula` and `xlsx` can be imported only from their adapter files. Allow the exceptions only in `src/net/fetchSample.ts`, `src/log/safeLog.ts`, `src/worker/lockdown.ts`, test files and `scripts/`.
    - Extend `.gitignore` with `test-results/` and `playwright-report/` only after reading it. `dist/` is already ignored. Do not touch the `.kiro` rule.
    - Run `typecheck`, `lint`, `test` and `build` in the container to confirm the empty scaffold passes.
    - _Requirements: 15.1, 15.2, 15.3_

  - [x] 1.2 Write the `package.json` rules test
    - Create `src/config/packageJson.test.ts`. Assert no dependency or devDependency uses a version range (`^`, `~`, `*`, `x`, `latest`, or a URL with no full `major.minor.patch`). A tarball URL that carries a full version, such as the SheetJS CDN URL of task 4.1, passes. Assert `license` is `GPL-3.0-only`.
    - Include negative cases for the checker itself (a range fails, a versionless URL fails).
    - _Requirements: 15.2, 15.3_

  - [x] 1.3 Wire the app checks into `check_app` in `local-ci/gate.sh`
    - Replace the placeholder body. When `git ls-files` lists `package.json` or `src/`, run inside the `git archive` snapshot: `docker compose -p <unique name> --project-directory "$snap" run --rm dev sh -c 'npm ci && npm run typecheck && npm run lint && npm test'`, then remove the project's containers and volumes with `docker compose ... down -v`. A fresh project name gives a fresh `node_modules` volume, so each run installs from the lockfile.
    - Exit 1 (record the check as failed) when any of the four commands fails, and also when Docker or Compose is unavailable, because a gate must not pass on code it never ran. Print the failing step as evidence. Keep the pass path for a repo with no app code.
    - Update `local-ci/README.md`: check 5 now runs typecheck, lint and tests, needs Docker and `cdn.sheetjs.com` reachable, and still fails when Docker is missing.
    - This lands in the same change as the first app code (task 1.1), as `.kiro/steering/tech.md` requires.
    - _Requirements: 15.4, 15.5, 15.6_

  - [x] 1.4 Write the gate tests
    - Create `local-ci/gate.test.sh` (bash, git and jq only, run on the Mac like the gate itself). It builds throwaway git repositories under `mktemp -d` with a copy of `gate.sh` and `.githooks/commit-msg`, owner-authored commits, `COLDSPOT_GATE_RECORDS` pointing at a temp folder, and a stub `docker` on `PATH` whose exit code the test controls.
    - Cases: no app code passes with the placeholder message; `package.json` committed with a passing stub gives exit 0 and an app check of 0; a failing stub gives exit 1; `docker` missing gives exit 1; `src/` alone triggers the same path.
    - Limit to state in the test header: the stub proves the gate's control flow, not that the container commands work. The real run is `bash local-ci/gate.sh quick` on the committed head.
    - _Requirements: 15.4, 15.5, 15.6_

- [x] 2. Add Playwright and Chromium to the dev image (design Decision 13)
  - [x] 2.1 Extend the `dev` image in `compose.yaml`
    - Keep the single `dev` service, the `node:26.13.1-bookworm-slim` base on arm64, the non-root `node` user, the `node_modules` volume and the 127.0.0.1 port binding.
    - In `dockerfile_inline`, take one `PLAYWRIGHT_VERSION` build argument from `build.args`, switch to root, set `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`, run `npx -y playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium` (try `--only-shell` first and fall back to the full install if a test needs the new headless mode), `chmod -R a+rX /ms-playwright`, then `USER node`. Browsers live in the image, not a volume.
    - Add `init: true` and `ipc: host` to the service. Keep Playwright's default launch flags (which include `--no-sandbox`), no root at run time.
    - Build with `docker compose build dev`. The build needs network. If image size or build time becomes a problem, move the steps to a second `e2e` service (the design's fallback) and record that in `docs/decisions.md` only if the owner agrees.
    - _Requirements: 15.1_

  - [x] 2.2 Add `@playwright/test` and a smoke test
    - Install `@playwright/test` at the same exact version as the image build argument (1.64.1 is the version the design ran, so confirm it still matches). Add the `test:e2e` script and `playwright.config.ts` (Chromium project, `testDir: 'e2e'`, no sandbox flags).
    - Create `e2e/smoke.spec.ts`: launch Chromium as the `node` user, load a trivial page, assert it renders. This is the check that the image works.
    - Do not claim the smoke test passed until `docker compose run --rm dev npm run test:e2e` has run in the rebuilt image.
    - _Requirements: 15.1, 15.2_

  - [x] 2.3 Write the Playwright version match test
    - Create `src/config/playwrightVersion.test.ts`. Read `package.json` and `compose.yaml` (both are mounted at `/app`) and fail when the `@playwright/test` version differs from the `PLAYWRIGHT_VERSION` build argument, or when either is a range.
    - _Requirements: 15.2_

- [x] 3. Checkpoint - Scaffold, gate and dev image
  - Run `typecheck`, `lint`, `test` and `build` in the container (`docker compose run --rm dev npm run <script>`) and `bash local-ci/gate.test.sh` on the Mac. Report the Playwright smoke test as not run if the image has not been rebuilt.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Install SheetJS from the CDN tarball with its integrity hash (design Decision 11)
  - [x] 4.1 Install the tarball in the dev container
    - Run `docker compose run --rm dev npm install --save-exact https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` (exactly 0.20.3; if it cannot be installed, stop and ask the owner before using another build). `package.json` lists the tarball URL, which carries the exact version. Do not vendor the tarball. Commit `package-lock.json` so the pinned hash is the one npm verifies.
    - Read the `xlsx` entry in `package-lock.json` and the installed package's `package.json`. Compare the `integrity` with the design's cross-check value and confirm the license field (Apache-2.0 was seen on 0.20.3). Report both in the task result for the pull request. If the values differ, say so; the repo's own install is the pin.
    - The dependence on `cdn.sheetjs.com` for every install and gate run is an accepted risk (`docs/decisions.md`, 2026-11-21).
    - _Requirements: 15.1, 15.2_

  - [x] 4.2 Write the lockfile test
    - Create `src/config/lockfile.test.ts`. Assert the `xlsx` entry in `package-lock.json` has `version` of at least 0.20.2, a `resolved` URL on `https://cdn.sheetjs.com/`, and an `integrity` value starting with `sha512-`. Assert `package.json` lists `xlsx` by tarball URL.
    - _Requirements: 15.2_

  - [x] 4.3 Write and run the integrity-mismatch check
    - Create `scripts/check-lockfile-integrity.sh`, run as `docker compose run --rm dev sh scripts/check-lockfile-integrity.sh`. Inside the container it copies the project, without `node_modules`, to a throwaway directory under `/tmp` (the repo is not changed). Step 1: `npm ci` with the real lockfile must exit 0. Step 2: change the `integrity` value of the `xlsx` entry in the copy (a small `node -e` edit of the copied lockfile, inside the container) and run `npm ci` again. It must exit non-zero with an integrity error and install nothing. Step 3: restore the copy's lockfile and confirm `npm ci` passes again.
    - Print the three exit codes and the error line. The script is not part of the gate. If step 2 does not refuse, report that the pin gives no protection and that the gate needs another check, as the design says. Do not claim a result until the script has run, and record that it needs `cdn.sheetjs.com` reachable.
    - _Requirements: 15.1, 15.2_

- [x] 5. Pure model, address and rejection helpers (`src/model`)
  - [x] 5.1 Define the workbook model and the plain-data check
    - Create `src/model/workbook.ts` with the types from the design (`WorkbookModel`, `SheetModel`, `CellModel`, `ConstantValue`, `ErrorLiteral`, `DefinedNameModel`, `ExternalLinkModel`) and `src/model/isPlainData.ts` (true only for objects, arrays, strings, finite numbers, booleans, `null`; false for `undefined` keys, classes, `Map`, `Set`, functions, `NaN`, infinities).
    - Create `src/testing/arbWorkbook.ts` with `arbWorkbookModel`: sheet names including integer-like names, spaces, apostrophes and mixed case, visibility, constants of every type including adversarial text, simple formulas, optional defined names, sorted cells, optional fields omitted rather than `undefined`.
    - Unit tests for `isPlainData` (accepts the model shape, rejects each excluded kind).
    - _Requirements: 4.1, 4.3_

  - [x] 5.2 Write property test for the plain-data model
    - **Property 1: Workbook model is plain data and survives transfer**
    - **Validates: Requirements 4.3, 4.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. Use `arbWorkbookModel`; assert `isPlainData(model)` and `structuredClone(model)` deep-equals the model.

  - [x] 5.3 Implement the address parser
    - Create `src/model/address.ts`: `parseCellAddress(text: unknown)` with the grammar of the design ("Address grammar (8.2)"): one cell in A1 form, optional `$` before column and row, ASCII letters in either case, columns `A` to `XFD`, rows 1 to 1 048 576 with no leading zero, exact text with no trimming. Returns `{ ok: true, column, row, canonical }` or `{ ok: false }` and never throws. Also export the limits and a formatter from `(column, row)` to canonical text.
    - Create `src/testing/arbAddress.ts`: valid addresses from the grammar and near misses (any column case, each dollar placement, `A01`, `A001`, `A0`, `A00`, row 1 048 576 and 1 048 577, `XFD` and `XFE`, four-letter columns, `A1:B2`, `R1C1`, `R[1]C[1]`, `1:1`, `A:A`, a sheet prefix, spaces, non-ASCII, empty text, non-string values).
    - Unit tests: accepted `A1`, `a1`, `$a$1`, `$A1`, `A$1`, `XFD1048576`, `RC1` (column RC, row 1); rejected `A01`, `A0`, `A00`, `A1048577`, `XFE1`, `AAAA1`, `A1:B2`, `R1C1`, `R[1]C[1]`, `1:1`, `A:A`, `Sheet1!A1`, an address with a space, empty text and a non-string; canonical form joins `a1`, `$A$1`, `$a1` and `A$1`; round trip from `(column, row, dollar placement, case)` to text and back.
    - _Requirements: 8.2_

  - [x] 5.4 Define the Finding types, ordering and message builders
    - Create `src/model/findings.ts`: `CellRef`, `CannotTestReason` (all thirteen reasons), `CANNOT_TEST_RANK` in the order of 9.2, `compareReasons` (rank, then the named defined name or file A to Z without regard to letter case, by lower-cased code units), `ErrorCode`, `Finding` and pure builders that produce each `message` from the table in Decision 5, the lookup warning wording (11.5), the out-of-scope texts (12.1 to 12.3) and the name-conflict text.
    - Create `src/engine/formula/listNames.ts`: `listNames` ("A", "A and B", "A, B and C") and `volatileMessage` (`gives` for one, `give` for two or more).
    - Unit tests: every message equals its template exactly (9.2, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 9.3, 11.18, 12.4 with a known file and with "another file"); `compareReasons` order and A to Z tie-break ignoring case; the lookup warning names the function, states that the result depends on the order of the data, and names no spreadsheet program; out-of-scope texts.
    - _Requirements: 9.2, 9.3, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 11.5, 11.18, 12.1, 12.2, 12.3, 12.4, 6.3_

  - [x] 5.5 Define scenario, result and rejection types with their text
    - Create `src/model/results.ts` (`ScalarValue`, `InputAssignment`, `OutputCell`, `ScenarioRequest`, `CellResult` as a discriminated union with `cannotTest` distinct from `value` and `error`, `ScenarioOutcome`) and `src/model/rejections.ts` (`ImportRejection` with the codes `bad_extension`, `not_workbook`, `unreadable`, `password_protected`, `too_large`, `empty`, `multiple_files`, `import_timeout`, `read_timeout`, `fetch_timeout`, `fetch_failed`; `ItemReasonCode`, `ITEM_REASON_ORDER`, `RejectedItem`, `ScenarioRejection`; `EngineFailure`).
    - Implement the pure text functions: `describeSheetValue(value, requestPosition)` (`sheet 3 is a number`, `sheet 3 is null` with no article, `sheet 2 is an array`, `sheet 1 is an undefined`, `sheet 4 is an object`), `describeRejection` (one line per entry naming the list, position and every reason), `describeImportRejection` (the `too_large` text with MiB to two decimals and exact bytes and the limit as 10 MiB and 10 485 760 bytes, the `import_timeout`, `read_timeout`, `fetch_timeout` and `fetch_failed` texts of the design, naming the step "reading the file" or "fetching the sample") and `describeEngineFailure` (names the failure, says the engine stopped, asks the user to open the file again, names "Web Workers" for the unsupported-browser case).
    - Unit tests: each text; `sheet N is null` with no article, `an` before a TYPE word that starts with a vowel (`an array`, `an object`, `an undefined`) and `a` before every other TYPE word; the `too_large` text for 12.50 MiB; an `invalid_request` rejection with several entries and an entry with several reasons.
    - _Requirements: 3.5, 3.10, 3.11, 3.12, 3.15, 8.1, 8.10, 9.5, 13.1, 13.5, 13.6_

  - [x] 5.6 Define the summary and partial-load types
    - Create `src/model/summary.ts`: `WorkbookSummary`, `FailedSheet`, `PartialLoadMessage`, `LoadOutcome`, and `summarize(model)` (sheet names in model order, visibility, `formulaCellCount` equal to the number of `kind: 'formula'` cells, so an array formula counts once). Add `describePartialLoad` that names each sheet that did not load.
    - Unit tests: hidden sheets listed, an array formula counted once, the partial-load text names every failed sheet.
    - _Requirements: 1.4, 1.6, 14.6_

- [x] 6. Checkpoint - Model helpers
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Lookup classification and sort order (`src/engine/lookup`)
  - [x] 7.1 Implement the sort order
    - Create `src/engine/lookup/order.ts` with `SortValue`, `compareValues`, `isSortedAscending`, `isSortedDescending` following the design: number before text before boolean, case-folded text (`toLowerCase()` code units), `false` before `true`, empty values skipped, `""` is text and not empty, any error value makes both false, at most one non-empty value is sorted both ways.
    - Create `src/testing/arbRange.ts`: matrices with sorted, unsorted, mixed-type, empty and error cells.
    - Unit tests for each rule, including `""` ranking and an error in the list.
    - _Requirements: 11.14, 11.15, 11.16_

  - [x] 7.2 Write property test for sort checks
    - **Property 21: Sort checks follow the definition**
    - **Validates: Requirements 11.14, 11.15, 11.16**
    - Property-based test: Kiro runs property-based tests only in the IDE. Compare with a separately written reference over adjacent pairs, and check that reversing an ascending list gives a descending one.

  - [x] 7.3 Implement lookup classification
    - Create `src/engine/lookup/classify.ts`: `ArgValue`, `classifyLookup(name, args)` returning `{ approximate, requiredOrder }` by the truth table in the design (omitted versus present-but-empty versus empty cell, `TRUE` counted as 1, `LOOKUP` always approximate and ascending, the XLOOKUP match_mode and search_mode rules, no warning for match_mode -1 or 1 with search_mode 1, -1 or omitted), and `hasEmptyTextMatchType(name, args)` (true only for a `MATCH` third argument that is the text `""`).
    - Unit tests: every row of the truth table, the Decision 3 parity table rows as classification cases, an XLOOKUP empty `search_mode` giving no sort requirement, the empty-text helper for omitted, empty, empty-cell, `0`, `FALSE` and `""`.
    - _Requirements: 11.2, 11.3, 11.4, 11.6, 11.10, 11.11, 11.12, 11.13, 11.18_

  - [x] 7.4 Write property test for lookup classification
    - **Property 20: Lookup classification follows the truth table**
    - **Validates: Requirements 11.2, 11.3, 11.4, 11.6, 11.10, 11.11, 11.12, 11.13**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate every function with any combination of slots (omitted, empty, number, boolean, text, error, reference-to-empty) and compare with a separately written reference table.

  - [x] 7.5 Implement lookup vector selection
    - Create `src/engine/lookup/vector.ts`: `selectLookupVector(name, args, matrix)` per 11.17: first column for `VLOOKUP`, first row for `HLOOKUP`, the lookup vector for the 3-argument `LOOKUP`, the first row of a wide array (otherwise first column) for the 2-argument `LOOKUP`, and the lookup array for `MATCH` and `XLOOKUP` (first column when the array has several rows and columns).
    - Unit tests for each function and for 1 by n, n by 1 and square matrices.
    - _Requirements: 11.17_

  - [x] 7.6 Write property test for the searched vector
    - **Property 22: The searched vector follows the function**
    - **Validates: Requirements 11.17**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate matrices of any shape and every lookup function.

- [x] 8. Formula tokenizer and call extraction (`src/engine/formula`)
  - [x] 8.1 Implement the tokenizer and call extraction
    - Create `src/engine/formula/tokenize.ts` (lossless: concatenating token texts reproduces the input; string literals with `""`, quoted sheet names with `''`, bracketed text, error literals, numbers, names, operators, commas, semicolons, parentheses, braces, whitespace) and `src/engine/formula/calls.ts` (`findFunctionCalls` returning name upper-cased with `_xlfn.` and `_xlws.` removed and argument slots `empty` or `expression`, omitted arguments absent, nested calls included, commas inside nested parentheses, array constants, strings and quoted names not splitting; `hasIndexOrOffsetCall(tokens)` for a call to `INDEX` or `OFFSET` at any depth, ignoring text inside strings, quoted sheet names and brackets and a name `Index` with no opening parenthesis).
    - Create `src/testing/arbFormula.ts`: nested calls, strings, quoted sheet names, array constants, empty and omitted trailing and interior arguments, bare `TRUE` and `FALSE` in any case, supported and unsupported function names.
    - Unit tests: `MATCH(x,r,)` has an `empty` third slot and `MATCH(x,r)` has two slots; `F()` has zero slots; the Decision 3 formulas; `INDEX(` inside a string is not a call.
    - _Requirements: 4.2, 11.11, 9.12_

  - [x] 8.2 Write property test for the tokenizer and argument slots
    - **Property 3: Tokenizer is lossless and argument slots are correct**
    - **Validates: Requirements 4.2, 11.11**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate formulas from the grammar with known calls; assert the token texts reproduce the input and every generated call has the same name and slot list.

  - [x] 8.3 Implement formula normalization and external references
    - Create `src/engine/formula/normalize.ts` (`toEngineFormula` strips `_xlfn.` and `_xlws.` from function names and leaves everything else, including string literals, unchanged; the facade passes `'=' + toEngineFormula(text)`) and `src/engine/formula/externalRefs.ts` (find `[n]Sheet!A1` style references and return the link indexes used, in order, once each).
    - Unit tests: `_xlfn.XLOOKUP(` becomes `XLOOKUP(`, text in strings is untouched, two references to the same link give one index, a reference to link 2 and link 1 gives both.
    - _Requirements: 4.2, 12.4_

- [x] 9. Name walk, table shape, propagation and cannot-test reasons (`src/engine`)
  - [x] 9.1 Implement the name walk
    - Create `src/engine/formula/names.ts` with `NameDefinition`, `NameUse`, `NameExpansion`, `namesUsedBy`, `resolveName` (sheet scope first, then workbook scope for a name written in a cell; a name inside a definition resolves at workbook scope only, through `resolveInDefinition`, as HyperFormula 3.5.0 does; a workbook-scope definition resolves at workbook scope only; names compare by `toLowerCase()`) and `expandNames`. The walk keeps an `onPath` set and a `finished` set. A refused (not `usable`) name ends its branch, is never looked up on the path and is never circular: used directly it sets `ownUnusable`, reached through a definition it goes in `unusable`. A loaded name already on the path sets `circular`. A name reached again by another path is skipped. The walk continues through every definition not yet visited. It collects unsupported functions, `RAND`, `RANDBETWEEN`, `NOW`, `TODAY`, refused names and `indexOrOffset` from each definition visited once.
    - Unit tests (the design's name cases): a name defined as `NOW()`; a name that uses it; two names that use each other; a name that uses itself; a name that only leads into a cycle (`N` uses `A`, `A` and `B` use each other); a diamond ending at `NOW()` (volatile through a name, not circular); a diamond whose shared name is also reached through a cycle; a refused name that is also written in a cycle (direct use gives `ownUnusable` and not `circular`, use through a definition lists it in `unusable` and sets no `circular`); a loaded name on a cycle (circular and not unusable, with every other mark of the walk kept); a name defined as `LOOKUP(...)`, also inside `IFERROR`; a name that uses a refused name; a workbook-scope definition that uses a sheet-scoped name (not seen); a sheet-scoped name used on another sheet (not a use); a name inside a string, a quoted sheet name or brackets (not a use); `OFFSET` not reported as volatile.
    - _Requirements: 9.10, 9.11, 9.13, 9.14, 9.15, 9.16, 9.17_

  - [x] 9.2 Write property test for the name walk
    - **Property 33: Name expansion equals reachability and ends on cycles**
    - **Validates: Requirements 9.11, 9.13, 9.14, 9.15, 9.16, 9.17**
    - Property-based test: Kiro runs property-based tests only in the IDE. Create `src/testing/referenceNameWalk.ts`, a graph search written separately from `expandNames`, and compare every field of every expansion (unsupported, volatile, unusable, `indexOrOffset`, `circular`, `ownUnusable`) on generated name sets (workbook and sheet scope, formula, reference and value definitions, chains, shared names, self reference, names leading into a cycle, refused names, refused names inside cycles). Assert termination, that a diamond is not circular, that a name leading into a cycle is, and that the result does not depend on the order in which a definition lists names.

  - [x] 9.3 Implement the table shape reader
    - Create `src/engine/formula/tableShape.ts`: `tableShape(slotText, formulaSheet, defs)` returning `oneCell`, `containsIndexOrOffset` or `other` by the six steps in the design. Scan the whole token stream for `INDEX` or `OFFSET` calls first (`hasIndexOrOffsetCall`), then names used anywhere in the argument through `expandNames` (ignoring circular chains and not following refused names), then the one-cell reference or range (any sheet qualifier, dollar signs removed, equal corners), then a name or chain of names ending in one cell reference. Add the helper that decides the `oneCellLookup` reason for a `VLOOKUP` or `HLOOKUP` call from its second slot.
    - Unit tests (the design's cases): `A1:A1`, `A1`, `$A$1`, `Sheet2!A1`, `$A$1:a1`, a name for one cell, `ChainA` to `ChainB` to one cell, a circular chain (not marked), `INDEX(A1:C3,1,1)`, `OFFSET(A1,0,0,1,1)`, `OFFSET(A1,0,0,3,1)` (still marked), range expressions `A1:INDEX(A1:A5,3)`, `INDEX(A:A,1):INDEX(A:A,5)`, `OFFSET(A1,0,0,3,1):A5`, `A1:OFFSET(A1,2,0)`, calls nested in `IF`, `N` and `+0`, a name defined as an `INDEX` or `OFFSET` call used as the table, inside it and at the end of a chain, a refused name whose stored text has an `OFFSET` call (not marked), `IF(TRUE,A1,A1)` (not marked), `A1:B1`, `A1:A3`, `A:A`, `Sheet1!$A$1:$B$2`, `7`, `Rate*2` (not marked), `INDEX(` only inside a string (not marked), and `MATCH` or `XLOOKUP` over one cell (never marked).
    - _Requirements: 9.12, 9.15, 9.10_

  - [x] 9.4 Write property test for the table shape
    - **Property 34: A VLOOKUP or HLOOKUP table is marked exactly for the forms of 9.12**
    - **Validates: Requirements 9.12**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate tables in each form (one cell written four ways, `A1:A1`, names and chains, `INDEX` and `OFFSET` at any depth in any case, names whose definitions hold such calls, circular chains, refused names, strings that merely contain the call text) with any other arguments, and compare with a separately written reference. Assert `LOOKUP`, `MATCH` and `XLOOKUP` never get the reason and that an `INDEX` or `OFFSET` call outside a lookup table never gives it.

  - [x] 9.5 Implement cycle groups and mark propagation
    - Create `src/engine/graph/cycles.ts` (`findCycles(nodes, edges)` returning strongly connected groups of more than one node and single nodes with a self edge, Tarjan) and `src/engine/graph/propagate.ts` (`propagateMarks(roots, dependentsOf)` breadth first from every marked cell in sheet then row-major order, attributing each dependent to the nearest marked cell, including dependents that already have their own reason).
    - Unit tests: a two-cell cycle, a self reference, two separate cycles, a cell that only depends on a cycle (not in a group), a chain of dependents, a range or name in the middle of a path, and a marked cell that depends on another marked cell.
    - _Requirements: 9.3, 10.3_

  - [x] 9.6 Write property test for propagation
    - **Property 17: Propagation equals reachability**
    - **Validates: Requirements 9.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate dependency structures with cells, ranges and names and any set of root cells; assert the cells with an `upstream` reason equal the cells reachable through at least one edge from a root, and each named upstream is a marked cell the dependent depends on, directly or through a range or name.

  - [x] 9.7 Implement own cannot-test reasons
    - Create `src/engine/formula/ownReasons.ts`: a pure `collectOwnReasons(formula, context)` that returns the reasons for a formula cell, sorted with `compareReasons`, using injected `isSupported`, name definitions, link names and an `evaluateArg` callback for lookup arguments. It produces `unparsable`, `arrayFormula`, `unsupportedFunction` (every unsupported name once, A to Z, `LOOKUP` always unsupported through `ALWAYS_UNSUPPORTED`, `INDIRECT` unsupported and never volatile), `unsupportedViaName`, `externalFile` (one per distinct file, "another file" when unknown), `unusableName`, `circularName`, `unusableViaName`, `volatile` (direct, any case, any depth, including inside `IFERROR`; `OFFSET` never), `volatileViaName`, `matchEmptyText`, `oneCellLookup`. The `upstream` reason is added later by propagation. Strip `_xlfn.` and `_xlws.` and ignore function names inside strings and quoted sheet names.
    - Unit tests (the design's example list): `NOW()` and `RAND()` together in one mark, an array formula and its range cells, an unparsable formula such as a structured table reference, an unusable name, `MATCH(x,r,"")`, a `MATCH` with an omitted, empty, empty-cell, `0`, `FALSE` and `""` third argument, `IFERROR(LOOKUP(...),0)`, a cell with several reasons listed in the order of 9.2, names sorted A to Z ignoring case, `VLOOKUP` over `A1:INDEX(A1:A5,3)` carrying both the `unparsable` and `oneCellLookup` reasons with `unparsable` first.
    - _Requirements: 9.1, 9.2, 9.6, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 11.18, 12.4_

  - [x] 9.8 Write property test for message text
    - **Property 16: Cannot-test messages are exactly the required text**
    - **Validates: Requirements 9.2, 9.6, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 11.18, 12.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate formulas with one to four distinct unsupported or volatile functions in any case, defined names, and linked files; assert each message starts and ends as the template says, lists each name once A to Z with the `A`, `A and B`, `A, B and C` form, uses `gives` for one volatile function and `give` for two or more, and that the fixed-text messages equal their templates.

- [x] 10. Checkpoint - Formula analysis building blocks
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Worker protocol, safe logging and network lockdown
  - [x] 11.1 Define the protocol and the safe logger
    - Create `src/worker/protocol.ts` (`EngineRequest`, `EngineResponse`, `Fault`, `FaultCode` with every code of the design (`load_exception`, `run_exception`, `restore_exception`, `out_of_memory`, `license`, `unexpected_message`, `network_disabled`), `ImportRequest`, `ImportResponse` with no timeout variant; all members structured-clone safe) and `src/log/safeLog.ts` (`logFault({ category, code })`, the only console writer; it writes one record made only of the category and code). `restore_exception` is the code of a failed restore after a Scenario_Run (7.9); a `fault` response carries no Cell_Results and no Run_Duration.
    - Unit tests: `safeLog` writes exactly one object with only `category` and `code` and never any message text, even when handed an object with extra fields, including for `{ category: 'engine', code: 'restore_exception' }`; every valid protocol message passes `isPlainData` (a `run` request carrying an invalid input such as `NaN`, `Infinity` or an explicit `undefined` sheet value is still structured-clone safe and is tested through the rejection path of task 17.1, not through `isPlainData`), except that `ImportRequest.bytes` (the import request's file buffer, an `ArrayBuffer` posted as a transfer) is the one named exception: for an `ImportRequest`, the message with its `bytes` field left out passes `isPlainData` and `bytes` is an `ArrayBuffer`, and a message holding any other `ArrayBuffer` or typed array still fails `isPlainData` (`isPlainData` itself is not widened); a `fault` response to a `run` request has no `outcome` field.
    - _Requirements: 7.9, 16.4, 16.5_

  - [x] 11.2 Implement the worker lockdown
    - Create `src/worker/lockdown.ts`: at import time, in the global scope of the worker that imports it, replace `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource` and `importScripts` with a function or constructor that throws a `NetworkDisabledError` whose message is a fixed text naming only the disabled API. No handler, logger, alert or block of its own. Export `isNetworkDisabledError` so a worker host can map it to the fault code `network_disabled` without reading the message.
    - Unit tests with a fake worker global scope that carries the five names: each throws when called (with `new` for the constructors), the message holds no marker string even when marker text is passed as the arguments, nothing is written to the console, and the list is exactly the five names (`sendBeacon` is not in it).
    - The per-worker entry tests (uncaught errors mapped to a fault, one console record) are in tasks 13.11, 18.2 and 20.12.
    - _Requirements: 5.6, 16.5, 16.8_

- [x] 12. Invented sample workbooks
  - [x] 12.1 Write the sample generator and generate the workbooks
    - Create `scripts/make-samples.ts` (run in the container: `docker compose run --rm dev node scripts/make-samples.ts`, using Node's built-in type stripping; if that does not work in the pinned Node, use a pinned `tsx` and keep a one line reason for it), typed fixtures in `scripts/samples/fixtures.ts`, and the manifest `src/samples/manifest.ts` with `commission-basic` ("Commission plan") and `findings-tour` ("Findings tour").
    - Write `public/samples/commission-basic.xlsx` (a small invented commission sheet) and `public/samples/findings-tour.xlsx`. The tour exercises: an unsorted approximate `VLOOKUP`, `RANK` (unsupported), a `LOOKUP` over an unsorted range (mark and warning on one cell), a reference to another file, a circular pair, a division by zero, a workbook-defined name `TRUE`, `NOW()`, an array formula with its range cells, a `MATCH` with an empty-text third argument, a defined name whose definition uses `LOOKUP`, two defined names that use each other, and a `VLOOKUP` over a one-cell table. Write array formulas, external links, a macro part (`xl/vbaProject.bin`) and a pivot table part as raw package XML, because the SheetJS write API does not produce them reliably (that is not checked yet, so report what the generator actually produced).
    - Every workbook is invented test material. Set the file title property to "Invented test material". No real user's sheet and no data from the SEC filing case. The generator is not shipped and is not imported from `src/`.
    - _Requirements: 2.1, 2.2_

  - [x] 12.2 Write the manifest tests
    - Create `src/samples/manifest.test.ts`: at least one sample is listed (2.1), every entry has an id, label, description and file name, every file exists under `public/samples/`, every entry is labelled as invented test material in its description or label text used by the UI (2.2), and ids are unique.
    - _Requirements: 2.1, 2.2_

- [x] 13. Importer and Import_Worker (`src/import`)
  - [x] 13.1 Implement import constraints and pre-checks
    - Create `src/import/constraints.ts` (`MAX_FILE_BYTES` 10 485 760, `IMPORT_TIMEOUT_MS` 30 000, `BYTES_TIMEOUT_MS` 15 000, `MAX_UNCOMPRESSED_BYTES` 200 MiB, accepted extensions) and `src/import/precheck.ts` (`checkDrop(files)` giving `multiple_files`, `checkExtension(name)` giving `bad_extension` with the received type or "no extension", `checkSize(bytes)` giving `too_large` with the actual size). These run on the `File` object before any bytes are read, and `importWorkbook` repeats extension and size on the bytes it receives.
    - Unit tests: names in any case, 10 485 760 bytes accepted and 10 485 761 rejected with the exact message text, a drop of two files, a drop of one.
    - _Requirements: 3.1, 3.5, 3.7_

  - [x] 13.2 Implement the zip directory reader and the test package builder
    - Create `src/import/zipDirectory.ts`: `readZipDirectory(bytes)` reads the end-of-central-directory record and central directory and returns entry names and uncompressed sizes. A missing or inconsistent directory, a zip64 marker, or a total uncompressed size above `MAX_UNCOMPRESSED_BYTES` gives `unreadable` before anything is inflated. A zip without `[Content_Types].xml` and `xl/workbook.xml` gives `not_workbook`.
    - Create `src/testing/packageBuilder.ts`, a test helper that builds handcrafted zips and OLE containers with SheetJS `CFB.write`. It is a test helper, so the import graph test of task 22.4 excludes `src/testing/` and test files.
    - Unit tests: truncated directory, damaged central directory, a declared total above the limit, a Word-like zip, a valid package.
    - _Requirements: 3.2, 3.3_

  - [x] 13.3 Implement package inspection for out-of-scope features
    - Create `src/import/inspectPackage.ts`: pure `inspectPackage(entryNames, readText)` returning a macros notice for `xl/vbaProject.bin` or any `xl/macrosheets/` entry, one pivot notice per `xl/pivotTables/pivotTable*.xml` naming its sheet (from the sheet rels and workbook rels, "a sheet" when it cannot be resolved), one link notice when `xl/externalLinks/externalLink*.xml` exists, and no notice otherwise. Also return the `ExternalLinkModel` list (file base name from the link rels, in the order of `<externalReference>` elements). The adapter strips the `Root Entry/` prefix and the `\u0001Sh33tJ5` pseudo entry before this function sees names.
    - Unit tests: each feature alone and together, a pivot table whose sheet cannot be mapped, no features gives no notice, a link target `Budget.xlsx` gives the file name.
    - _Requirements: 12.1, 12.2, 12.3, 12.5, 12.6_

  - [x] 13.4 Write property test for out-of-scope notices
    - **Property 24: Out-of-scope notices match the package contents**
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.5, 12.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Create `src/testing/arbPackage.ts` with entry names and rels text with and without macros, pivot tables and external links; assert notices match the contents and a model is still produced when notices exist.

  - [x] 13.5 Implement the SheetJS adapter and `toModel`
    - Create `src/import/sheetjsAdapter.ts` (the only `src/` file that imports `xlsx`; `read(bytes)` with the options `type: 'array'`, `cellFormula: true`, `xlfn: true`, `sheetStubs: true`, `cellDates: false`, `cellNF: false`, `cellStyles: false`, `cellHTML: false`, `bookVBA: false`; a `CFB.read` helper for entry names and small XML parts; a message containing "password-protected" maps to `password_protected`) and `src/import/toModel.ts` (pure SheetJS-shaped object to `WorkbookModel`).
    - `toModel` reads sheet order and hidden state, `date1904`, defined names (skipping `_xlnm.` and `_xlfn.` names, keeping local scope from the `Sheet` index), constants (type `e` becomes an error constant from the display text), formulas with the text unchanged (line breaks already one `\n`), array formula anchors with `arrayRange`, and never loads a cell inside an anchor range as a constant. Cached values of formula cells are ignored, empty styled cells are skipped, cells are sorted row then column.
    - Create a SheetJS-shaped object builder in `src/testing/` so `toModel` is tested without zip bytes.
    - Unit tests: shared formula expansion, `_xlfn.` kept, a value-less formula cell kept, trailing commas kept, a hidden and a very hidden sheet, `date1904`, a sheet-local defined name, an array anchor whose range cell carries the same `F` and a cached value, a formula holding a line break, an Excel data table (every cell of the range a `TABLE(...)` formula cell, from the worksheet XML; design, "What `toModel` reads").
    - _Requirements: 4.1, 4.2, 1.3_

  - [x] 13.6 Write property test for import fidelity
    - **Property 2: Import preserves cells and formula text**
    - **Validates: Requirements 4.1, 4.2, 1.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate SheetJS-shaped workbooks (constants of every type, formulas with quotes, strings, sheet names, `_xlfn.` prefixes, trailing commas, spaces and line breaks, array anchors with range cells carrying only a cached value, hidden sheets). Assert the cell set equals the non-empty cells outside array ranges, constants keep type and value, formula text is unchanged, and no array range cell appears as a constant.

  - [x] 13.7 Write property test for the summary count
    - **Property 6: Summary matches the model**
    - **Validates: Requirements 1.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. Assert `summarize(model)` lists sheet names in model order with `formulaCellCount` equal to the formula cells of the sheet, and that for SheetJS-shaped input with array formulas of any range size the count after `toModel` equals the formula cells outside array ranges plus the anchors.

  - [x] 13.8 Implement `importWorkbook`
    - Create `src/import/importWorkbook.ts` with the design's steps 2 to 9: extension, size, signature (`50 4B 03 04` zip, the OLE signature with `EncryptedPackage` or `EncryptionInfo` giving `password_protected`, other OLE with a readable directory and anything else `not_workbook`, and an OLE directory that cannot be read `unreadable`), zip directory, the zip entries (always read through `CFB.read`, for the per-entry CRC check, the shared formula and data table repairs, the formula text decoding, the local-size copy of stored descriptor entries and the package features; SheetJS then inflates the archive a second time, a cost that task 25.6 measures), parse in a `try` (a SheetJS error that reports a password-protected file gives `password_protected`; every other parse exception is `unreadable`, except a `NetworkDisabledError`, which is rethrown), `toModel`, and an `empty` rejection for no sheets or no non-empty cell. Return the model with the out-of-scope notices even when notices exist. It has no timer. It never throws, with one exception: a `NetworkDisabledError`, wherever in the import it is raised, is rethrown, so the worker host (task 13.11) can answer with the fault code `network_disabled`. Every other exception is `unreadable`, and the `password_protected` result above is returned as it is.
    - Unit tests: a valid workbook; a handcrafted OLE with `EncryptedPackage` and `EncryptionInfo` gives `password_protected`; a legacy OLE file gives `not_workbook`; plain text, CSV and an empty buffer give `not_workbook`; a truncated zip gives `unreadable`; a Word-like zip gives `not_workbook`; a workbook with no cells gives `empty`; macros, a pivot table and an external link each produce their notice and a model; a workbook with no features produces no notice.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 12.1, 12.2, 12.3, 12.5, 12.6_

  - [x] 13.9 Write property test for unreadable input
    - **Property 25: Unreadable input is rejected, never thrown or half-read**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.5, 3.6, 3.7**
    - Property-based test: Kiro runs property-based tests only in the IDE. Create `src/testing/arbBytes.ts` (valid generated workbook bytes plus truncation and byte-damage mutations, random bytes, text, zips without workbook parts, byte counts around 10 485 760 passed to the pure size check so no 10 MiB file is stored). Assert `importWorkbook` returns `imported` or a rejection with code `unreadable` or `not_workbook` and never throws, that a bad extension gives `bad_extension` naming the accepted types and received type, that the size rule and message are exact at and around the limit, that two or more files give `multiple_files`, and that a model with no non-empty cell gives `empty`.

  - [x] 13.10 Test the SheetJS 0.20.3 build against the sample workbooks
    - Create `src/import/sheetjsBuild.test.ts`, which goes through `sheetjsAdapter.ts` and the sample workbooks of task 12.1. Repeat the behaviors that the design only observed on one handcrafted workbook: `sheetStubs` keeps formula cells with no cached value, `xlfn` keeps `_xlfn.`, a trailing comma survives, shared formulas expand, hidden and very hidden sheets and sheet-local names are read, array anchor ranges are not loaded as constants, macro, pivot table and external link parts are found through `CFB.read` entry names, a password-protected container is reported, truncated, text and empty input are rejected, and the file title is "Invented test material".
    - A failing observation changes the importer or the design, not the test. Report exactly what was run and what was not (the Vite worker bundle and a 10 MiB file are covered by task 25.6).
    - _Requirements: 4.1, 4.2, 3.2, 3.3, 3.4, 12.1, 12.2, 12.3_

  - [x] 13.11 Implement the Import_Worker entry
    - Create `src/worker/importHost.ts` (a small handler, mirroring the design's `host.ts` for the engine, that takes an `ImportRequest` and answers `imported`, `import_rejected` or `fault`, mapping any exception, including a `NetworkDisabledError`, to a `Fault` of category `import`, where a `NetworkDisabledError` gets the code `network_disabled` and any other exception gets the code `load_exception` (the Engine_Worker host of task 18.1 uses the design's other existing `FaultCode` values for its own cases, with category `engine`: `load_exception` for an exception while loading, `run_exception` for an exception while running a scenario, `restore_exception` for an exception while restoring, `out_of_memory` for an allocation failure, `license` for a `#LIC!` value, `unexpected_message` for an unknown message, and `network_disabled` for a `NetworkDisabledError`), and never copying library message text) and `src/worker/import.worker.ts` (imports `lockdown` first, then the handler). Bytes arrive as a transferable. There is no timer in the worker.
    - Unit tests with a fake port: a valid file answers `imported`, a bad file answers `import_rejected`, a thrown library error with marker text in its message answers a fault with no marker text, and a call to each Disabled_Network_API at startup scope throws and maps to `{ category: 'import', code: 'network_disabled' }`.
    - Per-worker lockdown tests for the Import_Worker (Node set): load the entry with a fake scope carrying the five names and check that each throws, the messages hold no marker string, and no request is recorded.
    - _Requirements: 5.6, 16.5, 16.8, 3.3_

- [x] 14. Checkpoint - Importer
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE. State which SheetJS behaviors were actually observed in task 13.10.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 15. Engine foundation: HyperFormula wrapper, load plan and load (`src/engine`)
  - [x] 15.1 Implement the HyperFormula adapter, config and result mapping
    - Create `src/engine/hyperformulaAdapter.ts` (the only `src/` file that imports `hyperformula`; build, add and read named expressions, `calculateFormula`, dependents and precedents, registered function names for `enGB`), `src/engine/config.ts` (`buildEngineConfig`: `licenseKey: 'gpl-v3'`, `maxRows` 1 048 576, `maxColumns` 16 384, `chooseAddressMappingPolicy` `DenseSparseChooseBasedOnThreshold(0.8)` held in `config.ts` as plain data `addressMapping: { policy: 'threshold', threshold: 0.8 }` that the adapter turns into the policy object, `nullDate` 1904-01-01 when `date1904`) and `src/engine/cellResult.ts` (`ERROR_TYPE_TO_CODE` for `DIV_BY_ZERO`, `NAME`, `VALUE`, `NUM`, `NA`, `REF`, `CYCLE`, `SPILL`, `ERROR`; engine value to `CellResult`; a `#LIC!` value is an engine fault; a number that is not finite, `NaN` or `Infinity` or `-Infinity`, becomes the error result `#NUM!`, in `toCellResult` and in the adapter for every value it reads, each element of a `calculateFormula` matrix included, because HyperFormula 3.5.0 reads some finite stored numbers back that way). The supported function set is the registered names minus `ALWAYS_UNSUPPORTED = ['LOOKUP']`.
    - Unit tests: `buildEngineConfig` has `licenseKey: 'gpl-v3'`, the threshold address mapping value and the 1904 date system when set (`DATE(2020,1,1)` gives 42369 in 1904 and 43831 in 1900); the adapter builds a `DenseSparseChooseBasedOnThreshold` of 0.8 (read through the adapter); a sheet holding only a number at `XFD1048576` builds through the adapter, reads the number back and takes under 30 000 ms (the default policy ran out of memory); the error code table; a constant `1e-300` and a constant `Number.MAX_VALUE`, and a formula over each, read back as the `#NUM!` error result, `toCellResult` maps `NaN`, `Infinity` and `-Infinity` to `#NUM!`, each element of a `calculateFormula` matrix is converted, an ordinary number is unchanged and the converted result passes `isPlainData`; `LOOKUP` is not supported even if a fake registry lists it, `INDIRECT` is not supported.
    - _Requirements: 5.1, 5.4, 9.1, 10.1_

  - [x] 15.2 Implement `planLoad`
    - Create `src/engine/planLoad.ts`: pure `planLoad(model)` returning loadable sheets and failed sheets with reason `too_large` (array allocation above 2 000 000 slots), `duplicate_name` (two sheets with the same `toLowerCase()` key) or `out_of_range` (an address outside the limits of 8.2).
    - Unit tests: a lone cell at `XFD1048576` loads (1 064 960 slots), a sheet of 123 rows that each reach `XFD` (2 015 355 slots) fails `too_large`, a sheet at exactly 2 000 000 slots loads and one slot more fails, `S` and `s` and `É` and `é` fail `duplicate_name`, a normal workbook loads, a mixed workbook lists only the failing sheets.
    - _Requirements: 1.6, 8.2_

  - [x] 15.3 Implement `loadWorkbook`
    - Create `src/engine/loadWorkbook.ts`: build a candidate engine from a `WorkbookModel` with `buildFromSheets`, passing only the global `TRUE` and `FALSE` named expressions at build time, then adding workbook names one at a time after the build inside a `try`, reading the stored definition back to decide `usable` (a definition whose text reads back as an error, or that the engine refuses, is not loaded; a definition that refers to a missing sheet is loaded). Skip workbook names equal to `TRUE` or `FALSE` in any case and scope and record a `nameConflict` Finding for each. The built-in meaning applies by construction (design Decision 6, 6.3): the workbook's definition never enters the engine, so every cell that depends on `TRUE` or `FALSE`, directly or through other cells, is computed from the built-in definition when the candidate is built and no value computed from the workbook's definition remains. Do not use `changeNamedExpression` or any other replace route; if one is ever needed, it must recalculate the dependents before load reports success. Compute sheet ids from `Object.keys` of the actual sheets object. Load text constants as `"'" + text` and error constants as their code. After every name is added, write each array (spill) formula back into its anchor cell with the content it was loaded with, in one `batch`: every formula cell that the engine reports as part of an array, whether or not the model carries an `arrayRange` for it (a generated workbook can store a spilling `FILTER` as an ordinary formula), found through an adapter method over HyperFormula's `isCellPartOfArray`; a scalar formula is not written, so the re-set stays bounded to array formulas. HyperFormula rebuilds the dependencies (it builds the formula before the names exist, so a multi-row result such as `=FILTER(A2:A4,A2:A4>Cutoff)` over a sheet-local `Cutoff` otherwise keeps the workbook name, and does not follow the cell the local name points at; owner decision 2026-11-24, "Re-set spill formulas after names load"). The re-set changes neither `loadContent` nor `cellKinds`, and load adds no box for a spill. `LoadedWorkbook` also exposes two queries over the live engine: `cellKind(sheet, address)` (the model's kind first, annotated array boxes included; a cell the model does not list is a formula only if the engine reports it as part of an array through `isCellPartOfArray`) and `holdsArrayFormula(sheet, address)` (a formula cell in an annotated array range, or that the engine reports as part of an array; 9.8). `cellKindAt` keeps the model part only. Owner decision 2026-11-24, "Spill cells come from the engine". Define the `LoadedWorkbook` metadata types (`cellKinds`, `sheetKeys`, name definitions) that `validateRequest` uses. No analysis here; `FormulaEngine.load` calls `analyze` (task 16.4) and swaps the candidate in.
    - Unit tests: bare `TRUE` and `FALSE` evaluate as booleans in `=TRUE`, `=false`, `IF`, `AND`, `MATCH(...,FALSE)`, `VLOOKUP(...,false)`; a workbook name `TRUE` (workbook and sheet scope) is skipped and reported, and cells that depend on the name directly and through other cells hold the built-in values right after load (6.3; the dependents are deterministic, with no `RAND` or other volatile function; the property is task 15.6); text such as `"123"`, `"007"`, `"TRUE"`, `"=1+1"`, `"1/2/2020"`, `"#N/A"`, `""` and a leading apostrophe reads back unchanged; a typed `#NULL!` or `#GETTING_DATA` constant loads as its own text, "#NULL!" or "#GETTING_DATA" (HyperFormula 3.5.0 has neither error); integer-like sheet names (`b`, `2020`, `a`, `1`) keep the right ids for local names; `=1+` is not loaded, `1abc` is refused, `=Nope!$A$1` is loaded with value `#REF!`, a name differing only in case from another is refused; adding workbook names after the build re-evaluates the cells that use them; sheet lookup by `toLowerCase()` (`sheet1` found, `ÉA` found, `STRASSE` not found for `straße`); with workbook `Cutoff` = 100 and sheet-local `Cutoff` = `S!$C$1` (C1 = 2), an array `=FILTER(A2:A4,A2:A4>Cutoff)` over A2:A4 = 1, 3, 5 gives 3 and 5 on load and 5 alone after C1 becomes 4, a scalar `=SUM(FILTER(...))` gives 8 then 5, an array formula that uses no name is re-set when the workbook has an unrelated ordinary name (the anchor is in the batch, its value is unchanged, and it still follows its inputs), the same `FILTER` stored with no `arrayRange` gives 3 and 5 on load and 5 alone after C1 becomes 4 and is in the batch, a scalar formula is not in the batch, `loadContent` and `cellKinds` are unchanged by the re-set, and the two queries answer from the engine (a blocked spill keeps an explicit constant in B3 a constant, a `ROW()`-dependent spill covers D4 and D5, a one-cell annotation still covers B3, a spill with one match or no match keeps its array status, and the queries follow a `setCells` that grows, shrinks and empties a result; `loadWorkbook.test.ts`, "PR #28 review round 2, blocking 2", "PR #28 review round 3, blocking 1" and "PR #28 review round 5"; the engine facts are in `hyperformulaFacts.test.ts`, "PR #28 review round 6 (characterization)"). `planLoad` reads an array range as one cell or two corners only, so `A1:B2:C3` gives `out_of_range`. If the re-set does not give these values, stop and report; no other approach is tried without the owner.
    - _Requirements: 6.1, 6.2, 6.3, 1.3, 5.5, 9.10_

  - [x] 15.4 Write property test for load fidelity
    - **Property 5: Load preserves constants and defines every sheet**
    - **Validates: Requirements 1.3, 5.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Create `src/testing/referenceEvaluator.ts`, an independent evaluator for a small arithmetic grammar, and use it with `arbWorkbookModel`: every sheet name present (hidden sheets and integer-like names included), every constant reads back with the same type and value (adversarial text included; for a number the value rule is exact: for every generated finite number the read value is either the number within a relative tolerance of 1e-9, with exact equality for 0 and no absolute tolerance, or, where the engine reads it as `NaN` or infinity, the error `#NUM!`; the generator reaches both outcomes and the test counts each; `loadObservations.test.ts` pins what the engine reads for 1e-200, 1e-290, 1e-300, 5e-324, 1e300 and 1.7976931348623157e308), every supported formula cell has the reference value.
    - Exception: a typed `#NULL!` or `#GETTING_DATA` error constant loads into the engine as the text "#NULL!" or "#GETTING_DATA" (HyperFormula 3.5.0 has neither error; see `src/engine/hyperformulaFacts.test.ts` for `#NULL!`), so the read-back assertion expects text for those two codes.

  - [x] 15.5 Write property test for bare TRUE and FALSE
    - **Property 7: Bare TRUE and FALSE evaluate as booleans**
    - **Validates: Requirements 6.1, 6.2**
    - Property-based test: Kiro runs property-based tests only in the IDE. Place bare `TRUE` or `FALSE` in any case as an operand and as a function argument, including the fourth argument of `VLOOKUP` and the third of `MATCH`; assert the value is not `#NAME?` and equals the same formula written with `TRUE()` or `FALSE()`.

  - [x] 15.6 Write property test for workbook-defined TRUE and FALSE
    - **Property 8: Workbook names TRUE and FALSE do not change results**
    - **Validates: Requirements 6.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate workbooks that define `TRUE` or `FALSE` in any letter case, scope and value, with cells that depend on the name directly and through other cells (deterministic formulas only: no `RAND` or other volatile function, because a volatile dependent can differ between two loads with the override working correctly); assert loading completes, the value of every dependent cell equals the value in the same workbook without those definitions (so no value computed from the workbook's definition remains once loading completes), and exactly one `nameConflict` Finding exists per definition.
    - Also write the example test "TRUE or FALSE override (6.3)": a workbook that defines `TRUE` as `0` (workbook scope) and `FALSE` as `1` (sheet scope), with cells `=TRUE`, `=IF(TRUE,1,2)` and a cell that reads another cell that depends on the name. After load, each of those values equals the value in the same workbook without the definitions, and one `nameConflict` Finding exists per definition.

- [x] 16. Analysis: marks, error values, cycles and lookup warnings (`src/engine/analyze`)
  - [x] 16.1 Implement mark analysis
    - Create `src/engine/analyze/marks.ts`: for each formula cell call `collectOwnReasons` with the engine's supported set, the loaded name definitions (with `usable`), link file names from `model.externalLinks`, the array ranges from the model (so every cell in an annotated array range gets the `arrayFormula` reason even though it has no formula text), read together with the `holdsArrayFormula(sheet, address)` query on the `LoadedWorkbook` that `loadWorkbook` returns (so a formula cell that the live engine reports as part of an unannotated spill also gets the reason, for the anchor and every other cell it covers, whatever number of rows the result has; the model ranges alone would miss it; owner decision 2026-11-24, "Spill cells come from the engine"), and an `evaluateArg` that is the same origin-aware argument evaluation as task 16.3 (it uses `calculateFormula`, which evaluates at A1, so each argument-less `ROW()` and `COLUMN()` in the argument is first replaced by the row and column number of the formula cell the call is in, as plain numbers; `ROW(A5)` with an argument is unchanged; a reference to an empty cell gives `null`, counted as 0), shared by both analyses so the mark and the warning read the same value. The analysis visits a live spill as follows, so it does not depend on the model's cells and annotated ranges alone: for each formula cell, it asks the adapter's `arrayExtent` for the array that holds the cell and takes the cell as the anchor when the extent names it. The members are then read from the public `isArrayCell` (`holdsArrayFormula` on the `LoadedWorkbook` reads the same call): the run of members below the anchor and the run to its right, each member belonging to that anchor by its extent, clipped to the sheet limits, give one box. The extent's own rectangle is not the box, because HyperFormula 3.5.0 reports a shrunken height after a successful result with fewer rows (one match gives one row) and an infinite end row for a whole column with no match, while `isArrayCell` still holds for every mapped cell (observed through the adapter, `marks.round3.test.ts`; PR #29 review round 3, blocking 1 and 2). Each cell of a box gets the `arrayFormula` reason, whether or not the model lists it. The cost is a few adapter reads for each listed cell plus one for each member found, so it follows the cells that the Findings cover and not the sheet. The adapter's `arrayExtent` is built (`EngineInstance.arrayExtent`); no per-address probe through `cellKind` remains. Then propagate marks with `propagateMarks` through `getCellDependents` and add `upstream` reasons, also to cells that already have their own reasons. Produce one `cannotTest` Finding per (cell, reason) in the order of 9.2. The name walk resolves a name inside a name's definition at workbook scope, as HyperFormula 3.5.0 does (observed: with a workbook `BaseRate` of 10, a sheet-local `BaseRate` of 1 and a sheet-local `PayRate` of `BaseRate*2`, `=PayRate` is 20 in every load order, `hyperformulaFacts.test.ts`); a name written directly in a cell stays local first (owner decision 2026-11-24, "Name bodies resolve at workbook scope"). On such a workbook the value differs from Excel, which would use the local name, and Coldspot says nothing about that.
    - Unit tests on real HyperFormula instances: a formula with an unsupported function wrapped in `IFERROR` is marked (the engine returns a number), a dependent of a marked cell gets an `upstream` mark naming a real cell, a dependent reached through a range or a name is attributed to the nearest marked cell, a cell in an array range is marked, an array range cell has dependents that get `upstream` marks, a `MATCH` in `D2` with third argument `INDEX($H$1:$H$20,ROW(),1)` where `H1` holds `0` and `H2` holds `=""` gets the empty-text `MATCH` mark of 11.18 (the argument is read at row 2, as `""`, and not at `H1`, which holds `0` and would give no mark), and with a workbook `BaseRate` of `RAND()`, a sheet-local `BaseRate` of 1 and a sheet-local `PayRate` of `BaseRate*2`, `=PayRate` carries the volatile reason (the walk follows the engine; the unit tests of the walk are in `names.test.ts`, "PR #28 review round 2, blocking 1"). A spill discovery test with the `ROW()`-dependent fixture of `loadWorkbook.test.ts` ("PR #28 review round 5, blocking 2": `A1:A3` hold 1, 2, 3 and `D3` holds `FILTER($A$1:$A$3,$A$1:$A$3<=ROW())`, no `arrayRange`, so the imported rows end at row 3): analysis of the loaded workbook, with no address supplied to it, produces a 9.8 `arrayFormula` `cannotTest` Finding at each of `D3`, `D4` and `D5`, and none at `D2` or `D6`. The test must not pass `D4` or `D5` to any query itself; an analyzer that walked only model cells and annotated ranges would miss both.
    - _Requirements: 9.1, 9.2, 9.3, 9.8, 9.13_

  - [x] 16.2 Implement error-value and cycle Findings
    - Create `src/engine/analyze/errors.ts`: for each formula cell with no mark at all (own or upstream) report an `errorValue` Finding with its code when the value is an error and not part of a cycle; a marked cell gets no `errorValue` Finding whatever the engine value is, including the `#VALUE!` for a lookup over a table that 9.12 marks. Build cycle edges from `getCellPrecedents` restricted to cells with a cycle value, following a named-expression node through to the workbook cells it refers to so that every node is a workbook cell, call `findCycles`, sort the cells of each group in tab order of the sheets (the index in `model.sheets`, not the engine's sheet id) and then by row number and column number, and produce one `circularReference` Finding per group naming every cell in it, including marked cells. A cell in a group gets no `errorValue` Finding, whether or not it is marked (10.3). An unmarked cell that only depends on a cycle gets an `errorValue` Finding with the code it shows (`#CYCLE!`, or another code such as `#N/A`) when its value is an error, and none when its value is not an error. A cell that holds an error as a constant gets none (10.1), and a formula that reads it gets one only when its own value is an error.
    - In `src/model/findings.ts`, next to the existing builders, add `errorValueMessage(code)` and `errorValueFinding(cell, formula, code)` (10.7), and `circularReferenceMessage(cells)` and `circularReferenceFinding(cells)` (10.8). The explanations are a `Record<ErrorCode, string>` so a new code without text fails the typecheck. The cell list uses `listNames` and writes each cell as `Sheet!Address`. The texts are in design Decision 5, "Messages of the `errorValue` and `circularReference` Findings".
    - Unit tests on the builders (`src/model/findings.test.ts`) assert each exact text. The design Planned tasks bullet "Error-value and circular-reference messages (10.7, 10.8)" is the authoritative list of these tests and their fixtures, and this task repeats them in short: the message of every code in `ErrorCode` (ten strings, compared with `toBe`), the circular-reference message for one cell, two cells, three cells and a sheet name with a space, and, for the fixed words only (the error-value message as a whole, and the circular-reference message with its cell names removed), that no message names a spreadsheet program or holds a dash. A separate test asserts that workbook-supplied names appear verbatim: a self-reference on a sheet named `Excel` gives `Excel!A1`. An ordering test uses a workbook whose tab order puts `Ops' Q1` before `2026` (the engine numbers `2026` first) and a cycle through `Ops' Q1!B4`, `Ops' Q1!Z4`, `Ops' Q1!AA4`, `Ops' Q1!B10` and `2026!A1`, and asserts both the message (the cells in that order, written as the 9.3 builder writes sheet names, with the space and apostrophe unchanged) and `Finding.cells` in the same order, so `Z4` comes before `AA4`.
    - Unit tests on real HyperFormula instances: each of `#DIV/0!`, `#VALUE!`, `#REF!`, `#N/A`, `#NUM!` and `#NAME?` from an unknown name, a marked cell with an error value gets none, a workbook with a cycle still loads every other cell, a cell depending on a cycle, a cell that reads a one-cell self-reference (`A1 = A1`, `B1 = A1+1`: `#CYCLE!`, not named in the group), a dependent whose value is not an error (`C1 = IFERROR(A1,0)`: no `errorValue` Finding), a dependent that shows another code (`D1 = IFERROR(A1,NA())`: `#N/A` and its text), an imported error constant (`A1` holds `#DIV/0!` as a value, `B1 = A1`: `B1` gets the `#DIV/0!` Finding and `A1` gets none), the same constant read through `B1 = IFERROR(A1,0)` (no Finding for `B1`, because its own value is not an error), the formula `=#CYCLE!` in an unmarked cell outside any cycle (an `errorValue` Finding with `#CYCLE!` and its text, no `circularReference` Finding), a cycle through a defined name (`LoopCell` refers to `Sheet1!$A$1`, `Sheet1!A1` holds `=LoopCell`: one `circularReference` Finding naming exactly `Sheet1!A1`, in the message of 10.8 and in `Finding.cells`), an unmarked cell that reads an error cell (`B1 = A1`, `A1 = 1/0`: both reported, the same text for the code), a group of two cells that each refer to themselves (one `circularReference` Finding and no `errorValue` Finding for either cell), a marked cell in a cycle (named in the group and given no `errorValue` Finding), and the cells of a cycle listed in tab order and then by row and column number whatever order `findCycles` returns them in.
    - _Requirements: 10.1, 10.3, 10.5, 10.6, 10.7, 10.8_

  - [x] 16.3 Implement lookup warning analysis
    - Create `src/engine/analyze/lookups.ts`: for each formula cell with lookup calls, marked or not, evaluate the argument values and the lookup range with `calculateFormula` at load (cached per sheet and substituted argument text, that is the argument text after the `ROW()` and `COLUMN()` replacement below, so two copied formulas with the same original text but different substituted ranges never share a verdict; `calculateFormula` evaluates at A1, pinned in `hyperformulaFacts.test.ts`, so before an argument is evaluated each argument-less `ROW()` and `COLUMN()` in it is replaced by the row and column number of the formula cell the call is in, as plain numbers; `ROW(A5)` with an argument is unchanged; other position-dependent forms, such as `INDIRECT` in R1C1 relative style, stay unhandled; owner decision 2026-11-24), classify with `classifyLookup`, select the vector with `selectLookupVector`, judge the order with `isSortedAscending` or `isSortedDescending`, and produce one `lookupWarning` Finding per cell naming every warned function once, A to Z (11.1, 11.5). The verdict is made once, at load, from the values the range has with no Input_Assignment applied. A cache keyed by sheet and substituted argument text identifies the evaluated matrix only; any cached sort verdict is keyed also by the selected vector and the required order, because two `MATCH` calls over the same ascending range with modes `1` and `-1` need opposite verdicts and `VLOOKUP` and `HLOOKUP` can select different vectors from one matrix. A range value that is an error counts as not sorted. A `LOOKUP` cell is always approximate and ascending. A computed range argument (neither one plain reference nor one defined name, for example `A1:A3*1` inside `FILTER(...)`) is evaluated wrapped in `ARRAYFORMULA(...)`, after the same origin substitution and under the same cache key, because the engine computes it as an array there and a standalone `=A1:A3*1` gives the scalar 3 (owner decision 2026-11-25, "Computed lookup ranges"; `calculateFormula('=ARRAYFORMULA(A1:A3*1)')` returns the same 3-value array, pinned in `lookups.round1b.test.ts`, so the fallback of skipping the order check for computed ranges is not used). A lookup call with a volatile function (`RAND`, `RANDBETWEEN`, `NOW`, `TODAY`, the set of the volatile mark) in any argument gets no order check and none of its arguments is evaluated, because its cell is already marked volatile and one draw would be shared by the copies (owner decision 2026-11-25, "Volatile lookup arguments"). A mode argument that evaluates to a matrix of more than one cell counts as an error-valued mode, as the engine's `#VALUE!`, so the 11.12 rule applies (owner decision 2026-11-25, "Rectangular lookup modes"); this is in the shared evaluator, so the mark analysis reads it the same way. A throw while evaluating one call yields no warning for that call and does not stop the load, except an `EngineFaultError` (the adapter's `license` fault, thrown when a scalar or matrix read is a `#LIC!` error) and a `NetworkDisabledError` (`src/worker/lockdown.ts`): neither is caught per call, and both reach the worker host, which ends the load as an engine failure (`license`, `network_disabled`; task 18.1).
    - Unit tests on real HyperFormula instances: an unsorted approximate `VLOOKUP` warns, a sorted one does not, exact lookups never warn, `MATCH` with a negative type needs descending order, `XLOOKUP` with `search_mode` 2 or -2 and the no-warning case of 11.13, a `LOOKUP` over an unsorted range carries both the mark (task 16.1) and the warning, a `MATCH` with an `""` third argument over an unsorted range carries both the 11.18 mark and the warning, a range holding an error is not sorted, two copied `MATCH(5,FILTER($A$1:$A$8,$B$1:$B$8=ROW()),1)` formulas in rows 2 and 3 whose substituted vectors differ in sort order (one sorted, one not) get a warning for the unsorted one only (11.9), a throw during one call gives no warning for it and the load goes on, an `EngineFaultError` from the engine read is not swallowed, a `NetworkDisabledError` thrown during one call is not swallowed either, two `MATCH` calls over the same ascending range with modes `1` and `-1` get opposite verdicts (a warning for mode `-1` only), a mode argument `INDEX($H$1:$H$20,ROW(),1)` in a cell copied down reads its own row (a cell in row 5 reads H5, not H1), `ROW(A5)` with an argument is unchanged, and argument-less `COLUMN()` is replaced the same way. Tests in `src/engine/analyze/lookups.round1b.test.ts`, labeled "PR #29 review round 1, decision A" to "decision D": `=FILTER(B1:B3,B1:B3>=MATCH(2,A1:A3*1,1))` warns over `3,1,2` and not over `1,2,3`, and a plain reference range is unchanged (decision A); `MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))` copied down gets no lookup warning on any copy while the volatile marks stay and a non-volatile call in the same workbook still warns, and the lookup analysis never evaluates the volatile argument (decision B); `MATCH(2,A1:A3,$H$2:$I$3)` gives the same outcome for H2 = 0 and H2 = 1, a warning over unsorted keys and none over sorted keys (decision C); `analyze(...).loadContent` is the same object as `loaded.loadContent` (decision D).
    - _Requirements: 11.1, 11.4, 11.5, 11.6, 11.7, 11.9, 11.16, 11.18_

  - [x] 16.4 Orchestrate `analyze`
    - Create `src/engine/analyze.ts`: run the four analyses in the order of the design (marks and propagation, errors, cycles, lookups), build `sheetKeys` (lower-cased sheet name to model sheet name) and the `marks` map, and take `cellKinds`, `cellKind` and `holdsArrayFormula` from the `LoadedWorkbook` as `loadWorkbook` built them (do not rebuild `cellKinds` from the model: that would drop the engine's answer for an unannotated spill, which task 17.1 reads), merge the `nameConflict` Findings from load, and sort Findings by kind order (cannot test, lookup warning, error value, circular reference, name conflict, out of scope), then sheet order, then row-major order, then `compareReasons`. One throwing cell must not stop the load, except an `EngineFaultError` (`license`) and a `NetworkDisabledError` (`network_disabled`): as in task 16.3, neither is caught per cell or by an outer catch in `analyze`, and both reach the worker host.
    - Unit tests: Finding order for a mixed workbook, a cell with a mark and a lookup warning appears once in each kind, a cell with several reasons is listed in the order of 9.2, an ordinary error thrown while analyzing one cell leaves the other cells analyzed, and an `EngineFaultError` and a `NetworkDisabledError` thrown from an engine read during analysis each propagate out of `analyze` unchanged and are not swallowed.
    - _Requirements: 9.2, 10.5, 14.3_

- [x] 17. Scenario validation, run and the engine facade
  - [x] 17.1 Implement `validateRequest`
    - Create `src/engine/validateRequest.ts` (pure, no mutation) and `src/testing/arbRequest.ts` plus `src/testing/referenceValidation.ts` (a separately written reference). `validateRequest` checks every Input_Assignment and then every Output_Cell against every check that applies, in the order of 8.1 to 8.9 (`unknown_sheet`, `invalid_address`, `formula_cell`, `invalid_value`, `duplicate_assignment`, `empty_cell`, `non_finite_number`), lists each invalid item once with every reason, and throws one `ScenarioRejection`. A non-text sheet value gives `unknown_sheet` and is named `sheet N is a TYPE` (`sheet N is null` for null) with N the position in the whole request. Duplicates compare the normalized form (sheet by `toLowerCase()`, address upper case without dollar signs), also on sheets the workbook does not contain, with `position` and `firstPosition`; an item with an invalid address or a non-text sheet is left out of the comparison. `no_workbook` has no entries. NaN and the infinities give `non_finite_number` and not `invalid_value`. Array range cells are formula cells: the check reads the `cellKind` query of the loaded workbook (the model's kind first, then the live engine's `isCellPartOfArray` for a cell the model does not list), so it needs the engine instance, which the worker has. A blocked spill keeps an explicit constant a constant, and an unannotated or one-cell-annotated spill covers every cell the engine reports.
    - Unit tests (the design's examples): an unknown sheet, an input on a formula cell, a duplicate and an invalid output together listed in request order; `A1:B2` on an unknown sheet gives `unknown_sheet` and `invalid_address`; a formula cell with an object value gives `formula_cell` then `invalid_value`; a formula cell with a second assignment carrying `NaN` gives `formula_cell` for the first and `formula_cell`, `duplicate_assignment`, `non_finite_number` for the second; an empty cell with `Infinity`; `Nope!A1` and `nope!$a$1` as duplicates; `Sheet1!A1` then `Sheet1!A01` (second is `invalid_address` only, not a duplicate); `A01` on an unknown sheet gives both reasons; the same cell spelled `Sheet1` `A1`, `sheet1` `$a$1` and `SHEET1` `A$1` gives two duplicate entries at positions 2 and 3 with first position 1; a request with no workbook returns `no_workbook` with no entries; a cell beyond the used range; non-text sheet values `sheet 1 is a number`, `sheet 3 is an object`, `sheet 1 is an undefined`, `sheet 1 is null`, `sheet 3 is null` for an output, `sheet 2 is an array`, and two inputs with the same non-text sheet and address are not duplicates.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.7, 8.8, 8.9, 8.10_

  - [x] 17.2 Write property test for request rejection
    - **Property 14: Invalid requests are rejected once, with every failed check listed for each invalid item, and change nothing**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.8, 8.9, 8.10**
    - Property-based test: Kiro runs property-based tests only in the IDE. Use `arbRequest` and `arbAddress` through the `FormulaEngine` facade: assert exactly one `invalid_request` rejection listing every invalid item and no other, in request order, each once, with positions, request positions, the sheet and address as written, and the reasons from `referenceValidation`; that sheet names differing only in case are accepted; that an Output_Cell can only fail 8.1 and 8.2; that a run with no workbook rejects with `no_workbook` and no entries; and that every cell value is unchanged after a rejection and a later valid run returns the same results as before.

  - [x] 17.3 Write property test for duplicate assignments
    - **Property 30: Duplicate assignments are listed one by one, whatever the spelling**
    - **Validates: Requirements 8.7, 8.10, 7.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate assignments to one cell spelled with different sheet-name case (including `É` and `é`), column case and dollar signs, on sheets in and not in the workbook, with three or more assignments to one cell; assert every assignment after the first has `duplicate_assignment`, the first does not, positions and first positions are 1-based and correct, items with an invalid address or non-text sheet are never a first or a duplicate (`A01` next to `A1`), no cell changes, pairwise different cells give no duplicate reason, and a repeated Output_Cell is never rejected for repeating.

  - [x] 17.4 Implement `runScenario`
    - Create `src/engine/scenario.ts`: after `validateRequest` passes, start `performance.now()`, write all inputs in one `batch` (numbers and booleans as they are, `null` as empty, text as `"'" + text`), read each output in the listed order including repeats (a cell with marks gives `{ kind: 'cannotTest', reasons }` in the order of 9.2, an error gives `{ kind: 'error', code }` with `#CYCLE!` for a cell in a cycle and the code the cell shows for a cell that depends on one, an empty cell gives `{ kind: 'value', value: null }`, an assigned cell gives the assigned value: an output cell that is also an Input_Assignment echoes the value of the request, not a read from the engine, 7.7), compute `runDurationMs` as `max(0, now - start)`, and restore every written address to its load-time constant in one `batch` inside a `finally` (design `run` steps 6 and 7, Decision 12), taking each constant from `LoadedWorkbook.loadContent`. After the restore, read each restored address back with `getCellSerialized` and compare it with the exact content that load handed to the engine for that constant, kept in `LoadedWorkbook.loadContent` (the restore writes the same content, and `cellKinds` holds only the kind, so it is not the source; a number or boolean as it is, a typed error constant as its code string, text as `"'" + text`; an address with no entry in `loadContent` is an empty cell, content `null`; design `run` step 6; `getCellValue` is not used because it rounds numbers and returns an error object for an error constant that the engine recognizes); the read-back comes after the duration is computed, so it is not part of `Run_Duration`. A restore that throws, a verification read that throws, or a read-back that differs, fails the run (7.9): discard the outcome built from the outputs, so no Cell_Results and no Run_Duration are returned, and raise an engine fault with the code `restore_exception`. Add `src/engine/engineFault.ts`, a small error class that carries only a `FaultCode` and no library message text. A throw while writing, reading or timing is also a failed run, handled after the restore has run first. If the restore and its read-back succeed, the fault keeps the recognized cause: an error that already carries a `FaultCode`, such as a `NetworkDisabledError` (`network_disabled`), is raised with that code so that the worker host of task 18.1 can record it, and any other throw is raised with `run_exception`. If the restore or its verification read fails, the code is `restore_exception`. A rejected request (task 17.1) is not a fault and writes nothing.
    - Unit tests: results follow the listed outputs including repeats (7.6), an assigned cell echoes its value including `"TRUE"`, `"=1+1"`, `"#N/A"`, `""` and `null` (7.7), a numeric case that tells the echo from an engine read: assigning `0.30000000000000004` to a constant and requesting that cell gives exactly `0.30000000000000004` (the adapter read gives `0.3`, `hyperformulaFacts.test.ts`), and assigning `1e-300` and requesting it gives `1e-300` (the adapter read maps the non-finite engine value to `#NUM!`, so the test fails if the output is read from the engine), a marked output returns `cannotTest` with every reason (9.4, 9.5), an unmarked error output returns its code, an output in a cycle returns `#CYCLE!` and an output that depends on one returns what 10.4 gives for the value it shows (`#CYCLE!`, another code, or the value itself, as in `=IFERROR(A1,0)`) (10.4), an empty input list returns the load-time results (7.5), the duration is finite and not negative (7.8).
    - Unit tests for the restore failure (7.9), with a fake engine instance: a restore batch that throws, and a restore that leaves one cell at a different value so the read-back differs. In both cases `runScenario` returns no outcome object (so no Cell_Results and no `runDurationMs`) and raises the engine fault with the code `restore_exception`; a verification read that throws also raises `restore_exception`; three cases show a correct restore is not reported as a failure (each overwritten by an input and then restored, no fault): a high-precision number (0.1 + 0.2 as 0.30000000000000004 and 1.2345678901234567), a typed `#N/A` constant and the text "#N/A"; a throw while writing inputs raises `run_exception` after the restore has run; a `NetworkDisabledError` thrown while writing or reading, with a successful restore, raises the fault with the code `network_disabled`, not `run_exception`; a throw in the write followed by a failing restore raises `restore_exception`; the fault carries no library message text.
    - _Requirements: 7.1, 7.2, 7.5, 7.6, 7.7, 7.8, 7.9, 9.4, 9.5, 10.2, 10.4_

  - [x] 17.5 Implement the `FormulaEngine` facade
    - Create `src/engine/FormulaEngine.ts` with `load(model)`, `run(request)` and `formulaTextOf(sheet, address)`. `load` runs `planLoad` (a failed sheet returns `partial` and builds nothing), builds the candidate with `loadWorkbook`, runs `analyze`, and only then destroys the old instance and swaps the candidate in; any exception destroys the candidate, leaves the old workbook alone and rethrows for the host to map to a fault. `run` with no workbook throws the `no_workbook` rejection. `run` lets the engine fault of task 17.4 (`restore_exception`, `run_exception`, or a recognized cause such as `network_disabled` that task 17.4 preserved through a successful restore) propagate and never converts it into a rejection or an outcome (7.9). `formulaTextOf` answers from the model, never from `getCellFormula`. Return a `WorkbookSummary` and the Findings, including out-of-scope notices passed in with the model.
    - Unit tests: a partial load leaves the active workbook usable and unchanged, a throwing analysis leaves the active workbook unchanged, a clean load replaces the old workbook and its Findings, a failed restore during `run` raises the `restore_exception` fault through the facade and returns nothing.
    - _Requirements: 1.3, 1.4, 1.5, 1.6, 4.5, 7.9, 8.5_

  - [x] 17.6 Write property test for reported formula text
    - **Property 4: The engine reports the model's formula text**
    - **Validates: Requirements 4.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. For any model, except one that triggers a library limit (a formula that spills over its own range, where another formula reads that range as an array, which makes HyperFormula 3.5.0's `buildFromSheets` throw "Unknown array"; owner decision "Cyclic spill read as an array", 2026-11-25), `formulaTextOf` returns exactly the model's text for every formula cell, including formulas that the engine rewrites (for example `A1:OFFSET(A1,2,0)`) and formulas with `_xlfn.` prefixes. The generator keeps that shape out, and a named example test shows that loading it throws and leaves the active workbook unchanged.

  - [x] 17.7 Write property test for run equals the same run on a fresh load
    - **Property 9: A scenario run equals the same run on a fresh load**
    - **Validates: Requirements 7.1, 7.4, 7.5, 7.8**
    - Property-based test: Kiro runs property-based tests only in the IDE. For any workbook, valid inputs (including an empty list) and outputs, the outcome of `run` equals the outcome of the same request (same inputs and same outputs) on a freshly built engine loaded from the same original model, with `runDurationMs` left out (requirement 7.4; owner decision 2026-11-25, "Property 9 follows requirement 7.4"). Every outcome carries a finite `runDurationMs` of at least 0. The generator includes lookups, among them `MATCH` with a mode that reads a cell whose load-time value is empty text. Named example: `B1 = MATCH(2,A1:A3,H1)`, `H1 = IF(C1=0,"",0)`, `C1 = 0` at load, keys 1, 2, 3 in `A1:A3`. A run assigning `C1 = 1` returns `cannotTest` with the `matchEmptyText` reason, the same as that run on a fresh load of the original model.

  - [x] 17.8 Write property test for restore
    - **Property 10: A run leaves the workbook as it was**
    - **Validates: Requirements 7.2**
    - Property-based test: Kiro runs property-based tests only in the IDE. For any workbook and any valid request, the serialized content of every cell of every sheet is equal before and after the run, and the value of every cell is equal before and after the run, except a formula cell that carries a `volatile` reason, its own or through `upstream`, whose value may differ and whose scenario result stays `cannotTest` (owner decision 2026-11-25, "Property 10 compares content and stable values"). The generator includes volatile formulas and their dependents.

  - [x] 17.9 Write property test for idempotence
    - **Property 11: Runs are idempotent**
    - **Validates: Requirements 7.3**
    - Property-based test: Kiro runs property-based tests only in the IDE. Running the same valid request twice returns equal `results`.

  - [x] 17.10 Write property test for output order
    - **Property 12: Results follow the listed outputs**
    - **Validates: Requirements 7.1, 7.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. `results.length` equals `outputs.length` for output lists that repeat cells, and entries for equal listings are equal.

  - [x] 17.11 Write property test for assigned cells
    - **Property 13: An assigned cell echoes its assigned value**
    - **Validates: Requirements 7.7**
    - Property-based test: Kiro runs property-based tests only in the IDE. Assign numeric-looking text, `"TRUE"`, `"=1+1"`, `"#N/A"`, text with a leading apostrophe, the empty string and `null` to constant cells and list the cell as an output; the result is `{ kind: 'value', value }` equal to the assigned value with the same type.

  - [x] 17.12 Write property test for unsupported functions
    - **Property 15: Unsupported functions are marked and never pass, directly and through names**
    - **Validates: Requirements 9.1, 9.4, 9.5, 9.13**
    - Property-based test: Kiro runs property-based tests only in the IDE. Unsupported functions at any depth (including `LOOKUP`, `INDIRECT` and calls inside `IFERROR`), unsupported functions reached through names and chains, and dependents of marked cells: each has the right mark, no `errorValue` Finding, and a scenario output of `cannotTest` whose reasons include the right one. Repeat with a fake registry that registers `LOOKUP`. `INDIRECT` is `unsupportedFunction` and not `volatile`.

  - [x] 17.13 Write property test for error values
    - **Property 18: Error values are reported with their code, and only for unmarked cells**
    - **Validates: Requirements 10.1, 10.2, 10.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Formulas that produce each of `#DIV/0!`, `#VALUE!`, `#REF!`, `#N/A`, `#NUM!` and `#NAME?` in an unmarked cell give the same code in the `errorValue` Finding and in the scenario `error` result; any marked cell, including a `VLOOKUP` over a one-cell table that returns `#VALUE!`, has no `errorValue` Finding.

  - [x] 17.14 Write property test for cycles
    - **Property 19: Cycles are reported completely and do not block other cells**
    - **Validates: Requirements 10.3, 10.4, 10.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate formula graphs with planted cycles, some containing marked cells; the `circularReference` cell sets equal the reference groups and name marked cells too, an unmarked output in a cycle returns `#CYCLE!`, an unmarked output that depends on a cycle returns what its value is (the code it shows, or the value), a marked output returns `cannotTest`, and every cell outside and not depending on a cycle has the same value as in the workbook with the cycles removed.

  - [x] 17.15 Write property test for lookup warnings, with the load-time example
    - **Property 23: A warning exists exactly for an approximate lookup on a mis-sorted range**
    - **Validates: Requirements 11.1, 11.5, 11.6, 11.7, 11.8, 11.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate lookup calls over generated ranges, including computed ranges, `LOOKUP` calls and `MATCH` calls with an `""` third argument. A `lookupWarning` exists exactly when a call is approximate with a required order and the load-time range is not sorted in that order, whether or not the cell is marked, with three exceptions that follow the owner decisions of 2026-11-25. (1) A call with `RAND`, `RANDBETWEEN`, `NOW` or `TODAY` in any argument gets no order check and no warning, and the test must not expect one (for example `MATCH(RAND()*0+2,$A$1:$A$3,1)` over unsorted keys has none). (2) A range argument that is neither one plain reference nor one defined name is judged on the array that `ARRAYFORMULA` gives, in a plain formula cell as well as inside a function such as `FILTER`, so `MATCH(2,1*Data!A1:A3,1)` over `3,1,2` warns, in either operand order and with a quoted sheet name. (3) A mode argument that is a rectangle of more than one cell is an error value (11.12), whatever its top-left cell holds, so a call whose function requires an order for the mode that results warns when the keys are unsorted, and an empty-text top-left cell gives no `matchEmptyText` mark. The required order stays function-specific (11.12): a rectangular `XLOOKUP` `search_mode` is error-valued, neither 2 nor -2, so it requires no order, and `XLOOKUP(2,A1:A3,B1:B3,,1,H2:I3)` over unsorted keys is approximate through `match_mode` 1 yet has no warning, and the test must not expect one; the message names every warned function once A to Z, states that the result depends on the order of the data, and names no spreadsheet program; after any number of valid runs, including runs whose inputs change a computed range during the run, the Findings list is unchanged.
    - Also write the named example test "computed lookup range" (11.9, 11.8): an approximate `VLOOKUP` over cells holding `=B1*2`. Case one: sorted at load, so no warning, and a run whose inputs would unsort the range leaves the Findings unchanged. Case two: unsorted at load, so the warning exists, and a run whose inputs would sort it leaves the warning in place. A fresh load is the reference for the load-time values.

  - [x] 17.16 Write property test for the cannot-test marks
    - **Property 31: A cell carries one mark for each reason that applies, in the order of 9.2**
    - **Validates: Requirements 9.2, 9.3, 9.4, 9.7, 9.8, 9.9, 9.10, 9.11, 9.12, 9.13, 9.14, 9.15, 11.1, 11.4, 11.18, 12.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. Use `arbFormulaFeatures` (add it to `src/testing/arbFormula.ts` in this task: any subset of the reasons of Decision 5, defined names in both scopes defined as formulas, references, values and unparsable text, chains, diamonds, cycles, names that refer to a missing sheet, refused names inside cycles, formula cells that call `OFFSET` and use a sheet-scoped name (owner decision 2026-11-25, "Sheet-scoped names with OFFSET"; design `load` steps 3 and 5), `VLOOKUP` and `HLOOKUP` tables in each form of `tableShape` including call text inside strings and quoted sheet names, and `MATCH` third arguments omitted, empty, an empty-cell reference, `0`, `FALSE`, `""` and a reference to a cell holding `=""`). Assert exactly one mark per planted reason and none for an unplanted one, message templates, the order of 9.2, names A to Z ignoring case, no `errorValue` Finding, and a `cannotTest` scenario result with the same reasons in the same order. Include the negative cases: `OFFSET` never volatile, `INDIRECT` only unsupported, `MATCH` and `XLOOKUP` over one cell never marked, `VLOOKUP` over several cells never marked, a `LOOKUP` cell over an unsorted range with both a mark and a warning, and a refused name inside a cycle that gets the 9.10 or 9.14 mark and never the 9.15 mark.

  - [x] 17.17 Write the recorded engine example tests
    - Create `src/engine/engineExamples.test.ts` that pins the HyperFormula 3.5.0 behavior the design recorded, so a library upgrade is noticed: the Decision 3 parity table (omitted, empty and empty-cell arguments for `MATCH`, `VLOOKUP`, `XLOOKUP`); `LOOKUP` unsupported; `IFERROR(LOOKUP(...),0)` marked even though the engine returns a number; apostrophe-prefixed text; the one-cell lookup results written as formulas stored in cells of a loaded workbook (`VLOOKUP` and `HLOOKUP` over one cell give `#VALUE!`, `MATCH` and `XLOOKUP` do not, and the controls over several cells return values); a chain of two names ending in one cell; the defined-name results of the Verification log (formula names, chains, cycles, a diamond, scoped and global names, a workbook-scope definition that does not see a sheet-scoped name, names that do not parse); date serials for 1900 and 1904; sheet name order with integer-like names.
    - A failing example means the library or the design changed. Report it instead of editing the test.
    - _Requirements: 9.12, 11.11, 6.1, 6.2, 5.5, 10.1_

- [ ] 18. Engine_Worker (`src/worker`)
  - [ ] 18.1 Implement the engine worker host
    - Create `src/worker/host.ts`: a message handler for a `FormulaEngine` that answers `loaded`, `partial`, `ran`, `rejected` or `fault`. A `ScenarioRejection` is a normal `rejected` answer and does not make a fault. Any other exception, including a `NetworkDisabledError`, `#LIC!` and allocation failure, becomes a `Fault` of category `engine` with a `FaultCode` (`load_exception`, `run_exception`, `restore_exception`, `out_of_memory`, `license`, `unexpected_message`, `network_disabled`). Library `Error` text is dropped and never crosses the boundary. An engine fault from the facade (task 17.4) keeps its own code (`restore_exception`, `run_exception`, or a recognized cause such as `network_disabled` that task 17.4 preserved through a successful restore) and the host answers `fault` and never `ran`, so no Cell_Results and no Run_Duration leave the worker for a failed run (7.9). Responses echo the request `id`.
    - Unit tests with a fake port: load, partial, run, rejection, an engine exception whose message holds a marker string answers a fault without it, an unknown message answers `unexpected_message`, a `NetworkDisabledError` maps to `{ category: 'engine', code: 'network_disabled' }`, and a facade that raises `restore_exception` during a `run` request answers `{ type: 'fault', fault: { category: 'engine', code: 'restore_exception' } }` with no `ran` response.
    - _Requirements: 5.1, 7.9, 16.5, 5.6_

  - [ ] 18.2 Implement the Engine_Worker entry with its lockdown tests
    - Create `src/worker/engine.worker.ts`, which imports `lockdown` first and then wires the host to `self`. Add the per-worker lockdown tests for the Engine_Worker (Node set): load the entry with a fake worker scope; each of the five Disabled_Network_APIs throws when called in the global scope of this worker; the error message holds no marker string, where the test first puts marker strings in the file name, sheet names and cell values of the workbook being handled; an uncaught error of that kind is mapped to a fault with the code `network_disabled`; no request is recorded.
    - The part that the console receives exactly one record and that the UI shows only the generic failure message is tested end to end in task 20.12, and the same set runs in a real worker in task 25.4.
    - _Requirements: 5.6, 16.5, 16.8_

- [ ] 19. Checkpoint - Engine and workers
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 20. Clients and the workbook service (`src/client`, `src/net`)
  - [ ] 20.1 Implement the channel and `EngineClient`
    - Create `src/testing/fakeWorker.ts` (a fake `Worker` that runs `host.ts` in process through a fake port; it can drop a response, throw, emit `error` or `messageerror`, stay silent, or fail the restore after a run (the restore batch throws, or leaves a cell at a different value); fake timers) and `src/client/channel.ts` (per-client request ids, structured-clone-safe requests, an injectable timer) and `src/client/EngineClient.ts` with the state machine of the design: `idle`, `starting`, `ready`, `failed`; one request at a time; a 10 000 ms timer per request; on `error`, `messageerror`, `fault` or timeout terminate the worker, reject every pending request with one failure, emit one failure event; the next `load` starts a new worker with `generation + 1`; `Worker` undefined fails with `unsupported_browser` naming "Web Workers"; a response with an unknown id is dropped; `partial` and `rejected` answers do not restart the worker. `runScenario` rejects with `ScenarioRejectedError` or `EngineFailureError`. A `fault` response to a `run` request, including the code `restore_exception` of a failed restore (7.9), is a worker failure like any other: terminate the worker, reject that run and every request waiting behind it (13.2), report one failure, and give `runScenario` no Cell_Results and no Run_Duration.
    - Unit tests: 9 999 ms does not fail and 10 000 ms does, including when the silent request is a `run` (13.6), an unsupported browser, a late answer from a terminated worker is ignored, a `rejected` answer keeps the worker, a `fault` with code `restore_exception` during a `run` rejects with an `EngineFailureError` of kind `fault` with that code, rejects a second request that is waiting, reports one failure, and the next `load` starts a new worker with `generation + 1`.
    - _Requirements: 7.9, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 5.2_

  - [ ] 20.2 Write property test for engine failure and recovery
    - **Property 27: Engine failure always discards and recovers**
    - **Validates: Requirements 7.9, 13.1, 13.2, 13.4, 13.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. Create `arbEventSequence` in `src/testing/` and generate interleavings of load and run requests with injected `error`, `messageerror`, termination, fault, silence beyond 10 000 ms, and a failed restore after a run (the restore throws, or a restored cell reads back different from its load-time value). Every pending request rejects, exactly one failure is reported, a following open creates a new worker (`generation + 1`) whose results do not depend on the failed one, and a failure during a run, including a failed restore, returns no Cell_Results and no Run_Duration for that run and rejects every request in the queue. The discard of the workbook and its Findings and the failure message are not asserted here, because the service that discards them is task 20.10 and the banner that shows the message is checked in task 24.2.
    - Also write the example test "Restore failure (7.9)" at the client level: a fake engine whose restore batch throws, and one that leaves one cell at a different value. In both cases `runScenario` rejects with an `EngineFailureError` of kind `fault` with the code `restore_exception`, and a second request waiting at the time is rejected too (13.2).

  - [ ] 20.3 Implement `ImportClient`
    - Create `src/client/ImportClient.ts`: one Import_Worker per file, created only when the bytes are in hand; post the bytes as a transferable; start the 30 000 ms timer at the post and stop it when the worker answers with a model or a rejection; on expiry terminate the worker, remove its listeners so a late answer is dropped, and reject with `import_timeout`. `import_timeout` is produced only here, never by the worker. A worker `error`, `messageerror` or `fault` becomes an `unreadable` rejection and never discards a loaded workbook.
    - Unit tests with a fake Import_Worker, a fake clock and a counting `Worker` constructor: an answer at 30 000 ms succeeds and at 30 001 ms times out, a late answer is ignored, the worker is terminated on timeout, a worker error is `unreadable`.
    - _Requirements: 3.10, 3.3, 3.8, 3.9_

  - [ ] 20.4 Write property test for the import timeout
    - **Property 32: An import is cancelled exactly when it takes longer than 30 seconds, counted from the bytes**
    - **Validates: Requirements 3.10, 3.8, 3.9, 3.14**
    - Property-based test: Kiro runs property-based tests only in the IDE. Use `arbImportDuration` (worker durations around 30 000 ms, paired with independent read or fetch durations of up to 15 000 ms and any engine load duration). The outcome is `import_timeout` exactly when the worker duration is above 30 000 ms, the time before the post and the engine load time do not change it, the worker is terminated and a late answer ignored on timeout, a loaded workbook is kept, the fake worker never sends a timeout code, and a file opened again starts a new 30 second timer from its own bytes.

  - [ ] 20.5 Implement the sample fetch module
    - Create `src/net/fetchSample.ts`, the only module allowed to call `fetch`: `fetchSample(id, signal)` builds `import.meta.env.BASE_URL + 'samples/' + fileName` from a manifest entry only, takes no free text, and calls `fetch` with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `mode: 'same-origin'` and the signal. A response whose `ok` is false is a failure, including a missing bundled file.
    - Unit tests with a stubbed `fetch`: the URL is built from the manifest only, the options are set, a 404 and a network error both fail, the signal is passed.
    - _Requirements: 2.3, 2.5, 16.2, 16.3_

  - [ ] 20.6 Implement bounded read and fetch
    - Create `src/client/boundedBytes.ts` per Decision 14: `boundedBytes(source, deps)` makes a fresh attempt every call (new timer of `BYTES_TIMEOUT_MS`, new `AbortController`, new `stopped` flag). A `File` read is raced against the timer (`file.arrayBuffer()` cannot be cancelled): on expiry set `stopped`, resolve `read_timeout` and stop waiting, and a late result is discarded without storing it. A sample fetch passes the signal, aborts on expiry, and resolves `fetch_timeout`. A network error or non-success response resolves `fetch_failed`, aborts the fetch, and discards late bytes. A `File` read that rejects is `unreadable`. Timers are injected.
    - Unit tests with a fake clock, a fake `File` and a fake fetch at 14 999, 15 000 and 15 001 ms, never finishing, a late result after a second open, and an abort error after a stop being ignored.
    - _Requirements: 2.5, 3.11, 3.12, 3.13, 3.14, 3.15, 3.16, 3.17_

  - [ ] 20.7 Write property test for bounded read and fetch
    - **Property 35: A read or fetch is stopped exactly when it takes longer than 15 seconds or fails, and a late result is discarded**
    - **Validates: Requirements 2.5, 3.11, 3.12, 3.13, 3.14, 3.15, 3.16, 3.17, 3.8, 3.9**
    - Property-based test: Kiro runs property-based tests only in the IDE. Use `arbBytesDuration` (durations around 15 000 ms, never finishing, late results at any later time including after a second open, fetches that fail before 15 000 ms with a network error or any non-success status including a missing bundled file, and a second open after a stop or failure). The outcome is `read_timeout` or `fetch_timeout` exactly above 15 000 ms and `fetch_failed` on failure, late bytes never reach an importer, no Import_Worker is created (counting constructor), no engine load starts, the `AbortController` is aborted for a fetch, a loaded workbook is kept or the empty state shows, and a retry starts from the beginning with nothing carried over.

  - [ ] 20.8 Implement the workbook state reducer
    - Create `src/client/workbookState.ts`: `WorkbookState` and the pure reducer with the events `openStarted`, `importRejected`, `loaded`, `partial`, `engineFailed` and the rules of the design table (a rejection or partial load keeps the current workbook, or shows the empty state with no Findings when there is none; `openStarted` clears the previous partial-load entry, which otherwise lasts until the user opens another file; `engineFailed` discards the workbook, its Findings and any partial-load entry; `loaded` replaces the workbook and its Findings).
    - Unit tests for each event and the empty-state cases.
    - _Requirements: 1.5, 1.6, 3.8, 3.9, 13.1, 13.6, 14.1, 14.6_

  - [ ] 20.9 Write property test for workbook state
    - **Property 26: Workbook state follows the open history**
    - **Validates: Requirements 1.5, 1.6, 3.8, 3.9, 3.10, 3.13, 3.16, 14.1, 14.6**
    - Property-based test: Kiro runs property-based tests only in the IDE. For any sequence of opens ending in a rejection (any code, including `import_timeout`, `read_timeout`, `fetch_timeout`, `fetch_failed`), a partial load, a load or an engine failure, the state equals a reference model: `current` is the last successful load since the last engine failure with exactly its Findings, the partial-load entry is present exactly when the latest attempt was partial and is cleared when the next open starts, and with no workbook a rejection or partial load leaves the empty state with no Findings.

  - [ ] 20.10 Implement `WorkbookService`
    - Create `src/client/WorkbookService.ts`: `open(source)` is the single entry for a dropped file, a picked file and a sample. It runs the drop, name and size checks on the `File`, calls `boundedBytes`, creates the Import_Worker through `ImportClient` only when the bytes are in hand, then calls `EngineClient.load`. From the moment the bytes are in hand a sample takes exactly the same path as a file, with the file name from the manifest and no branch that tests whether the source is a sample. Every open attempt is numbered, and a result, late bytes or abort error from an attempt that is not current is dropped. Only one open is in flight; further opens are ignored while one is loading. Engine failures apply the discard rule through the reducer. Console writes go only through `safeLog`.
    - Unit tests: a dropped file and a picked file reach one `open` function, a stopped read or fetch starts no import and no load, a stale result is dropped after a second open, a second open during a load is ignored, an import rejection keeps the loaded workbook, a partial load keeps it and sets the partial-load entry, an engine failure discards everything, and an engine failure that happens during a Scenario_Run (a worker error, a 10 000 ms no-answer timeout, a worker termination, a `fault` with `run_exception` and a `fault` with `restore_exception`) discards the workbook and its Findings, so the workbook state is empty with no Findings, and records the failure that the banner of task 24.2 shows (13.6). The same cases run for a failure during a load. Both also check the failed restore example of task 20.2 end to end (the empty state, no Findings).
    - _Requirements: 1.1, 1.2, 1.5, 1.6, 2.3, 2.4, 3.7, 3.8, 3.9, 3.13, 3.16, 7.9, 13.1, 13.6_

  - [ ] 20.11 Write property test for samples and files taking one path, with the example
    - **Property 36: A sample loads exactly as the same bytes opened as a file**
    - **Validates: Requirements 2.4**
    - Property-based test: Kiro runs property-based tests only in the IDE. For any workbook bytes (valid generated workbooks, and damaged or non-workbook bytes) and any file name, opening them as a bundled sample (fake fetch returning the bytes, the manifest file name equal to the name) gives the same model, summary, Findings, loaded or partial result, import rejection and reducer state as opening them as a file. Only the byte-stage steps differ.
    - Also write the named example test "sample and file are one path" (2.4): a manifest sample read through a fake fetch and the same bytes as a dropped file give equal `WorkbookState`, and a counter shows both reach `importWorkbook` and `EngineClient.load` once each.

  - [ ] 20.12 Write the network_disabled end-to-end tests
    - Create `src/client/networkDisabled.test.ts` using the fake workers of tasks 13.11 and 18.2 and the real service: when code in the Engine_Worker or the Import_Worker calls a Disabled_Network_API and the error is uncaught, the host maps it to a fault with the code `network_disabled` and the worker's category, the page writes through `safeLog` exactly one console record made only of the category and the code `network_disabled` (no message text, no marker string, even though marker strings were in the file name, sheet names and cell values), the rendered state shows only the generic failure message that every fault produces and no text that names the call, the API or a marker, nothing is sent (a `fetch`, `XMLHttpRequest`, `WebSocket` and `sendBeacon` spy records nothing), and no alert, report or block of its own is added. Repeat for a call made at the worker's top level outside a request.
    - This checks that the lockdown is handled like any other error. It does not prove that no Workbook_Data left the browser, which rests on task 22.5, the source scan, the import graph test, the browser tests and code review (5.6, 16.8).
    - _Requirements: 5.6, 16.5, 16.6, 16.8_

  - [ ] 20.13 Write the engine failure message tests for load and run failures
    - Task 5.5 (`describeEngineFailure`) is already checked, so this open sub-task adds the tests for 13.6 and 7.9 without touching it. Create `src/model/engineFailureMessage.test.ts` that calls `describeEngineFailure` for each failure kind (`worker_error`, `worker_terminated`, `timeout` of 10 000 ms, `fault` with each `FaultCode`, including `restore_exception`) and checks, on the fixed words only, that the message names the failure, states that the engine stopped, and asks the user to open the file again. A `fault` gets the one generic internal-fault text whatever its code, including `restore_exception` and `network_disabled`, and the text holds no fault code; `worker_terminated` and `timeout` get their specific texts (design Error Handling). The test asserts equal output for the same failure whether it happened during a load or during a Scenario_Run (the function takes no phase argument). Assert the text holds no library message text and no marker string, even when the failure object is built from an error whose message holds one. This is the formatter test only: that a run failure reaches the banner with this text is tested in task 24.2, and that the workbook is discarded in task 20.10.
    - If a test fails because `describeEngineFailure` lacks the wording for a failure kind, report it and make the smallest change to `src/model/rejections.ts` in this task. Do not edit or delete any existing test.
    - _Requirements: 7.9, 13.1, 13.6_

- [ ] 21. Findings view model (`src/model/findingsView.ts`)
  - [ ] 21.1 Implement `buildFindingsView`
    - Create `src/model/findingsView.ts`: pure `buildFindingsView(findings, partialLoad)` returning groups in the fixed order (cannot test, lookup warning, error value, circular reference, name conflict, out of scope), each row with sheet, address, formula text and message (a circular reference lists every cell), a cell with Findings of two kinds appearing once in each group, a cell with several cannot-test reasons giving one row per reason in the order of 9.2, the partial-load entry first and labelled as being about the file that failed to load fully, the text "No Findings were found. This does not mean any rule has been tested." when there are none, and no pass status or pass wording anywhere. (The design does not name a path for this function; `src/model` is used because `src/app` is React only.)
    - Unit tests: an empty list, one group, all groups, a `LOOKUP` cell under two groups, a partial-load entry with and without Findings from a kept workbook.
    - _Requirements: 14.2, 14.3, 14.4, 14.5, 14.6_

  - [ ] 21.2 Write property test for the Findings view
    - **Property 28: The Findings view is a complete, passless partition**
    - **Validates: Requirements 14.2, 14.3, 14.5**
    - Property-based test: Kiro runs property-based tests only in the IDE. Every Finding appears in exactly one group matching its kind, in the fixed group order; a cell with Findings of two kinds appears once in each; a cell with several reasons has one row per reason in the order of 9.2; each cell row has its sheet, address, formula text and message; the partial-load entry comes first; no row carries a pass status or pass wording.

- [ ] 22. Content Security Policy, `_headers` and Node-side network tests
  - [ ] 22.1 Implement the policy source
    - Create `src/security/csp.ts`: `buildPolicy(mode)` for `production` and `development`, with renderers for a header value, a meta `content` value (without `frame-ancestors`, `report-uri` and `sandbox`) and the text of a `_headers` file with exactly one rule, `/*`, and one `Content-Security-Policy` line. The production policy is the one in Decision 2 (`default-src 'none'`, `connect-src 'self'`, `worker-src 'self'`, and so on). The development policy allows what the React plugin and HMR need and is never asserted against the strict policy.
    - Unit tests: no `*`, no `http:` or `https:` scheme source, no `unsafe-eval`, no `unsafe-inline` in production, `connect-src` is exactly `'self'`, `worker-src 'self'`, and the meta value and `_headers` text come from the same function. The `_headers` text has exactly one path rule `/*` with exactly one policy line equal to the production header value.
    - _Requirements: 16.9, 16.10_

  - [ ] 22.2 Emit `dist/_headers` and set dev and preview headers
    - Create `src/security/cspPlugin.ts` (a Vite plugin with its pure parts exported) and use it in `vite.config.ts`: emit `dist/_headers` from `buildPolicy('production')`, set `preview.headers` from the production policy and `server.headers` from the development policy, and inject the meta tag into `index.html` in production builds only. Keep `build.assetsInlineLimit: 0`.
    - Unit tests on the exported pure parts: the emitted file text, the meta injection happens in production and not in development. Run `docker compose run --rm dev npm run build` and check that `dist/_headers` exists and contains one `/*` rule. Record that nothing was deployed, so the Netlify behavior for the worker script path under `/assets/` is unverified here. The owner checks it with `curl -sI` after the first deploy (not a task).
    - _Requirements: 16.9, 16.10_

  - [ ] 22.3 Write the source scan test
    - Create `src/security/sourceScan.test.ts`: fail when `fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts`, a dynamic `import(` of a non-relative specifier, or `console.` appears in `src/` outside `src/net/fetchSample.ts` and `src/log/safeLog.ts`. The lockdown module may name the five disabled APIs to replace them and is the one named exception for that. Include a self-test that the scan catches a planted violation.
    - _Requirements: 5.3, 16.2, 16.4, 16.6_

  - [ ] 22.4 Write the import graph test
    - Create `src/security/importGraph.test.ts`: `hyperformula` is imported only by `hyperformulaAdapter.ts`, `xlsx` only by `sheetjsAdapter.ts` in production code (test files and `src/testing/` are excluded), and neither is reachable from `src/app` or `src/client`, so every formula is evaluated in the Engine_Worker. Include a self-test with a planted violation.
    - _Requirements: 5.1_

  - [ ] 22.5 Write property test for data staying in the browser
    - **Property 29: Workbook data never reaches the network or the console**
    - **Validates: Requirements 5.3, 5.6, 16.1, 16.2, 16.4, 16.5, 16.6, 16.7, 16.8**
    - Property-based test: Kiro runs property-based tests only in the IDE. Generate workbooks whose file name, sheet names, defined names, cell values and formulas contain unique marker strings, with injected faults including library errors whose text holds a marker. Spy on `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` and the console on the page side while importing, loading and running scenarios. Assert no call carries a marker in its URL, headers or body, and that the console only receives records made of an error category and an error code. Error and Finding text is shown on the page only.
    - Also write the example test for the verification of 5.3 (5.6): this property, the source scan, the import graph test and the per-worker lockdown tests are the automated half of the verification, and code review is the other half. The lockdown is a behavior of the code and not a runtime leak check. A failure of any of them is a defect.

- [ ] 23. Checkpoint - Clients, service and policy
  - Run `typecheck`, `lint` and `test` in the container. Property tests also run in the Kiro IDE.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 24. React UI (`src/app`)
  - [ ] 24.1 Implement the drop zone, sample list and workbook summary
    - Create `src/app/DropZone.tsx` (accepts a drop and a file picker selection and passes `File[]` to the service; resets the file input value after each selection so the same file can be chosen again), `src/app/SampleList.tsx` (lists the manifest and labels each entry "Invented test material") and `src/app/WorkbookSummary.tsx` (file name, sheet names with hidden sheets marked, the formula count per sheet). The drop zone and sample list are disabled while a load is in flight.
    - Component tests (Testing Library, jsdom): a drop and a picker selection each call one open function with the files; two dropped files are passed on as two; the sample label appears for every sample; the summary shows hidden sheets and counts an array formula once.
    - _Requirements: 1.1, 1.2, 1.4, 2.1, 2.2, 3.7_

  - [ ] 24.2 Implement the Findings panel and message banner
    - Create `src/app/FindingsPanel.tsx` (renders the view model of task 21.1: groups in fixed order, rows with sheet, address, formula text and message, the partial-load entry first, the empty message, no pass wording) and `src/app/MessageBanner.tsx` (import rejections and engine failures using the text functions of task 5.5; the unsupported-browser message names "Web Workers").
    - Component tests: the empty-state text and the no-Findings text, the partial-load entry above other groups and kept until the next open, a cell shown under two groups, every rejection code shows its message with the step name for the read, fetch and import cases, an engine failure asks the user to open the file again, the same message form is shown for a failure during a Scenario_Run as for a failure during a load. The run case uses a real restore failure on the run path (`restore_exception`, through the service) and the load case a fault on the load path, and the banner text is the generic internal-fault text for each fault and the worker error and the specific text for the timeout and the termination (13.6), and no pass wording appears anywhere in the rendered output.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.10, 3.11, 3.12, 3.15, 13.1, 13.5, 13.6, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_

  - [ ] 24.3 Wire the app together
    - Replace the placeholder `src/main.tsx` and `index.html` content. Create `src/app/App.tsx` and `src/app/useWorkbookService.ts`, which bind the service state to React, create the real Workers with `new Worker(new URL('../worker/engine.worker.ts', import.meta.url), { type: 'module' })` and the same for the Import_Worker (one per file), and render the drop zone, sample list, summary, Findings panel and banner. Keep `src/app` free of spreadsheet logic. Keep the page responsive while a workbook loads because parsing and evaluation run in the workers.
    - Component test: with fake workers, dropping a valid file shows the summary and Findings, dropping a bad file keeps the previous workbook and shows its message, and an engine failure empties the screen with the failure message.
    - Run `docker compose run --rm dev npm run build` to confirm the production bundle builds with both workers.
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 5.2, 13.4_

- [ ] 25. Browser tests (Playwright with Chromium, depends on task 2)
  - [ ] 25.1 Build the browser test harness
    - Create `e2e/harness.html` (not part of the production build; exposes the real `EngineClient` so scenario runs can execute), `e2e/probe.worker.ts` (a test-only worker without the lockdown module), `e2e/server.ts` (a test-only static server for `dist/` that reads the built `dist/_headers` and applies its `/*` rule to every response, including worker scripts, and a second local origin to act as the external target), and `e2e/fixtures.ts` (a marker workbook builder that puts unique marker strings in the file name, sheet names, defined names, values and formulas). Update `playwright.config.ts` to build first and serve the production build. Record requests from the page and from each worker, listening on both the page and the browser context, because which one reports dedicated-worker requests was not confirmed.
    - Note: the server applies one `/*` rule only. It cannot reproduce Netlify's own rule matching.
    - _Requirements: 16.9, 16.10, 16.11_

  - [ ] 25.2 Write the CSP canary test
    - Create `e2e/csp-canary.spec.ts`: against the production build served with its own `_headers`, the page and the probe worker each try to fetch an external URL carrying a marker; both must be blocked and raise a `securitypolicyviolation`. A second canary serves the probe worker without the header and expects its fetch to succeed, which shows the test can tell the difference. If the worker canary is not blocked, report that the header route does not govern the worker and that the design's inline `blob:` worker fallback is needed.
    - Do not report this as passing until it has run in the image of task 2. Only Chromium is covered.
    - _Requirements: 16.9, 16.10_

  - [ ] 25.3 Write the no-network-request test
    - Create `e2e/no-network.spec.ts`: open the marker workbook through the harness, run scenarios, and assert that every request from the page and from both workers is same-origin and on the allowed list (the built files and the fixed sample path), and that no URL, header or body holds a marker.
    - Do not report this as passing until it has run in the image of task 2.
    - _Requirements: 16.1, 16.2, 16.7, 16.11, 5.3_

  - [ ] 25.4 Write the worker lockdown test in a real browser
    - Create `e2e/lockdown.spec.ts`: the same set as the Node lockdown tests, run against the real Engine_Worker and Import_Worker of the build. Each of the five Disabled_Network_APIs throws in the worker's global scope, the messages hold no marker string, an uncaught error leads to exactly one console record made only of the category and `network_disabled`, the UI shows only the generic failure message, and no request is recorded.
    - Do not report this as passing until it has run in the image of task 2.
    - _Requirements: 5.6, 16.5, 16.8_

  - [ ] 25.5 Write the sample request and responsiveness tests
    - Create `e2e/sample-and-responsiveness.spec.ts`: opening a sample sends exactly one request, to the fixed path under `/samples/`, with `credentials` omitted and no referrer; a missing sample file (a 404 for the manifest path) shows the "fetching the sample" message and a second selection fetches again from the beginning; during a large load an input event is dispatched and handled before the load ends.
    - Do not report this as passing until it has run in the image of task 2. The 404 and fetch-abort behavior were not run in any browser when the design was written.
    - _Requirements: 2.3, 2.5, 3.15, 3.17, 5.2, 16.3_

  - [ ] 25.6 Check SheetJS inside the Vite worker bundle and on a large file
    - Create `e2e/import-bundle.spec.ts`: import `findings-tour.xlsx` through the built Import_Worker and assert the model matches the Node result of task 13.10; then import a generated workbook near 10 MiB (built at test time, never stored in the repo) and assert it imports within the 30 second limit. The timing covers the two inflate passes (`CFB.read` of the entries, then the SheetJS parse) and the restore passes that read the worksheet entries. Print the measured time and memory. Do not state any threshold the run did not measure. Also time the engine build of a dense sheet near the 2 000 000 slot limit under the threshold address mapping policy (design step 4), because dense-sheet speed under that policy was not measured.
    - Do not report this as passing until it has run in the image of task 2. The ESM build of SheetJS in a Vite worker bundle and the 10 MiB cost were not checked when the design was written.
    - _Requirements: 3.3, 3.5, 3.10, 5.2_

- [ ] 26. Checkpoint - Browser tests
  - Rebuild the image if needed, then run `docker compose run --rm dev npm run build` and `docker compose run --rm dev npm run test:e2e`. Report which browser specs ran and which did not.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 27. Documentation updates
  - [ ] 27.1 Update the README
    - Add to `README.md`: the sample workbooks are invented test material and not real users' sheets (and do not use the SEC filing case); how to regenerate them (`docker compose run --rm dev node scripts/make-samples.ts`); how to run the checks and the browser tests in the container; that SheetJS comes from the CDN tarball with its integrity hash in `package-lock.json`, so installs need `cdn.sheetjs.com` reachable; that cell values stay in the browser. Keep the existing SEC disclaimer text. No em or en dashes.
    - _Requirements: 2.2, 15.1_

  - [ ] 27.2 Update the steering files for the new app code
    - Update `.kiro/steering/tech.md` (current state: app code now exists, the gate runs the app checks, Playwright is in the dev image) and `.kiro/steering/structure.md` (the `src/` layout, `e2e/`, `scripts/`, `public/samples/`). Do not add `.kiro` to `.gitignore`.
    - _Requirements: 15.4_

- [ ] 28. Final checkpoint - Whole feature
  - Run `typecheck`, `lint`, `test`, `build` and `test:e2e` in the container, and `bash local-ci/gate.test.sh` on the Mac. Property tests also run in the Kiro IDE. Report what ran, what did not, and the limits listed in the design's Verification log. The gate itself (`bash local-ci/gate.sh quick`) is run by the owner on the clean committed head.
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- All tasks are required. There are no optional tasks in this plan.
- Each requirement criterion is referenced by at least one task, and each of the 36 properties in the design has its own test task. Property to task: 1 is 5.2, 2 is 13.6, 3 is 8.2, 4 is 17.6, 5 is 15.4, 6 is 13.7, 7 is 15.5, 8 is 15.6, 9 to 13 are 17.7 to 17.11, 14 is 17.2, 15 is 17.12, 16 is 9.8, 17 is 9.6, 18 is 17.13, 19 is 17.14, 20 is 7.4, 21 is 7.2, 22 is 7.6, 23 is 17.15, 24 is 13.4, 25 is 13.9, 26 is 20.9, 27 is 20.2, 28 is 21.2, 29 is 22.5, 30 is 17.3, 31 is 17.16, 32 is 20.4, 33 is 9.2, 34 is 9.4, 35 is 20.7 and 36 is 20.11.
- Property-based tests run in the Kiro IDE only for Kiro's own runs. The same tests run in the container for the gate.
- Browser tests need the image of task 2. They are not claimed as passing until they run.
- The design's release check on the first Netlify deploy (`curl -sI` of the page and the worker script) is a deployment step for the owner and is not a task here.
- Coverage of 6.3, 7.9 and 13.6: 6.3 is in tasks 15.3 and 15.6 (Property 8 and the override example). 7.9 is in tasks 11.1, 17.4, 17.5, 18.1, 20.1, 20.2 (Property 27 and the restore failure example) and 20.10. 13.6 is in tasks 20.1, 20.2, 20.10, 20.13 and 24.2. Sub-task 20.13 is new and unchecked because task 5.5, which holds `describeEngineFailure`, is already checked and was left unchanged.
- Small additions that the design does not list by name: `src/engine/engineFault.ts`, `src/worker/importHost.ts`, `src/model/findingsView.ts`, `src/security/cspPlugin.ts`, helper modules under `src/engine/analyze/`, `src/engine/formula/ownReasons.ts` and `src/testing/`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.1"] },
    { "id": 2, "tasks": ["1.4", "2.2"] },
    { "id": 3, "tasks": ["2.3"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1", "5.1", "5.3", "5.4"] },
    { "id": 6, "tasks": ["4.2", "4.3", "5.2", "5.5", "5.6"] },
    { "id": 7, "tasks": ["6"] },
    { "id": 8, "tasks": ["7.1", "7.3", "8.1", "9.5"] },
    { "id": 9, "tasks": ["7.2", "7.4", "7.5", "8.2", "8.3", "9.1", "9.6"] },
    { "id": 10, "tasks": ["7.6", "9.2", "9.3"] },
    { "id": 11, "tasks": ["9.4", "9.7"] },
    { "id": 12, "tasks": ["9.8"] },
    { "id": 13, "tasks": ["10"] },
    { "id": 14, "tasks": ["11.1", "12.1", "13.1", "13.2", "13.3", "13.5"] },
    { "id": 15, "tasks": ["11.2", "12.2", "13.4", "13.6", "13.7", "13.8"] },
    { "id": 16, "tasks": ["13.9", "13.10", "13.11"] },
    { "id": 17, "tasks": ["14"] },
    { "id": 18, "tasks": ["15.1", "15.2"] },
    { "id": 19, "tasks": ["15.3"] },
    { "id": 20, "tasks": ["15.4", "15.5", "15.6", "16.1"] },
    { "id": 21, "tasks": ["16.3"] },
    { "id": 22, "tasks": ["16.2", "17.1"] },
    { "id": 23, "tasks": ["16.4"] },
    { "id": 24, "tasks": ["17.4"] },
    { "id": 25, "tasks": ["17.5"] },
    { "id": 26, "tasks": ["17.2", "17.3", "17.6", "17.7", "17.8", "17.9", "17.10", "17.11", "17.12", "17.13", "17.14", "17.15", "17.16", "17.17", "18.1"] },
    { "id": 27, "tasks": ["18.2"] },
    { "id": 28, "tasks": ["19"] },
    { "id": 29, "tasks": ["20.1", "20.5", "21.1", "22.1"] },
    { "id": 30, "tasks": ["20.2", "20.3", "20.6", "20.8", "21.2", "22.2"] },
    { "id": 31, "tasks": ["20.4", "20.7", "20.9", "20.10"] },
    { "id": 32, "tasks": ["20.11", "20.13", "22.3", "22.4", "22.5"] },
    { "id": 33, "tasks": ["20.12"] },
    { "id": 34, "tasks": ["23"] },
    { "id": 35, "tasks": ["24.1", "24.2"] },
    { "id": 36, "tasks": ["24.3"] },
    { "id": 37, "tasks": ["25.1"] },
    { "id": 38, "tasks": ["25.2", "25.3", "25.4", "25.5", "25.6"] },
    { "id": 39, "tasks": ["26"] },
    { "id": 40, "tasks": ["27.1", "27.2"] },
    { "id": 41, "tasks": ["28"] }
  ]
}
```
