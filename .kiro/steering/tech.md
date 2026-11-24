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
- Agents: `coldspot` (main; two shell rules: allow `docker compose run --rm dev *`, deny everything else, so no host command runs, read-only ones and redirects like `cat > file` included) and `reviewer` (read only, returns `VERDICT: PASS` or `VERDICT: NEEDS_CHANGES`). The hook blocks host git, so the reviewer reads files with the file tools and cannot run `git diff`.
- **How Kiro runs commands.** Write each shell command as `docker compose run --rm dev <plain words>` and nothing else: plain words only, no pipes, redirects, `;`, `&&`, double quotes or `$`, quote any `NAME=value` word as `'NAME=value'`, and one command per call. Anything complex goes inside `bash -c '...'` or `sh -c '...'` with single quotes. When the exit code decides success, keep it: run the plain `docker compose run --rm dev npm test`, or put `set -o pipefail;` first when you pipe, for example `docker compose run --rm dev bash -c 'set -o pipefail; npm test 2>&1 | tail -n 30'`. A bare `sh -c 'npm test 2>&1 | tail -n 30'` returns the exit code of `tail`, so a failed test run looks passed. Use the file tools to read and write files. A blocked command is logged in `local/guard-blocks.log` as its first word and a short hash only, never the text.
- Hook definitions are the four `.kiro/hooks/*.json` files, made by the owner in the Hook editor and committed. Each runs a script in `.kiro/hooks/scripts/` (bash 3.2, run on the Mac; `guard-shell.sh` uses jq when present). `.kiro/hooks/README.md` lists them:
  - `guard-host-shell.json` runs `guard-shell.sh`: Pre Tool Use on shell. The narrow form: a command passes only when it is exactly `docker compose run --rm dev` followed by one or more words separated by spaces. Each word is plain characters (`A-Za-z0-9_-./:=,+@%`) and single-quoted runs `'...'` whose content has no `'`, so `--grep='a b'` passes. A word may not start with an unquoted `=` (zsh replaces `=word` with a command path; zsh drops empty quotes first, so `''=sh` is blocked), but `'=sh'`, `'='sh` and `'A=b'` pass. A word may not start with an unquoted `NAME=` (a shell identifier then `=`): under bash's `set -k` it would become an environment variable for `docker` (`PATH=`, `DOCKER_HOST=`, `COMPOSE_FILE=`), so quote it (`'NAME=value'`); `--reporter=verbose` and `a.b=c` pass. `#`, `\`, `"`, `$`, backticks, `;`, `&`, `|`, `<`, `>`, parentheses, braces, brackets, `*`, `?`, `~`, `!`, `^` and tabs are blocked outside single quotes. A newline, carriage return or NUL anywhere blocks, as do an unclosed quote, nothing after `dev`, and anything before `docker`. Trailing spaces are trimmed; leading spaces and tabs block, because the command must start exactly with `docker`. No character the host shell (bash 3.2 or zsh) treats as syntax can appear outside single quotes, so there is no comment, quote, redirect or substitution handling left. The hook reads its input with jq (one top-level object, a string at `tool_input.command`, jq's exit status checked) or, without jq, a small bash JSON reader that blocks any backslash, any trailing comma, and a `command` key that is not directly inside `tool_input`; both block a NUL byte, and both block when the text `"command"` or `"tool_input"` appears more than once (jq also counts both keys as jq reads them, so an escaped spelling such as `"\u0063ommand"` next to `"command"` blocks). Every block is appended to `local/guard-blocks.log` (git-ignored, `COLDSPOT_GUARD_LOG` overrides the path) as one line of four tab-separated fields: UTC time, the block reason, the command's first word (1 to 32 characters from `A-Za-z0-9_./-`, else `(other)`, or `(unreadable)` when the input could not be read) and the first 12 hex characters of the SHA-256 of the command (`nohash` if no hash tool works). The command text is never written (`docs/decisions.md`, 2026-11-24); the hash only groups repeats and a short, guessable command could be recovered from it by guessing. Logging never changes the result: nothing is logged through a symlink at the log path or its folder (a symlink higher up is resolved once), the log is opened once and written only if it is a regular file that is the path's own file (same inode number from `ls -i`, because `-ef` is always false on macOS), the write has a deadline of about 2 seconds so a FIFO cannot hang the hook (the worker has no child process while it can block, and nothing is logged if `sleep` or `ls` is missing), and a log over 1 MiB is renamed to `guard-blocks.log.1` first (skipped if that is a symlink or not a regular file); a path swapped between the checks and the open can still be followed by the open. Limits: it is a text check, not a shell parser, and does not look into aliases or functions; anything inside the container, including everything inside `sh -c '...'`, is not checked; an agent that edits `compose.yaml` could add a host mount; it is a Kiro hook, so another tool is not covered; it applies to every agent and chat here, on purpose (`docs/decisions.md`, 2026-11-23), so the reviewer sub-agent and IDE chats cannot run host git commands such as `git diff`; normal commands with a pipe, a redirect or double quotes are blocked until put inside `sh -c '...'`; the no-jq reader also blocks a command that needs a JSON backslash (a `"` or `\` inside single quotes), which jq allows; Pre Task Execution hooks warn but do not block.
  - `engine-tests-after-edits.json` runs `engine-tests.sh`: Post Tool Use on write. Runs `npm test -- --passWithNoTests src/engine` in the container, and passes when there are no engine test files.
  - `app-checks-after-task.json` runs `check-app.sh`: Post Task Execution. Typecheck, lint, tests in the container.
  - `no-tasks-on-main.json` runs `block-main.sh`: Pre Task Execution. Tells the agent to stop when a spec task starts on `main` or a detached head. Kiro blocks only Pre Tool Use and Prompt Submit hooks on a non-zero exit, so this one warns and does not block.
- `scripts/test-hooks.sh` feeds sample payloads to the four scripts, runs every case in `scripts/guard-cases.tsv` through the guard on both readers (`scripts/guard-run.sh`), and checks their exit codes. It runs in the container and in the gate. Where the container has no jq, only the no-jq reader runs. `bash scripts/guard-ai-eval.sh` is the owner's on-demand AI eval (Codex), not part of the gate.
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
