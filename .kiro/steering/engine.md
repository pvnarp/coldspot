---
inclusion: auto
name: engine
description: Formula engine and workbook import facts. Use when writing or testing code under src/engine or the workbook importer.
---

# Engine facts

Each fact cites its source. Only the app scaffold exists (tasks 1.1 to 1.4): no engine or import code yet, so none of this has been run or tested. Treat every item as planned until a test proves it.

- Formula engine: HyperFormula 3.5.0, licensed `GPL-3.0-only`, with `licenseKey: 'gpl-v3'`. Source: `docs/decisions.md`, "2026-11-13: license and source disclaimers".
- HyperFormula 3.5.0 reads a cell reference in an OFFSET argument as a parsing error, so those cells carry the unreadable-formula mark. Source: `docs/decisions.md`, "2026-11-22: spec review answers", Lookup tables (9.12). Planned and untested.
- Lookup tables: a table argument that contains an INDEX or OFFSET call anywhere is marked. A defined name whose definition contains an INDEX or OFFSET call, used as a lookup table, is marked. Every OFFSET table stays marked, because the shape reader does not evaluate formulas. Source: same entry, 9.12. Planned and untested.
- Workbook import: SheetJS 0.20.3 from the SheetJS CDN tarball, not npm 0.18.5. The integrity hash goes in `package-lock.json` when the tarball is first installed in the dev container. The tarball is not vendored. Source: `docs/decisions.md`, "2026-11-21: SheetJS build and hosting". The version 0.20.3 comes from the SheetJS docs as read on 2026-11-21 and is unconfirmed until installed.
- Both workers disable fetch, XMLHttpRequest, WebSocket, EventSource and importScripts at startup, and the console records only an error category and code. Source: `docs/decisions.md`, "2026-11-22: spec review answers", Worker lockdown (5.6, 16.5 and 16.8). Planned and untested.
- Every node, npm or test command runs as `docker compose run --rm dev <command>`. Source: `docs/decisions.md`, "2026-11-20: sandboxed dev environment".
