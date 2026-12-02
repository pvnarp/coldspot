# Structure

| Path | Purpose |
| --- | --- |
| `AGENTS.md` | Rules for every agent. Read first. |
| `CLAUDE.md` | Imports `AGENTS.md`. Claude Code reviews and researches; Kiro CLI runs git, the gate and pull requests (2026-11-30). It never edits `.kiro/specs`. |
| `README.md` | Overview, setup, source disclaimers (SEC filing), license. |
| `docs/` | `rules.md` (contest rules, compliance checklist), `decisions.md` (owner decisions, newest first, with date and the owner's words; add new decisions here), `research.md` (prior art, outside reviews, the hero bug, open checks). |
| `local-ci/` | `gate.sh` project gate, its test and `README.md`. |
| `.githooks/` | `commit-msg` hook that refuses tool signatures and dashes. |
| `.github/` | Pull request template. |
| `.kiro/` | Kiro specs, steering, agents and hooks. Always committed. |
| `.kiro/specs/` | `workbook-import-formula-runner` (spec 1) and `rules-check` (spec 2), each with requirements, design and tasks. |
| `.kiro/agents/` | `coldspot.json` (builds: code, tests, specs, docs, review fixes, the container suite), `shipper.json` (ships: git, gh, the gate, pull requests, Linear) and `reviewer.json` (read-only sub-agent). |
| `.kiro/hooks/` | The four hook definitions made in the Hook editor: `guard-host-shell.json`, `engine-tests-after-edits.json`, `app-checks-after-task.json`, `no-tasks-on-main.json`. Their bash scripts are in `.kiro/hooks/scripts/`. |
| `scripts/` | `test-hooks.sh` and the guard cases it runs, `guard-ai-eval.sh`, `check-lockfile-integrity.sh`, `mcp-playwright.sh`, and `make-samples.ts` with its `samples/` folder. |
| `powers/` | `coldspot-ghost-check`, a Kiro power whose skill checks a ghost in the browser. |
| `public/samples/` | The six invented sample workbooks (.xlsx) the app offers. |
| `e2e/` | Playwright tests (Chromium only), with the test server and harness. Spec 1 group 25 added most of the spec files; task 2.2 added the smoke test. Spec 2 browser tests are not built. |
| `src/` | The app. See the next table. |
| `.kiroignore` | Keeps `local/`, env files, keys and build output away from Kiro. |
| `local/` | Git-ignored private notes and scratch. Do not commit or cite as public. |

Config files (`vite.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `eslint.config.js`, `tsconfig.json`, `compose.yaml`) sit at the repo root. Tests sit next to the code they test.

## `src/` folders

| Folder | Purpose |
| --- | --- |
| `src/app` | React UI: drop zone, sample list, workbook summary, findings panel, rules panel and rule editor. |
| `src/client` | Main-thread clients for the two workers and the workbook service. |
| `src/config` | Tests that pin `package.json`, the lockfile, the ESLint config and the Playwright version. |
| `src/engine` | Formula engine over HyperFormula: load, scenario runs, analysis (`analyze`, `formula`, `graph`, `lookup`). No DOM or React imports. Worker messages are plain data. |
| `src/import` | .xlsx import over SheetJS: package checks, shared formulas, array covers, the workbook model. |
| `src/log` | `safeLog`, which records only an error category and code. |
| `src/model` | Plain data types and helpers: workbook, addresses, findings, rejections, results. |
| `src/net` | Fetch of the bundled sample workbooks. |
| `src/rules` | The rules check: rule types, addresses, number display, rule sentences, binding validation, probe generation, comparison, narrowing, the check of one rule, state, result views, bundled sample rules. |
| `src/samples` | The sample manifest. |
| `src/security` | Content Security Policy, its Vite plugin, and source and import scans. |
| `src/testing` | Shared test helpers: generators, fakes, a reference evaluator, an in-process engine port. |
| `src/worker` | Import and engine worker entry points, protocol, network lockdown. |

## Conventions
- Kiro (IDE and CLI) writes all spec text, steering, hooks and custom agents. Kiro CLI builds every spec task. Planning and bug causes live in Kiro specs (`.kiro/specs/`), not chat.
- Kiro CLI runs git, the gate and pull requests through the `shipper` agent, and the `coldspot` agent writes code and review fixes and runs the container suite. Neither agent does the other's job. Claude Code and Codex review and report; they do not commit, push or open pull requests, and Claude Code never edits `.kiro/specs` (`docs/decisions.md`, "2026-11-30: Kiro CLI runs the PR flow", which supersedes the "2026-11-25: Claude Code writes review fixes" split; the spec 2 standing go-ahead entry is unchanged, and Kiro writes any spec text). The hard stops in that go-ahead entry still apply: spend, a new dependency, anything installed on the host, a force push or history rewrite, a main commit that is not Verified, and a secret anywhere.
- Never add `.kiro` or anything under it to `.gitignore`. That can disqualify the entry (the gate checks it).
- Agents: `coldspot` builds: code, tests, specs, docs and review fixes, and the container suite. `shipper` ships: git, gh, the gate, pull requests and Linear, and writes no code. `reviewer` is read only and is configured as a sub-agent for review after each spec task and before a pull request.
- Host denies for built-in agents live in the owner's Kiro user permissions, outside the repo.
- Open work is tracked in the Linear project "Coldspot (Kiroween 2026)".

## `src/rules/` layout (spec 2)
Design: `.kiro/specs/rules-check/design.md`, section with the `src/rules/` tree. `src/rules` has no DOM or React imports. Only `wiring/` imports spec 1's client error classes.
- `types.ts`, `cellIndex.ts`: rule types and constants, and the cell index.
- `address/`, `binding/`, `sentence/`, `number/`: range expansion, binding validation, rule sentences, number display.
- `probe/`, `compare/`, `narrow/`: probe generation, comparison, narrowing to the smallest breaking input found among the scenarios tried.
- `check/`, `state/`, `view/`: the check of one rule and of all rules, the rules state, result views.
- `bundled/`, `wiring/`: bundled sample rules, and the adapter to the engine client plus the injected clock.
- The rules UI is in `src/app/` (`RulesPanel.tsx`, `RuleEditor.tsx`, `RuleResultView.tsx`, `useRules.ts`).

## Sample workbooks
- `public/samples/` holds six invented workbooks. The four added by spec 2 are `commission-ai-built`, `commission-correct`, `planted-more-sales-less-pay` and `planted-clean`. See `src/samples/manifest.ts` for the descriptions.
