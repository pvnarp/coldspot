# Kiro hooks

Each `.kiro/hooks/*.json` file runs one script from `scripts/`.

- `guard-host-shell.json` runs `guard-shell.sh` before every shell command. A command passes only as `docker compose run --rm dev <plain words>`: words of `A-Za-z0-9_-./:=,+@%` and single-quoted runs, no newline, and no word that starts with an unquoted `=` (zsh replaces it with a command path). Anything complex goes inside `sh -c '...'`. The guard is deterministic and has no AI in it.
- `engine-tests-after-edits.json` runs `engine-tests.sh` after a write. It runs the engine tests in the container and passes when there are none.
- `app-checks-after-task.json` runs `check-app.sh` after a spec task. It runs typecheck, lint and tests in the container.
- `no-tasks-on-main.json` runs `block-main.sh` before a spec task. It warns when the branch is `main` or a detached head. It does not block.

Block log: every command the guard blocks is appended to `local/guard-blocks.log` (git-ignored; `COLDSPOT_GUARD_LOG` overrides the path) with a UTC time, the reason and the command. Secrets are redacted (`-p` and `--password` values, `-u user:pass`, `Authorization:` values, `user:pass@` in a URL, `_authToken=`, JSON keys such as `"password"`, and token, key and Bearer values). Nothing is logged through a symlink or to a FIFO or other special file, and a log over 1 MiB moves to `guard-blocks.log.1`. Read it to see what Kiro tried.

A command must start exactly with `docker`: trailing spaces are trimmed, leading spaces and tabs block.

When the exit code decides success, keep it: run `docker compose run --rm dev npm test`, or `docker compose run --rm dev bash -c 'set -o pipefail; npm test 2>&1 | tail -n 30'`. A plain `sh -c '... | tail'` returns the exit code of `tail`.

Rule: every new bypass or false block becomes a case in `scripts/guard-cases.tsv` before its fix. `scripts/test-hooks.sh` runs that file through the guard on both readers, and the gate runs `scripts/test-hooks.sh`. A malformed case row fails that run.

Eval loop: `bash scripts/guard-ai-eval.sh` (owner, on the Mac, needs Codex) asks Codex for new candidates and appends each disagreement to the git-ignored `scripts/guard-cases-pending.tsv` as `untriaged`, with Codex's claim (`codex_expected`) beside the guard's answer (`guard_actual`). Claude Code, the reviewing session, then marks each entry `real` (a real miss) or `by-design` with a one-line `triage_reason`. In a fix batch Kiro writes a case only from a `real` entry, fixes the guard, then deletes that entry. `by-design` entries stay in the file so the eval does not suggest them again. The gate, `scripts/test-hooks.sh` and the hooks never read the pending file or call Codex.
