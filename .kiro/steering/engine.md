---
inclusion: auto
name: engine
description: Formula engine and workbook import facts. Use when writing or testing code under src/engine or the workbook importer.
---

# Engine facts

The engine (`src/engine`), importer (`src/import`), workers (`src/worker`) and clients (`src/client`) are built (spec 1, groups 5 to 24 ticked). The rules check (`src/rules`) calls the engine through `src/rules/wiring/enginePort.ts`. Each fact names the test that pins it. A fact with no test is marked planned.

- Formula engine: HyperFormula 3.5.0, `GPL-3.0-only`, `licenseKey: 'gpl-v3'`. Only `src/engine/hyperformulaAdapter.ts` imports the library. The config is `src/engine/config.ts`, pinned by `src/engine/engineFoundation.test.ts`. Library behavior is recorded in `src/engine/hyperformulaFacts.test.ts`. Source: `docs/decisions.md`, "2026-11-13: license and source disclaimers".
- A formula that calls OFFSET and uses a sheet-scoped name is deferred at load. Pinned by `src/engine/loadWorkbook.test.ts` and `src/engine/hyperformulaFacts.test.ts`. Source: `docs/decisions.md`, "2026-11-25" entry on sheet-scoped names with OFFSET.
- HyperFormula 3.5.0 reads a cell reference in an OFFSET argument as a parsing error, so those cells carry the unreadable-formula mark. Source: `docs/decisions.md`, "2026-11-22: spec review answers", Lookup tables (9.12). Planned: no test found that pins this exact case.
- Lookup tables: a table argument that contains an INDEX or OFFSET call anywhere is marked, and so is a defined name whose definition chain ends in such a call. Every OFFSET table stays marked, because the shape reader does not evaluate formulas. Pinned by `src/engine/formula/tableShape.test.ts` and `tableShape.property.test.ts`. Source: same decisions entry, 9.12.
- Workbook import: SheetJS 0.20.3 from the SheetJS CDN tarball, not npm 0.18.5. The integrity hash is in `package-lock.json`, checked by `src/config/lockfile.test.ts` and `scripts/check-lockfile-integrity.sh`. The tarball is not vendored. `src/import/sheetjsBuild.test.ts` pins how the build reads the sample workbooks. Source: `docs/decisions.md`, "2026-11-21: SheetJS build and hosting".
- Both workers disable fetch, XMLHttpRequest, WebSocket, EventSource and importScripts at startup (`src/worker/lockdown.ts`, pinned by `src/worker/lockdown.test.ts` and `lockdown.import.test.ts`). The console records only an error category and code (`src/log/safeLog.ts`, pinned by `safeLog.test.ts`). The real-browser lockdown test (spec 1, task 25.4) is not written. Source: `docs/decisions.md`, "2026-11-22: spec review answers", Worker lockdown (5.6, 16.5 and 16.8).
- Every node, npm or test command runs as `docker compose run --rm dev <command>`. Source: `docs/decisions.md`, "2026-11-20: sandboxed dev environment".
