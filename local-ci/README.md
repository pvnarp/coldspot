# Project gate

Before the gate and the merge, run the Kiro pre-merge review (spends Kiro credits, exit 0 means both verdicts are PASS):

    bash scripts/kiro-premerge-review.sh IAC-123 "rules-check 28.1"

It puts the commit log and the diff in both prompts, and the cited spec text in the requirements prompt, and refuses a prompt over 256 KiB (262144 bytes) rather than cut it. Prompts of about 51 KB worked on 2026-11-27; larger ones were not tried. A branch over the limit needs splitting, or a review by hand.

Run before every merge to main, from the repo root, on a clean tree:

    bash local-ci/gate.sh quick

It checks the committed HEAD only (a `git archive` snapshot, so ignored and untracked files never count) and exits 0 when every check passes.

## Checks

1. **dashes**: no em dash or en dash in any tracked text file.
2. **secrets**: no private key header or common API key shape (AWS, GitHub, Google, Slack, `sk-` style) in any tracked file, and no tracked `.env` file (`.env.example` is allowed) or key container (`.pem`, `.key`, `.p12`, `.pfx`, `.jks`, `.keystore`).
3. **commits**: every commit reachable from HEAD has the owner's noreply address as author and passes `.githooks/commit-msg` (no Co-authored-by or tool signature lines, no dashes).
4. **kiro**: `.gitignore` does not ignore `.kiro` or any path under it. The contest disqualifies an entry that does.
5. **hooks**: runs `scripts/test-hooks.sh` in the dev container (`docker compose run --rm -T dev bash scripts/test-hooks.sh`). It feeds sample payloads to the four hook scripts and checks their exit codes. Needs Docker running.
6. **app**: passes with "no app code yet" while the repo has no `package.json` or `src/`. Once either is committed, it runs `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e` (the Playwright smoke test) and `npm run build` in the dev container on the `git archive` snapshot. The dev image carries Chromium for the e2e step, so no separate e2e service is needed. A failure of the e2e step is named `test:e2e`. The command is `docker compose -p <unique name> --project-directory <snapshot> run --rm -T dev sh -c '...'`. The fresh project name gives a fresh `node_modules` volume, so each run installs from `package-lock.json`. Afterwards `docker compose ... down -v --rmi local --remove-orphans` removes the project's containers, volumes and built image. The exit codes of those steps decide pass or fail. The evidence adds the vitest `Tests` line (colour codes stripped), or "vitest summary not found" when there is none, which does not fail the run. A failure names the step that broke. When that step is `test` (vitest) or `test:e2e` (Playwright), the evidence also ends with `failing tests: ` and the names of the failed tests, after the existing last 8 lines of output. For `test` it keeps the lines that start with `FAIL ` and the case lines that start with a cross (`×`, `✗` or `✘`). For `test:e2e` it keeps the `✘` lines and the numbered `1) [chromium] ›` headers. After a `FAIL ` line or a numbered header it also keeps the next line that holds `Error` or `expected`. ANSI codes are stripped first, only the output of the failed step is read, repeats are dropped, and at most 20 lines are kept, then `(N more)`. The lines are joined with ` | ` so the evidence stays one JSON string. When no name is found it says `none found in the output`. Other failed steps get no names. The names depend on the reporters' default text output, so a reporter change can hide them; the last 8 lines stay as the fallback. If `down -v` fails, the app check fails and its evidence says "cleanup failed" and names the project. The project marker stays until `down` succeeds, and the exit cleanup retries once before it deletes the snapshot. That cleanup finishes before the record is written, so the record gets `cleanupError` when the retry also fails and omits it when the retry worked; the marker file is removed either way. If the marker file cannot be created, the app check fails before Compose starts, and its evidence says so. App code is detected from NUL-separated `git ls-files` output, so non-ASCII paths such as `src/café.ts` count. Needs Docker running, network access to the npm registry, and `cdn.sheetjs.com` reachable once SheetJS is installed from its tarball (task 4.1 of the workbook import spec). It fails, and does not pass, when Docker or Compose is missing.

## Behavior

- A dirty tree (including untracked files), a bad argument or a missing HEAD is refused with exit 2 and writes no record.
- Every other run writes exactly one JSON record (pass or fail) to `~/.cache/coldspot-gate/records`, or to the folder named by `COLDSPOT_GATE_RECORDS`. Fields: `tool`, `args`, `commit`, `tree` (the HEAD tree hash), `startMs`, `endMs`, `exitCode`, `interrupted`, `checks`, and `cleanupError` when the final cleanup failed.
- On INT or TERM (at any point after the run is accepted, including the setup and the snapshot) the gate removes its Compose project and snapshot, writes a record with `interrupted: true` and the checks finished so far, and exits 130 or 143. Bash runs the trap when the command it is waiting on returns, so a running container step finishes first. The handlers are disarmed just before the final cleanup and the normal record, so a late signal cannot add a second record.
- Needs bash, git, grep, tar, awk and jq, plus Docker with Compose for the hooks and app checks.
- To test the gate's control flow with a stub Docker, run `bash local-ci/gate.test.sh` from the repo root on the Mac. It needs bash, git and jq.
- The secrets scan is pattern based and does not prove a tree is free of secrets.
- The commit-msg hook runs at commit time only after `git config core.hooksPath .githooks` in each clone. The commits check catches what a clone without it let through.
