# Tech

## Current state
The repo holds a Vite, React and TypeScript scaffold (`package.json`, `src/`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, `tsconfig.json`), docs, the Kiro agents and hooks, a git hook, the gate and its tests. The gate runs the app checks (npm ci, typecheck, lint, test, build) in the container. It needs bash, git, grep, tar, jq and Docker.

## Planned stack (from `docs/decisions.md`; confirm against `package.json`). Group 1 of workbook import and formula runner is built (the Vite, React and TypeScript scaffold and the gate's app check). There is no engine or import code yet.
- TypeScript 7.0.2, React 19.3.1, Vite 8.3.8
- HyperFormula 3.5.0 as the formula engine (`GPL-3.0-only`, set `licenseKey: 'gpl-v3'`)
- SheetJS 0.20.3 from the SheetJS CDN tarball, pinned with its integrity hash in `package-lock.json` and installed in the dev container, for .xlsx import (not the npm 0.18.5 copy)
- Netlify hosting, with the Content Security Policy sent through a `_headers` file
- Playwright with Chromium in the dev image for browser tests (planned, not built yet)
- App `package.json` license: `GPL-3.0-only`
- Property-based tests (Kiro runs these only in the IDE)

## Rules
- **Every node, npm or test command runs as `docker compose run --rm dev <command>`** (OrbStack, `compose.yaml`, service `dev`). Never run node, npm, npx or tests on the Mac, and never install anything on the Mac. `node_modules` lives in a named volume. Pin exact versions.
- Secrets are never committed. Read them at runtime. `.env.example` lists names with fake values. MCP config (`.kiro/settings/mcp.json`) names environment variables only.
- Every non-trivial change has tests. Never edit or delete a test to make it pass; stop and say why it looks wrong.
- When the first app code lands, wire typecheck, lint and tests into `check_app` in `local-ci/gate.sh` in the same change. The gate fails once `package.json` or `src/` is committed until that is done.

## Commands
- Dev server: `docker compose run --rm --service-ports dev npm run dev -- --host` (port 5173, published on 127.0.0.1 only)
- Enable git hooks once per clone: `git config core.hooksPath .githooks`
- Gate (run on a clean, committed head before landing on main): `bash local-ci/gate.sh quick`
  - Exit 0 pass, 1 check failed, 2 refused (dirty tree, bad argument, no HEAD), 130 or 143 interrupted (a record marked `interrupted` is still written).
  - Checks: dashes, secrets, commits, kiro, hooks, app. The hooks check runs `scripts/test-hooks.sh` in the container. The app check also runs in the container. Both need Docker.
- Hook tests: `docker compose run --rm dev bash scripts/test-hooks.sh`

## Agents, hooks and ignore file
- Agents: `coldspot` (main, shell rules deny host node, python, pip, sed, awk and grep) and `reviewer` (read only, git commands only, returns `VERDICT: PASS` or `VERDICT: NEEDS_CHANGES`).
- Hook definitions are the four `.kiro/hooks/*.json` files, made by the owner in the Hook editor and committed. Each runs a script in `.kiro/hooks/scripts/` (bash 3.2, run on the Mac; `guard-shell.sh` uses jq when present):
  - `guard-host-shell.json` runs `guard-shell.sh`: Pre Tool Use on shell. Blocks host tooling and bad commit text. It splits on `;` and `&` and `|` and newlines outside quotes and checks every segment. A segment that starts with `docker compose run --rm dev` is allowed; any other segment is checked, and the commit check scans the whole command text when any segment is a git commit. Limits: it does not look inside `$(...)`, `<(...)` or backticks, or into aliases or functions; case patterns are not parsed; interpreters not on the blocklist are not checked; scripts run inside the container are not checked; any docker command passes the guard, and an agent that edits `compose.yaml` could add a host mount, so `coldspot.json` asks before docker commands other than `docker compose run --rm dev`; Pre Task Execution hooks warn but do not block.
  - `engine-tests-after-edits.json` runs `engine-tests.sh`: Post Tool Use on write. Runs `npm test -- --passWithNoTests src/engine` in the container, and passes when there are no engine test files.
  - `app-checks-after-task.json` runs `check-app.sh`: Post Task Execution. Typecheck, lint, tests in the container.
  - `no-tasks-on-main.json` runs `block-main.sh`: Pre Task Execution. Tells the agent to stop when a spec task starts on `main` or a detached head. Kiro blocks only Pre Tool Use and Prompt Submit hooks on a non-zero exit, so this one warns and does not block.
- `scripts/test-hooks.sh` feeds sample payloads to the four scripts and checks their exit codes. It runs in the container and in the gate.
- `.kiroignore` hides `local/`, env files, keys and build output from Kiro.
- Host denies for built-in agents live in the owner's Kiro user permissions, outside the repo.

## Style
- No em dashes or en dashes anywhere (code, docs, commits). The gate enforces this.
- Never claim something ran, passed or was verified unless it did. State the limits of a result.

## Git
- One Linear issue, one branch, one pull request, merged before the next starts.
- Stage by explicit path. Never force push. Never use Kiro's "Run all" tasks.
- Commits are authored as Pavan Aripakula, `36963345+pvnarp@users.noreply.github.com`.
- Subject: imperative, about 50 characters, ends with the Linear id, e.g. `Add the formula engine wrapper (IAC-514)`.
- No Co-authored-by, "Generated with" or other tool trailers (`.githooks/commit-msg` refuses them).
- No employer, customer or colleague names, internal URLs or private data in files, commits, branches or PRs.
