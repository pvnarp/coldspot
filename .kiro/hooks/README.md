# Kiro hooks

Each `.kiro/hooks/*.json` file runs one script from `scripts/`.

- `guard-host-shell.json` runs `guard-shell.sh` before every shell command. A command passes only as `docker compose run --rm dev <plain words>`: words of `A-Za-z0-9_-./:=,+@%` and single-quoted runs, no newline. Anything complex goes inside `sh -c '...'`. The guard is deterministic and has no AI in it.
- `engine-tests-after-edits.json` runs `engine-tests.sh` after a write. It runs the engine tests in the container and passes when there are none.
- `app-checks-after-task.json` runs `check-app.sh` after a spec task. It runs typecheck, lint and tests in the container.
- `no-tasks-on-main.json` runs `block-main.sh` before a spec task. It warns when the branch is `main` or a detached head. It does not block.

Block log: every command the guard blocks is appended to `local/guard-blocks.log` (git-ignored; `COLDSPOT_GUARD_LOG` overrides the path) with a UTC time, the reason and the command. Secrets are redacted. Read it to see what Kiro tried.

Rule: every new bypass or false block becomes a case in `scripts/guard-cases.tsv` before its fix. `scripts/test-hooks.sh` runs that file through the guard on both readers, and the gate runs `scripts/test-hooks.sh`. `bash scripts/guard-ai-eval.sh` (owner, on the Mac, needs Codex) asks Codex for new candidates and prints the ones worth adding and appends each to `scripts/guard-cases-pending.tsv` (not read by the gate or any hook). In the next fix batch, Kiro turns each pending entry into a labeled case, then fixes the guard, then deletes the entry.
