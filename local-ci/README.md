# Project gate

Run before every merge to main, from the repo root, on a clean tree:

    bash local-ci/gate.sh quick

It checks the committed HEAD only (a `git archive` snapshot, so ignored and untracked files never count) and exits 0 when every check passes.

## Checks

1. **dashes**: no em dash or en dash in any tracked text file.
2. **secrets**: no private key header or common API key shape (AWS, GitHub, Google, Slack, `sk-` style) in any tracked file, and no tracked `.env` file (`.env.example` is allowed) or key container (`.pem`, `.key`, `.p12`, `.pfx`, `.jks`, `.keystore`).
3. **commits**: every commit reachable from HEAD has the owner's noreply address as author and passes `.githooks/commit-msg` (no Co-authored-by or tool signature lines, no dashes).
4. **kiro**: `.gitignore` does not ignore `.kiro` or any path under it. The contest disqualifies an entry that does.
5. **hooks**: runs `scripts/test-hooks.sh` in the dev container (`docker compose run --rm -T dev bash scripts/test-hooks.sh`). It feeds sample payloads to the four hook scripts and checks their exit codes. Needs Docker running.
6. **app**: placeholder. Passes while the repo has no `package.json` or `src/`. It fails as soon as either is committed, until typecheck, lint and tests replace `check_app`.

## Behavior

- A dirty tree (including untracked files), a bad argument or a missing HEAD is refused with exit 2 and writes no record.
- Every other run writes exactly one JSON record (pass or fail) to `~/.cache/coldspot-gate/records`, or to the folder named by `COLDSPOT_GATE_RECORDS`. Fields: `tool`, `args`, `commit`, `tree` (the HEAD tree hash), `startMs`, `endMs`, `exitCode`, `checks`.
- Needs bash, git, grep, tar and jq, plus Docker for the hooks check.
- The secrets scan is pattern based and does not prove a tree is free of secrets.
- The commit-msg hook runs at commit time only after `git config core.hooksPath .githooks` in each clone. The commits check catches what a clone without it let through.
