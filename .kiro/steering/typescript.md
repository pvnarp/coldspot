---
inclusion: fileMatch
fileMatchPattern: "src/**/*.{ts,tsx}"
---

# TypeScript standards

- Use strict TypeScript. Never use `any`.
- Engine code lives in `src/engine` . It has no DOM or React imports. `FormulaEngine` holds an active workbook, and scenario runs write input cells and restore them.
- The engine runs in a Web Worker, so keep its inputs and outputs plain, serializable data.
- Cell values never leave the browser. Do not send them to a server, a log or an analytics call.
- Name things in spreadsheet terms: workbook, sheet, cell, formula, rule.
- Keep modules small, with one job each.
- Give every exported function an explicit return type.
- Add no new dependency without a one line reason in the pull request.
- Install and run everything through `docker compose run --rm dev <command>`.
