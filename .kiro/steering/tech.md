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
- Dev server (the owner runs this in a terminal; Kiro cannot run it, because the guard blocks `--service-ports` before `dev` and options after `dev` go to the container): `docker compose run --rm --service-ports dev npm run dev -- --host` (port 5173, published on 127.0.0.1 only)
- Enable git hooks once per clone: `git config core.hooksPath .githooks`
- Gate (run on a clean, committed head before landing on main): `bash local-ci/gate.sh quick`
  - Exit 0 pass, 1 check failed, 2 refused (dirty tree, bad argument, no HEAD), 130 or 143 interrupted (a record marked `interrupted` is still written).
  - Checks: dashes, secrets, commits, kiro, hooks, app. The hooks check runs `scripts/test-hooks.sh` in the container. The app check also runs in the container. Both need Docker.
- Hook tests: `docker compose run --rm dev bash scripts/test-hooks.sh`

## Agents, hooks and ignore file
- Agents: `coldspot` (main; two shell rules: allow `docker compose run --rm dev *`, deny everything else, so no host command runs, read-only ones and redirects like `cat > file` included) and `reviewer` (read only, git commands only, returns `VERDICT: PASS` or `VERDICT: NEEDS_CHANGES`).
- Hook definitions are the four `.kiro/hooks/*.json` files, made by the owner in the Hook editor and committed. Each runs a script in `.kiro/hooks/scripts/` (bash 3.2, run on the Mac; `guard-shell.sh` uses jq when present):
  - `guard-host-shell.json` runs `guard-shell.sh`: Pre Tool Use on shell. Allowlist: a command passes only when every segment (split on `;` and `&` and `|`, newlines and carriage returns outside quotes and comments) starts with `docker compose run --rm dev ` followed by a command. All host commands are blocked, read-only ones and git included, as is a pipe into a host command. It follows bash quoting: `#` starts a comment only at the start of a word and the comment is ignored up to the newline, `$'...'` is its own quote where a backslash escapes the next character, and a backslash-newline pair is removed before checking (except inside single quotes and `$'...'`). It blocks host redirects outside quotes (except `>/dev/null`, `2>/dev/null`, `&>/dev/null`, `</dev/null` and descriptor copies like `2>&1`, each followed by a space, tab, newline, `;`, `&`, `|` or the end, never a carriage return), `$(` and backticks outside single quotes and `$'...'` (so inside double quotes too), `<(` and `>(` outside all quotes, any `${...}` that contains `@`, a quote, a backslash, `$`, a parenthesis, a brace or `!` (or has no closing brace), a command that ends inside an open quote, and a leading `VAR=value` or wrapper such as `env` or `sudo`. It reads the hook input with jq (and blocks when jq fails or gives no string command) or, without jq, a bash reader that requires one complete object with a single `command` key directly inside `tool_input`; both block when the text `"command"` or `"tool_input"` appears more than once, and plain text input is blocked. Limits: it is a text check, not a shell parser, and does not look into aliases or functions; anything inside the container is not checked; an agent that edits `compose.yaml` could add a host mount; it is a Kiro hook, so another tool is not covered; it applies to every agent and chat here, on purpose (`docs/decisions.md`, 2026-11-23), so the reviewer sub-agent and IDE chats cannot run host git commands such as `git diff` and read files with the file tools instead; the bash reader is not a full JSON validator; Pre Task Execution hooks warn but do not block.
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
