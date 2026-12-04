# Decisions

Owner decisions, newest first, with the date and the owner's words where they were recorded.
Research and the reasoning behind each live in the project's Notion page and Linear.

## 2026-12-03: Owner calls after task 24 (IAC-727, IAC-728)

Owner's words (Pavan), in the order given:

- "22.2: approved. Kiro changes the one existing test and removes the inline style in FindingsPanel, in its own PR with the normal flow (suite, Codex review, squash merge, Verified, Linear)."
- "IAC-727: Kiro fixes the gate so the names of failing tests show. This is the next PR after task 24."
- "IAC-728: handle after task 24, and only if a patched version of that dev-only package exists. If there is none, log it in Linear and leave it. Adding a new dependency is still a hard stop."
- "Properties 22 and 24: Pavan will run them himself in the Kiro IDE. Before that, confirm that tasks 17.3 and 22.3 have their property tests written and passing under npm test, and put the file names and test names at the top of the log."
- "The drafts behavior accepted in PR #98 stays as is."

IAC-727 is built in `local-ci/gate.sh`: when the app step `test` or `test:e2e` fails, the evidence
now also names the failing tests (see `local-ci/README.md`). The conductor confirmed on main 621a4b1
that 17.3 (Property 22, src/app/screens/honestText.property.test.tsx) and 22.3 (Property 24,
src/security/guidedDataStaysInBrowser.property.test.tsx) have their property tests written and
passing under npm test; the file and test names are in the run log.

## 2026-12-02: Add a shipper agent (IAC-715)

Owner's words: "The builder can't ship, the shipper can't build." Kiro CLI now has three custom
agents. The `coldspot` agent writes code, tests, specs and docs and runs commands only through the
dev container. The `reviewer` agent reads and runs only read-only git. The new `shipper` agent
(`.kiro/agents/shipper.json`) commits, runs the gate, pushes, opens and merges pull requests and
updates Linear, and writes only `.kiro-pr-body.tmp.md`. This narrows the 2026-11-30 entry below:
the PR flow no longer runs from the default agent, and the Codex review is run by the maintainer
in a plain terminal, outside every Kiro agent.

Why the split: an agent that can both change code and land it can ship work nobody reviewed. With
the split, a change reaches main only after one agent wrote it and another, which cannot edit it,
committed it, gated it and opened the pull request. When the gate or a review fails, the shipper
reports it and the coldspot agent makes the fix.

- **Allow list, not a deny list.** The first version allowed every git command and denied a few.
  The PR #88 Codex review showed git can still rewrite tracked files (`git checkout <ref> -- <path>`,
  `git restore`, `git stash pop`) and start other programs (`-c core.pager`, `--upload-pack`,
  `GIT_PAGER=`). A deny list has to name every such form and misses new ones. The shipper now
  allows only the exact git forms the PR flow uses, listed in AGENTS.md rule 5, plus `gh` and
  `bash local-ci/gate.sh quick`, and denies every other command. Named denies stay on top for the
  rewrite commands, the program-starting options, force, amend and no-verify forms, and any
  command with a redirect, pipe or chain. `src/config/agentPermissions.test.ts` pins the rules.
- **`git merge main` still changes files.** `git merge main`, `git merge origin/main` and
  `git pull origin main` are allowed because the flow needs to bring a branch up to date with main.
  They change the working tree, but they bring in only main, which reached main through a reviewed
  and gated pull request. They cannot bring in unreviewed work from another branch.
- **The pull request body file** is git-ignored, so the gate's clean-tree check does not see it.
- **Limits.** The test judges the rules with a model of Kiro's permission evaluation written from
  the Kiro docs, not with Kiro itself. Git config set outside a command (for example in
  `.git/config`) is not seen by any rule.
- **gh narrowed and the reviewer closed (round 2 of the PR #88 review).** The shipper's `gh` is
  now an allow list too: `gh pr create`, `gh pr edit`, `gh pr view`, `gh pr checks`,
  `gh pr merge`, `gh pr list` and `gh api` reads under `repos/pvnarp/coldspot`. `gh api` with a
  method, a field or an input file is denied, as are `gh pr checkout`, `gh alias`, `gh extension`,
  `gh repo`, `gh auth`, `gh config`, `gh secret`, `gh workflow` and the `--web` and `--editor`
  options, which open another program. The reviewer's `git diff`, `git log` and `git show` now
  deny `--output`, which writes a file, and `--ext-diff` and `--textconv`, which can run one. The
  reviewer keeps `git status`.
- **The pull request body write (after the live refusal of 2026-12-02).** The round 1 deny
  `.kiro-pr-body.tmp.md/**` blocked the shipper's one allowed write, because Kiro matched a
  pattern ending in `/**` against the bare file too. It is replaced by the two denies
  `.kiro-pr-body.tmp.md/*` and `.kiro-pr-body.tmp.md/*/**`, and the test model now matches a
  trailing `/**` against the bare path as Kiro did. Whether Kiro also stretches `/*` and `/*/**`
  back to the bare file is checked live by the shipper.

## 2026-11-30: Kiro CLI runs the PR flow (IAC-518)

Owner's decision on 2026-11-30: the PR flow moves to Kiro CLI. Kiro CLI runs git, `gh` and
`codex exec -s read-only` (branch, commit, push, pull request, Codex review, merge, Linear updates).
Claude Code and Codex are reviewers and do not commit, push or open pull requests. This
supersedes the 2026-11-25 entry "Claude Code writes review fixes" for who commits and opens
pull requests.

Why: the owner moved the PR flow to Kiro CLI (owner's instruction, paraphrased, not a quote). AGENTS.md
rule 1 already warns that judges can disqualify an entry for too little Kiro use. The guard
blocked every host command except the container form, so Kiro CLI could not run the flow until
this change.

- **Guard change.** `.kiro/hooks/scripts/guard-shell.sh` now also passes a single command that
  starts with `git `, `gh ` or `codex exec -s read-only `. It blocks the command if it holds any
  of `;`, `&` (so `&&` and a background `&`), `|` (so `||`), a backtick, any `$`, `>`, `<`, `=(`,
  `<(`, `>(`, a `(` right after `*`, `?` or `]` (zsh glob qualifiers), and, as before, a newline or
  carriage return; a tab or other control character is blocked too. It also blocks git `-c`, `--config-env`, `--exec-path`, `--upload-pack`,
  `--receive-pack`, `--ext-diff`, `rebase --exec` or `-x`, `bisect run`, `submodule foreach`,
  `filter-branch` and `difftool`, and any git long option shortened to a prefix of one of those
  long options (`--upl`, `--upload-p`, `--rece`, `--exe`, `--ext-d`, `--config-e`), when its name
  has 3 or more characters; `--unified`, `--upstream`, `--exclude` and `--exit-code` still pass. It also blocks codex with a second `-s`, `--sandbox`,
  `--dangerously-bypass-approvals-and-sandbox`, `--full-auto`, `-c` or `--config` after the
  prefix; `gh api` with `-X`, `--method`, `-f`, `-F`, `--field`, `--raw-field`, `--input` or
  `graphql`; and `gh alias` and `gh extension` (added by Kiro, not on the owner's list: both can run a shell).
  Plain `gh api` reads such as the Verified check stay allowed. The `docker compose run --rm dev`
  rule is unchanged. Cases are in `scripts/guard-cases.tsv` and `scripts/test-hooks.sh`. The first
  version let `git diff =(printf second-command-ran)` through (Codex review of ab1bff7, P1).
- **Gate.** The guard also allows exactly `bash local-ci/gate.sh quick` with nothing after it.
  `gate.sh` has no other mode, so there is no separate full gate command. Other scripts under
  `local-ci/`, extra arguments and chaining are denied. Any change under `local-ci/` is called out
  in the PR body (AGENTS.md rule 4).
- **coldspot.json.** `.kiro/agents/coldspot.json` keeps host git denied on purpose. The PR flow
  runs from Kiro CLI's default agent. Nothing in the repo shows whether a Crew worker uses this
  agent, and Crew sessions are outside the repo, so this was not verified. Leaving the deny in
  place is the safe branch, and `src/config/mcpPower.test.ts` pins those three rules. Git stays
  out of Crew.
- **Old tests changed.** Cases and tests that used `git status`, `git commit -F` and similar as
  their example of a blocked command now expect allow, or use another blocked command (`ls`,
  `wget`) where git was only a sample. Their old expectation came from the 2026-11-23 rule, which
  this entry changes for single commands.
- **Limits.** The guard is a text check. It checks words, not a parse, and aliases or config set
  outside the command are not looked at. A quoted `;`, `>` or `$` in a commit message or prompt is
  blocked too. Dangerous pushes and git config changes stay blocked by the owner's
  Kiro permissions file, which is outside the repo and was not checked here.
- The 2026-11-23 entries are unchanged.

## 2026-11-28: Netlify deploy (IAC-519)

The app is live at https://coldspot-app.netlify.app (Netlify project `coldspot-app`, Free plan:
300 credits a month and about 15 per production deploy; third-party guides say running out pauses
the team's projects until the next billing cycle or an upgrade).

- **Prebuilt upload.** Owner's choice: "Prebuilt upload". `dist` is built in the dev container
  from a gated `main` commit and uploaded as is. Netlify runs no build and is not linked to the
  repo, so a merge never deploys and spends no credits. For this deploy the Netlify connector
  offered to upload the repo and build it on Netlify through unpinned `npx @netlify/mcp@latest`,
  so the owner drags `dist` onto the project's Deploys page instead: "You drag dist in the UI".
  The first deploy, from `main` b532b7f, replaced a placeholder from 2026-11-23.
- **Badge off.** On the Free plan Netlify injected `/.netlify/scripts/hud` (its badge and owner
  toolbar) into `index.html`. It ran under `script-src 'self'` and its frame caused 4 CSP errors
  in the console. The owner turned off "Powered by Netlify badge" in the dashboard. After that, on
  deploy 6b0b53be13ceebcf101ffebe, one Chromium run loaded the page and the Commission plan sample
  through both workers with no console errors.
- **Referral comment accepted.** Netlify still adds an HTML comment after `<meta charset>` with a
  netlify.new referral link carrying this site's id, so the live `index.html` differs from the
  build. Owner's words: "I accept the Netlify referral comment in the live index.html". It runs no
  code and makes no request, and turning off the badge did not remove it on this deploy.

## 2026-11-28: hooks audit (IAC-517)

Claude Code ran the four hooks in throwaway clones with Kiro CLI 3.7.1 and read the stored Kiro
sessions. Each script exits as written. In those CLI runs only Pre Tool Use output reached the
agent: a Guard host shell block came back in the tool result. "No tasks on main" exited 1 with its
Stop line on `main`, and Kiro ran the task anyway. "Engine tests after edits" and "App checks
after task" ran their checks and exited 1 on a failing test, and the agent saw neither result.
The two task hooks fired only when the task ran through Kiro's spec task tools, which no stored
session from the build did. Stored sessions record each hook run but never its output, so they
cannot show what an IDE agent received, and the IDE's "Start task" was not tried.

- **No tasks on main.** Owner's choice: "Block writes on main". The hook moves to Pre Tool Use on
  Kiro's write tools and blocks every Kiro file write while HEAD is `main` or detached. It exits 2:
  a real run showed that a Pre Tool Use hook exiting 1 lets the write go ahead. Cost: Kiro cannot
  write any file on `main`, not only during a spec task. Commands in the dev container are not
  covered, because the container mounts the checkout read-write.
- **The two check hooks.** Owner's choice: "Keep, timeout, log". They stay command hooks (no
  credits). Engine tests gets a 180 s timeout (runs took 15 to 35 s against the 60 s default).
  Each pass or fail is appended to the git-ignored `local/hook-results.log`. The agent still sees
  no result, and the gate stays the real check.

## 2026-11-27: the pre-merge review script puts its inputs in the prompt (IAC-517)

The first real run of `scripts/kiro-premerge-review.sh` reviewed nothing. The workspace guard
(2026-11-23) blocked the reviewer's `git log` and `git diff`, and headless Kiro refused its file
reads without a trust flag. Asked whether to have the script read the log and diff itself, edit
two of Kiro's tests for it, and trust `fs_read`, the owner's words: "Go with option 1, with one
change: put the git log and diff directly in the reviewer's prompt so no fs_read trust is needed.
If kiro-cli refuses a prompt that size, fall back to the temp file with --trust-tools=fs_read and
note that limit in the README. Write the failing tests first, and edit the two existing tests only
as far as that needs."

- The guard decision is unchanged. The script, run by the owner and not an agent, reads the log,
  the diff and, for a spec task, the task entry and its cited requirements from HEAD.
- The real `kiro-cli` accepted prompts of about 51 KB on 2026-11-27, so the temporary file
  fallback was not needed. Prompts over 256 KiB are refused.
- The two edited tests: the stand-in git answers `log`, `diff` and `show`, and the read-only verb
  list adds those three.

## 2026-11-27: Kiro builds the pre-merge review script (IAC-517)

IAC-517 asks for a local script that runs the requirements analysis and a branch review with Kiro CLI before each merge. After PR #74 no such script was in `scripts/` or `local-ci/`. Owner's words: "Yes, have Kiro CLI build the pre-merge review script as part of IAC-517. Go ahead with steps 2 to 4." Steps 2 to 4 were: rerun Kiro's ghost check with the final skill, run it once with the app build delayed so the skill's retry step is used, and test whether a redirect from port 4173 reaches port 4174 inside the `mcp` container.

## 2026-11-27: Playwright MCP and a Coldspot power (IAC-517)

A check of IAC-517 against the repo found no MCP configuration and no Kiro power. The owner chose both fixes:

- **MCP.** Owner's words: "Yes, Playwright MCP (Recommended)", to the question of adding `@playwright/mcp`, pinned, fetched only inside the dev container, in `.kiro/settings/mcp.json`, and having Kiro use it to check the hero ghost. Version 0.0.83 is the last release built on Playwright 1.64 (0.0.84 needs 1.65). It looks for Chromium build 1247 and the dev image has the headless shell build 1248, so it is started with `--executable-path` pointing at the installed shell. A probe in the container on 2026-11-27 listed its tools and opened a data URL; the probe ran nothing more.
- **Power.** Owner's words: "Our own power in the repo (Recommended)", over the Netlify catalog power or both. Kiro writes a small power folder in the repo, installed from a local path with `kiro-cli powers install`.
- **Review fix, PR #74.** Codex round 1 found that `--allowed-origins` does not stop redirects, that Kiro started an agent-editable repo script on the Mac outside the shell guard, and that a failed build or test server went unreported. Owner's words: "Yes, full fix (Recommended)", to: a compose service `mcp` with no network, `.kiro/settings/mcp.json` calling `docker compose run` directly, only four browser tools for the `coldspot` agent, the MCP server stopping when the build or test server fails, a one-time `docker compose run --rm mcp-fetch` per machine, and replacing the three assertions in `src/config/mcpPower.test.ts` that pinned the old design.

## 2026-11-26: IAC-539 items 2 and 3 accepted as read

The IAC-539 check (refund then rebooking rule) found three criteria that depend on how they are read. The owner's words: "IAC-539: accept items 2 and 3 as you read them, including the 6,701.90 vs 6,701.93 wording gap. For item 4, add the small Node property test that runs the real formula engine (not the stand-in) on generated inputs for the refund rule, so the property claim holds against Coldspot's own engine."

- **Item 2.** The app flags Tracker!M21 with 10,000,000, -5,000,000 and 5,000,000, and the sheet pays 10,052.89. The issue says the policy pays 6,701.90. The app's expected value is the sheet's own pay with no refund, 6,701.93 to the cent, as Requirement 18, criterion 7 says. Accepted.
- **Item 3.** The rule holds on the bundled correct sheet. The repo does not record whether that is the "a1" sheet of the issue. Accepted.
- **Item 4.** Covered by PR #72 (`38070c7`): `src/rules/bundled/offsetRealEngine.property.test.ts` runs the rule on generated inputs through the real engine in Node, not in a browser Worker.
- The panel shows the expected and actual pay with six decimals (the inputs show two). Showing them as dollars and cents moved to IAC-627.

## 2026-11-26: Two safeLog call sites in the rules check

Task 24.4 said the only `safeLog` call is the one of task 18.2. The code has a second `logFault` call: the `.catch` on `runCheck` in `src/app/useRules.ts`, which runs only if `runCheck` itself rejects. Both calls write only `{ category: 'rules', code: 'rules_exception' }`. A full read-only review by Kiro (the 31 non-test files under `src/rules` and the four Rules_Panel files, read in full) and the PR #66 Codex review found no workbook or rule value in either.

Owner's words: "Keep, Kiro fixes text". The call stays as a last-resort fault record, and Kiro changed the task 24.4 text to name both call sites. Limit: whether `runCheck` can reject at all has not been shown by a run.

## 2026-11-26: PR #64 review calls

Codex round 1 on the batch E property tests (PR #64, IAC-624) found six blocking and five should fix. Claude Code fixed them in two rounds; round 2 found one blocking and six should fix left open, fixed in the second pass. Each strengthened test was shown to kill at least one production mutant the Kiro test passed, where a clean production mutant exists; the pull request lists the mutants and the items argued from the diff.

- **Reducer fix, decided by Claude under the owner's standing go-ahead, Nov 25.** A rule checked, then edited, could be reported again for its new revision in the same Check, so progress read "2 of 1". The design fixes the `check` shape (`id`, `ruleIds`, `finished`, `running`, `paused`), so no field was added. Instead a rule changed or removed during a Check leaves `check.ruleIds`, and its counted result leaves `finished` (Requirement 15.2: drop every result of that rule from that Check). Visible effect: the panel total drops by one when a rule that was in the Check at its start is edited or removed mid-Check, for example "1 of 2" becomes "0 of 1" when the edited rule held the counted result. A rule added mid-Check is not in the Check, so editing it changes nothing. The "2 of 1" state was shown for the reducer's event sequence; no App path that emits it was found. A `ruleStarted` for a dropped rule is ignored too. The owner may override. `rulesState.pr64.test.ts` failed first.
- Kiro's Property 29 reference model copied the same bug; it was corrected to match the fix. This is an oracle correction, not a weakened assertion.
- Property 28: the internal-mark fallback check now applies only to results with no rejection. Rejections are now drawn, and a rejection shows its own text instead of that line. Over the inputs the old generator drew, the check is unchanged.
- Property 5 checks displayed text with the production `displayValue` and `displayNumber`, so it is not an independent oracle for formatting; Property 28 is.
- Nits were not fixed; they are listed under Follow-ups in the pull request.

## 2026-11-26: Steering after the browser tests

The follow-up named in PR #62: after spec 1 group 25 merged (PR #61), Kiro CLI updated the steering lines that still said only the smoke test exists and task 25.4 is not written (PR #63, IAC-625).

- Codex round 1 found two blocking items (the e2e targets and the lockdown summary were stated too broadly) and four should fix; round 2 found the same two lines still too detailed to be exact. Kiro CLI shortened them to the shape of each test and points to each e2e file's header for the method. There was no round 3; Claude Code checked the last pass.
- Spec 1 task 27.2 ("Update the steering files for the new app code") still runs as a spec task.

## 2026-11-26: PR #61 review calls

Spec 1 group 25 (browser tests). Claude Code wrote the review fixes in `e2e/` only; no `src/` file changed. Each fix was shown to catch a wrong app that the earlier test passed.

- **Round 1 (five blocking, four should fix).** The worker tests now start the workers shipped in `dist/`, not the harness's own copies. The no-network test permits only exact URLs of served files and scans every header, cookies included, with a control for a request made inside a worker. The lockdown test covers both workers' request-handler and top-level faults and reads the real banner. The near-limit workbook is deflated (9.96 MiB on disk) and its import is timed on its own against 30 s. The sample test compares the full URL, the responsiveness test times input against the engine load, CSP waits wait for the violation event, and 404 and 405 answers carry the policy headers.
- **Round 2 (four blocking, six should fix).** The banner must be visible and shown once; the worker's own fault reply must carry the right category; no new request may start during a fault; the import stopwatch stops on the `imported` reply with the request id. The permitted sets now name only the two shipped worker URLs, and the marker scan reads header names too. The responsiveness test requires one handled event, as task 25.5 says.
- **Dense test timing (round 2, should fix 5), decided by Claude.** The dense test can fail on a correct engine when the container is busy, because the 10-second engine deadline is a product requirement. The deadline stays; the test now prints its transfer, load and scenario times before any assertion. No run has timed out, so that print has not been seen on a real failure. The owner may override this call.
- There was no round 3; Claude Code reviewed the round 2 fixes against the review.

## 2026-11-26: Refresh the stale steering files

The owner asked for this after the `.kiro` inventory: "fix the stale steering files you found in the .kiro inventory." `product.md`, `tech.md` and `engine.md` were to drop "scaffold only, no engine or import code yet" and describe what is built on main. `structure.md` was to match the Nov 25 split and keep the repo map current. "Kiro CLI makes the edits through the coldspot agent, since steering is Kiro's to write." "Keep wording succinct and factual; nothing that claims hooks or agents ran unless the logs show it." Tracked in IAC-625.

- Kiro CLI changed `product.md`, `structure.md`, `tech.md` and `engine.md`. Its first pass found nothing stale in the other three files; the review showed `testing.md` and `typescript.md` were stale too, and Kiro fixed them in the second pass.
- Built work is read from the `tasks.md` ticks of both specs on `cf2da66`. The e2e lines describe main before spec 1 group 25 (PR #61) merges, so they change when it does.
- Each engine fact now says what its named test checks. The OFFSET parsing error fact stays planned, because no test pins the mark for that exact shape.
- **Review fixes, under the owner's instruction for this refresh and the pace rules.** Codex round 1 found four blocking items, each confirmed against the source: the OFFSET fact named every argument instead of the size and offset arguments; the lookup fact left out that the one-cell reason covers only VLOOKUP and HLOOKUP; "Kiro runs property tests only in the IDE" was stale (they run under Vitest in the container, and the held property tests were built headless); and the roles line dropped carried items and the spec 2 standing go-ahead. Kiro CLI changed the steering files for those and the five should-fix items.
- Round 2 found the round 1 fixes partly complete: the spec 2 exception left out that both reviews must agree (blocking), and five steering lines still claimed more than their sources. Kiro CLI fixed them. There was no round 3; Claude Code checked the round 2 fixes against the source.

## 2026-11-26: PR #60 round 2 calls

Decided by Claude under the owner's standing go-ahead, Nov 25. Round 2 found no production fault; the `shrink.ts` change was judged correct on the `checkRule` path.

- **Offsetting counts (blocking 1).** Properties 11 and 22 now walk the required pairs as Decision R7 "Counting" does and require the exact count whenever the draw order cannot change it. A new case over several base and refund ranges cuts the full-budget order where the walk stops; it assumes a smaller budget's stream is a prefix of the full one, which every case shows.
- **Cap boundary (blocking 2).** Property 18 compares every Direction result with its own bisection of the logged probe pair, counts probe runs from the grid and budget instead of `scenariosTried`, and pins grid 0 to 16, load 8, budget 2, cap 2 at (14,16) with `capRanOut`.
- **Should fix 1 to 6.** Offsetting cells are read by sheet and address. The exact-count cutoff follows Decision R7 (what remains after the required Probes). Property 24 counts Direction probe runs from the grid, and its matching-error check counts only real comparisons. Every changed run in Property 12 needs an earlier Reference at its X. Seed-dependent coverage counters became fixed cases. Property 23 generates reasons in spec 1's order (Requirement 9, criterion 2).
- **Correction to the round 1 entry.** It said Property 24 covers the Unchanged patterns' caps. It does not check their cap note or narrowing count; that stays an open gap, listed under Follow-ups.
- **Correction to the round 1 count.** 20 round 1 mutants failed a test, not 21: 17 at first, then S4 and the two moved Direction mutants.
- **Mutants.** Seven round 2 mutants each failed a test; the old tests also caught one (should fix 4). One (a new X that does not fit is skipped instead of stopping) first survived, because the round 2 fixed case used its whole draw allowance on required pairs; the several-range case now catches it.

## 2026-11-26: PR #60 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **A lone narrowing Reference (round 1, blocking 1).** Offsetting narrowing could spend its last run on a Reference with no changed run after it, against Requirement 7, criterion 9. `shrinkOffsetting` now stops with the cap note when a new Reference and its changed run do not both fit. `check.pr60.test.ts` failed first with the extra request `5,0,0`, and Property 12 now checks the pairing over the whole log, narrowing included. This is the one production change.
- **Kiro tests strengthened, none weakened (blocking 2 to 5, should fix 1 to 8).** Each change adds checks or cases; no Kiro assertion was removed. Properties 11, 12 and 22 list grid members from the range instead of reading `buildGrid`, and 22 adds answers that depend on the inputs. Property 14 keeps Resort constants to the block's own rows and treats A1 and $A$1 as one cell. Property 16 gets its first pair and bisection from the logged probes, and Property 18 pins the cap boundary cases. Property 20 replays the reported cells and checks `actual` on every branch, with one known improvement per narrowing path. Properties 8, 23 and 24 add a rejection and a cannot-test result inside narrowing, an exact per-cell reason order, exact tolerance oracles and matching error values.
- **Mutants.** 21 mutants of production code each failed a test. One more, H1, edited `judgeDirectionPair`, which has no production caller; `checkRule` judges Direction pairs in `narrow/direction.ts`, so H1 was moved there (H1b, H1c). S4 (a Resort swap never kept) first survived because the three-row example reaches its best in one swap; a four-row example that needs two swaps in turn now catches it.
- **Not done.** The Unchanged patterns are not in Property 18's cap generator (Property 24 covers their caps); listed under Follow-ups with the nits.

## 2026-11-26: Submission target Wed Dec 2, spec 1 groups 25 to 28 in parallel

The owner moved the submission target to Wed Dec 2 and set the plan, in their words: "Run spec 1 groups 25 to 28 in parallel with spec 2 batches D and E, with these guardrails:

1. Build spec 1 in a second git worktree (separate folder, own branch off main), through kiro-cli as usual, with the same Kiro prompt rules and Codex review process. The two Kiro runs never share a folder.
2. One gate at a time. Never run local-ci/gate.sh in both worktrees at once (use a lock file or run them in turn), so container and CPU contention can't push property tests past their time limits.
3. One merge at a time. Before the second PR merges, merge main into its branch (a merge, not a rebase, so no force-push), rerun the gate, then squash merge and check Verified as usual.
4. Spec 2 tasks 28.1 to 28.4 start only after spec 1 group 25 has merged. Spec 1 27.2 still lands before spec 2 29.1.
5. Spec 2 groups 24 to 26 stay serial after batch E, not in parallel with anything that touches the gate.
6. docs/decisions.md and .kiro/steering/structure.md are the shared files: append only, and resolve any conflict by keeping both entries.

All hard stops stay the same."

How it runs:

- Spec 1 is built in a sibling folder outside the repository folder, on its own branch, so the main folder's container mount, Kiro's file tools and the gate's snapshot never see it. Its Compose project, and so its `node_modules` volume, is named after that folder.
- One lock folder outside the repository serializes every gate in both worktrees. A lock whose holder process is gone is cleared. Mutation runs take the same lock.
- Spec 1 pull requests use the Linear issue IAC-516, spec 2 pull requests IAC-624.

## 2026-11-26: PR #59 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **Property 15 (round 1, blocking 1 and 2, should fix 3 and 4).** Kiro's test never put two numbers one tolerance step apart around zero or at large magnitudes, and never summed rows that overflow. It now draws pairs one step apart at 0, -0, 1e16 and other bases, and checks a hand-worked table: 0 against 9.999999999999997e-7 and 0.000001 is equal, against 1.0000000000000002e-6 unequal, -0 equals 0, 1e16 against 1e16 + 2 unequal. A Totals property sums integer rows near the largest double, and expects the in-order sum when it is finite and the exact sum rounded once when it overflows. Rows M, M, 1, -M, -M against 1 hold, and 1e16, 1, -1e16 against 0 hold. Row addresses are shuffled, so the named row is the first in rule order, not by address. All ten error codes are drawn, and unlike values that look alike (empty and "", "a" and "A", 0 and false) are paired on purpose. Round 2 corrected this: an exact sum that rounds past the largest double is expected as Infinity, and a finite total then breaks.
- **Property 19 (round 1, blocking 3).** Distances now include exact keys whose plain distances round to one double (1e16) or are Infinity, and Infinity with no key. The oracle uses the exact key when given. Try orders are shuffled. A fixed case checks load 1e16 with values 0 and 1.
- **Property 17 (round 1, blocking 4, should fix 1 and 2).** The grid is either 0 to 100 by 1 or 10 to 210 by 2, so an input value differs from its index. The test checks the exact note, the grid indexes, the halving bound after each completed step, and that each run sets only the Input_Cell and asks only for the Watched_Cell. Two fixed cases: outputs 0.000002, 0.000001, 0 stop with `pairNotNarrowed`, and the grid [2^53, 2^53, 2^53 + 2] narrows to positions 1 and 2 with no run.
- **The cannot-test status stays with Property 23 (round 1, should fix 5).** That a rule with a cannot-test result becomes Can't test is the subject of Property 23 (task 17.9), still open. Property 15 keeps checking that a cannot-test result never becomes a compared value.
- **The checks were run.** Twelve mutants of the code under test were each run against its test, and each failed it. They include the cases Codex named: a tolerance widened by epsilon, the overflow retry removed, exact keys ignored, the index used as the value, `>` made `>=`, and the watched address replaced.
- **Round 2: the tests reach what round 1 promised (round 2, blocking 1 and 2, should fix 1 to 3).**
  - **Totals totals.** The total is now aimed at the sum, one double below it, or drawn on its own, so a judge that accepts any total after the overflow retry fails. Rows M, M, -M against 0 break with expected M. A sum past the largest double is expected as Infinity, and a finite total breaks.
  - **Distances built as production builds them.** A scenario's distance is a running double sum of per-cell parts with an exact sum beside it, and an offset's is one subtraction of two doubles, so every keyed distance is one production can make. A fixed case orders parts 1e16, 1.5, 0.25 before 1e16, 1, 1, whose plain sums order the other way. Offset try orders are now shuffled too.
  - **The pair after each step.** Each case reruns with a cap of 1, 2 and so on, and the pair returned with `capRanOut` must be the one the oracle kept after that many steps.
  - **Expected values written from the range.** Request values are expected as min + i x resolution, not read from the grid.

  Four more mutants each failed their test. The mutant that compares plain distances first is caught by the fixed case only, because the property rarely draws a reversed pair. My own review replaced a third Codex round.

## 2026-11-26: PR #58 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **A generator bug: every draw takes its words (round 1, should fix 1).** `nextBelow(1n)` returned 0 without taking any word from the generator. Decision R7 builds every draw from `bitLength(n) + 64` bits. So the stream after a draw of 1 moved differently from the design. For example, an axis of one value in a draw moved the stream by nothing. `src/rules/probe/prng.ts` now takes the words for every `n`. The value for `n` of 1 is still 0, and the same rule still gives the same probes. The probes drawn after a draw of 1 now differ from before. The new fixed-vector test in `prng.test.ts` failed before the fix. No other test pinned the old order.
- **Property 10 (round 1, blocking 1 and 2).** Kiro's test changed any number, so it could make a rule the validator never gives, such as a block of 2.5 rows. It also never moved a sheet, swapped two inputs or moved a block. It now makes every change of one parameter that keeps a valid rule:
  - a cell moved to another sheet key or row;
  - a probe range or a limit changed;
  - two inputs or two rows swapped;
  - a Sort_Block moved whole.

  The seed must change for each one. A new property checks that changing only workbook values, or the letter case of sheet names, keeps the seed. Replays are compared with an independent `sfc32`.
- **Property 9 (round 1, blocking 3, should fix 2 and 3).** Degenerate grids now check the double at every position. Every grid also checks a value between each pair of members, and 0.1 + 0.2 against 0.3. Two new properties cover a refund range with no series point above 0, and 2^53 + 1 positions.
- **Property 13 (round 1, blocking 4, should fix 4 and 5).** The test now counts the arrangements tried against an independent multinomial: every changed arrangement once, up to the budget. Blocks of seven or eight distinct rows pass `ENUM_LIMIT`, so the draw path runs. A mutant draw that never shuffled passed until those blocks were added. Values include 10, -1, 2.5 and letters with accents. Blocks sit on another sheet at an offset. Each request must assign exactly the changed cells, compared by full cell identity.
- **The checks were run.** Fifteen mutants of the code under test were each run against its test, and each failed it. They include the cases Codex named.
- **Round 2: the test inputs stay valid (round 2, blocking 1 to 3, should fix 1 and 2).**
  - **Drawn Resort counts.** A drawn Resort space may stop at its draw cap, so the property holds it only to the budget. Three fixed blocks of seven or eight distinct rows must give 200 distinct changed arrangements. The mutant draw that never shuffles fails them. That check covers three blocks, not a property.
  - **Seed inputs.** Seed changes now move a cell to a sheet key no cell uses, and widen a Sort_Block by a column. Value changes now give only offsetting loads the validator gives: `loadDerived` is the rebooking load exactly when the refund load is its negative and above 0.
  - **Assignment order.** Resort assignments are compared in any order.

  Three more mutants each failed their test. My own review replaced a third Codex round.

## 2026-11-26: PR #57 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25. The held property tests run headless through kiro-cli, as spec 1's did, and go in one pull request per checkpoint section.

- **A validator bug: every shared part is named (round 1, blocking 1).** An entry that is not expanded, for example `Gone!A1:A3` after `Gone!A1` and `Gone!A3`, was named for its first shared part only, so `Gone!A3` went unnamed. Requirement 4, criterion 10 names the cell. `src/rules/binding/validate.ts` now names each shared part. A part inside another part is left out, and the parts are in row then column order. This bug was in main before this pull request. Its example test (`validate.pr57.test.ts`) and the new edge property both failed before the fix.
- **The Property 7 oracle covers what it left out (round 1, blocking 2, should fix 1 and 2).** The oracle in Kiro's `validate.property.test.ts` now covers:
  - lists over 1,000 cells, and Sort_Blocks of one cell or over 1,000;
  - shared parts, and addresses in any letter case with `$`;
  - array ranges written bottom corner first;
  - the whole resolved binding, compared field by field.

  A new generator in the file draws these shapes. Kiro's four properties are kept, and one assertion is stricter: an issue must have a reason.
- **Property 1 no longer uses the formatter it checks (round 1, blocking 3).** The Bounds limits come from a table worked by hand from Requirement 2. The format source gives the Watched_Cell its own code and every other cell a decoy.
- **Property 6 covers where ranges are allowed and the whole-list cap (round 1, blocking 4).** These go through `validateBinding`, since `expandRange` has no parameter context.
- **Property 4 covers `noNumberFormats` and both edges of a quoted literal (round 1, blocking 5, should fix 4).** The edges are an empty literal, and a semicolon or quote inside one.
- **Sheet names with numbers that are not digits (round 1, should fix 3).** The generators in `cellLabel.property.test.ts` and `src/testing/arbRules.ts` now draw `²`, `½` and `Ⅻ`. The 7.3 oracle reads only decimal digits as plain.
- **The checks were run.** Nine mutants of the code under test were each run against its test, and each failed it. They include the cases Codex named.
- **Round 2: shared cells are named once (round 2, blocking 1 and 2, should fix 1).** Two shared parts that crossed, such as `B1:B3` and `A2:C2` inside `A1:C3`, named `B2` twice. The validator now makes the shared cells into disjoint rectangles. It takes each row's runs of shared cells, and a run joins the same run in the row above. When the shared cells cover the whole entry, even together, the entry is named with its other reasons. One earlier area that covers the entry ends the lookup, so 20,000 copies of a two-cell entry stay fast. Parts with different reasons come in the reason order, duplicate cell before cell used twice. The four new example tests failed before the fix.
- **Round 2: the oracle and the generators (round 2, should fix 2 to 5).** The Property 7 oracle now builds the shared cells one by one, independently of the validator's band method. It also refuses an array range with a third corner, and marks the list issue with a flag rather than an empty sheet key. `arbEdgeRule` now:
  - puts `G2` inside the flipped `G3:G1`;
  - draws a single input entry near the limit.

  Property 1 keeps its hand-worked table with ordered limits, and again compares generated limits exactly, against an independent Plain_Number reference. The `arbResolvedCell` check now requires a non-ASCII letter, and also checks that `Q\u00b2` is drawn. Three more mutants each failed their test. My own review replaced a third Codex round.

## 2026-11-26: PR #56 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **The sweep breaks where the Direction comparison does (round 1, blocking 1).** The sweep counted a fall as `after < before - tolerance`, and the design's comparison is `before - after > tolerance`. For 1 then 0.999999 the design breaks and the sweep did not. The check moved to `findBreakingPairs` in `src/testing/plantedSweep.ts` and now uses the design's form. Its test failed before the fix.
- **The planted figures are checked as exact numbers (round 1, blocking 2 and 3, should fix 4).** Kiro's planted assertions used `toBeCloseTo(x, 6)`, which accepts 0.1200004 for 0.12. A probe showed every planted figure is exact in the engine, so 11 assertions in `sampleFacts.test.ts` now use `toBe`. That makes them stricter, and it does not make a failing test pass. New tests check that R07 loads at sales 97,500 and pay 8,750.00 with no assignment, and they read sales and pay on both copies at each deal of the facts. These passed on the current samples, so they narrow what passes.
- **The sweep uses the shipped rule's own Probe_Range (round 1, should fix 1).** It read `DEAL_PROBE` before. A new test pins the rule's range literally.
- **Tiers and the public plan (round 1, should fix 3 and 4).** New tests check that each Plan sheet has a header row and exactly three tier rows, and that both commission entries say they are built on a public commission plan.
- **Task 27.1's package claim (round 1, should fix 2).** The part-by-part package checks already exist in `scripts/samples/aiBuiltSource.test.ts` and `scripts/samples/samples.test.ts`. A comment in `aiBuiltFormulas.test.ts` now points to them, with no duplicate test.
- **Round 2, with my own review in place of a third Codex round.** My round 1 tier test counted every filled row as a tier, so a note in another column would have failed a valid sheet. It now reads the tier column wherever a tier sits, and checks the `Tier` header directly (should fix 1).

## 2026-11-26: The planted sweep runs as two files

Owner's call, words "Split into two files". Task 27.2's sweep passed but took about 104 s in the container: two sweeps of 200,001 engine runs, about 52 s each, against the task's 60-second limit. A probe found that the in-process port adds nothing (about 5.2 s for 20,000 runs, directly on the engine and through the port alike), so the time is the engine's. Kiro splits the sweep into one test file per planted copy, which Vitest runs in parallel. The Probe_Range, the assertions and the port stay as the task gives them, and both files stay in `npm test`. The cost: each gate run is about 52 s slower.

## 2026-11-26: PR #55 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **The in-process port returns its load findings (round 1, blocking).** Task 27.4 checks that no Finding names the planted mistake, and Kiro's helper dropped the findings of its load. `createInProcessEnginePort` now takes `notices` and returns `findings`, as `WorkbookService` passes them. The test compares them with an independent `EngineClient` load and failed on Kiro's code.
- **The port can be closed, and reloads on a new worker (round 1, should fix 3).** A failed load now closes the client. `close()` is on the result, and the client's worker factory makes a new worker each time, so a load after `close` does not reuse a terminated worker. Both tests failed on Kiro's code.
- **Stronger tests beside Kiro's (round 1, should fix 1 and 2).** New tests read each run's answer, then the original values; check that a run is posted to the worker; and check that a worker error gives `engineFailed`. On Kiro's code they failed only because `close()` did not exist (and, for one, a message shape I first wrote wrong), so they add coverage and do not show a bug. Kiro's tests are unchanged. Its second argument, the fake worker options, still works.
- **Round 2 fixes, with my own review in place of a third Codex round.**
  - **Should fix 1:** an injected `engine` was shared by every worker, so after `close` a partial reload still answered from the closed workbook. The injected engine now serves the first worker only. The test failed before the fix.
  - **Should fix 2:** `close()` does nothing while an `onFailure` listener is registered. That is spec 1's design (PR #37), so the helper now documents it. A test shows a held run ends as `engineFailed` on close.
  - **Should fix 3:** the port keeps only the current worker.
  - The should fix 2 and 3 tests passed before their change, so they add coverage.

## 2026-11-26: Requirement 18 pay figures to the cent

Owner's call, answering PR #52 round 1 blocking 2: "to the cent". Owner's words: "Have Kiro reword Requirement 18 in requirements.md so the AI-built sheet's pay figures (6,701.93 and 10,052.89) match to the cent, not as exact numeric values, plus any design.md or tasks.md text that repeats the claim. This requirements.md change is approved. Do it after group 23 merges and before task 27.4, log it in decisions.md, and keep the test asserting to the cent."

- Kiro (kiro-cli, coldspot agent) changed the Introduction and Requirement 18 criteria 7, 8 and 19 in requirements.md, the worked example and the sample-facts oracle in design.md, and task 27.4 in tasks.md. The two AI-built pay figures are met when the value rounded to the cent equals the figure. Every other figure stays a numeric value.
- The test in `src/samples/samples.pr52.test.ts` keeps checking these two figures to the cent, as before.
- **PR #54 review round 1.** Decided by Claude under the owner's standing go-ahead, Nov 25.
  - **Blocking:** criterion 19 said the panel writes a Plain_Number, against Requirement 2 criterion 16. Kiro reworded it: the text shown follows Requirement 2 and can have more digits than the figure.
  - **Should fix:** `toBeCloseTo(x, 2)` rejects 6,701.925 against 6,701.93 (difference 0.005000000000109139). A probe test showed that, then was removed. The test now rounds the value to the cent with `roundDecimalString`, half away from zero, and compares for equality. It still asserts to the cent, as the owner asked. A new test covers the half-cent boundary.

## 2026-11-26: PR #53 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **A running Check reads the service state as it is now (round 1, blocking 1 and 2).** `useRules` read the loading phase and the model from the last render. Between a service notification and React's render, a Check could send a scenario during a file open, or keep going on the old workbook after a new one loaded. The hook now takes `readState` and `watchState` from `useWorkbookService`. `isLoading`, `untilNotLoading` and the start check read the live state, a waiting Check resumes on the notification itself, and `isCheckCurrent` also requires the live model to be the Check's model. Tests in `src/app/rules.pr53.test.tsx` freeze the harness's re-render to stand in for that window. Each failed on Kiro's code, and the blocking 2 test still failed with only the blocking 1 change.
- **The panel hides the old workbook's rules until the store catches up (round 1, blocking 2).** `RulesPanel` shows the rules only when the store's workbook key is the model it is given.
- **A new-rule draft is reset when another workbook loads (round 1, should fix 4).** The new-rule editor is keyed to the model, so a rejected open keeps the draft.
- **Broken values keep their spaces (round 1, should fix 5).** The expected and actual values and the input lines are `white-space: pre-wrap`.
- **Stronger tests beside Kiro's (round 1, should fix 1 to 3).** New tests check a result kept through a rejected open, the findings passed through, rule order by sentence, one view per row, the running rule by its own sentence, an edited bundled field and two Not_Run reasons. They passed on Kiro's code, so they add coverage. Kiro's tests are kept. The only change to one is the `useRules.test.tsx` harness, which now passes the two new source fields; no assertion changed.
- **Round 2 fixes, with my own review in place of a third Codex round.** A service installed or detached by `useWorkbookService` now tells its watchers, so a Check waiting on the old service's load wakes and ends (blocking 1). A press while another workbook is live, before the store catches up, changes nothing (should fix 1). While the store catches up, the panel shows no empty message and takes no add (should fix 2). The frozen-harness tests now check that a waiting Check pauses and then ends, or resumes after a rejected open and reaches Holds (should fix 3); those two passed on the round 1 code, so they add coverage.

## 2026-11-26: PR #52 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25, except where it says open.

- **The AI-built sample is now a copy of the owner's package (round 1, blocking 1).** Kiro's generator rebuilt the sheet with the default packager, which dropped the source's styles and number formats (the input highlighting that `Tracker!A2` describes, and the two-decimal format of `M21`) and its core properties. Requirement 18, criterion 21 allows only the input values and the file title to change. `scripts/samples/aiBuiltSource.ts` now reads every part of `scripts/samples/ai-built-commission.xlsx` and writes them back in the same order, with only `B19:B30` and a `dc:title` changed. The correct sheet is built on the same package so its layout and styles match. A fixture can now supply its own zip entries (`WorkbookFixture.entries`), so spec 1's sample tests cover both files unchanged.
- **The correct sheet's top band has no maximum (round 1, blocking 3).** Its band 5 formulas no longer clamp at the band end in `F15` (10^15), as task 22.2 says the top band has no maximum. A test raises month 1 above 10^15 and checks pay rises at 3.00 times the printed rate. The engine keeps about ten significant digits, so the test steps by 10^12 and checks the ratio.
- **The source reader fails loudly (round 1, should fix 1).** It refuses bytes whose sha256 is not the committed one, and any entry whose signature, method, size or CRC does not match. An edit of a cell that is missing or appears twice throws.
- **Kiro's file-content tests are replaced (round 1, should fix 2).** The task 22.2 tests in `bundledRules.test.ts` searched the whole zip for text, so a correct sheet that kept the AI's refund formulas, or R07's deal with a stage other than Closed Won, still passed. `src/samples/samples.pr52.test.ts` reads each named cell through the app's importer and runs the pay cells in the formula engine: the correct sheet pays 6,701.90 with and without the refund, the planted pair pays the figures of criteria 10 and 12, and the AI-built sheet keeps every formula and constant of the source except the inputs.
- **Open, for the owner: are the pay figures of Requirement 18 exact values or cents (round 1, blocking 2)?** The AI-built sheet's formulas give 6,701.925706 and 10,052.888559 for the two inputs of criterion 7. Criteria 7 and 8 give 6,701.93 and 10,052.89, which match only to the cent, and criterion 19 says the figures are numeric values. With the source styles kept, `M21` has its two-decimal format again, but the panel does not read cell formats yet, so it would still write 10,052.888559. This is spec text, so it was not changed here. The test in this pull request checks to the cent and says the question is open. Task 27.4 asserts these figures, so the work stops before 27.4 unless the owner has answered.
- **Round 2 fixes, with my own review in place of a third Codex round.** The top-band test checks the ratio to six places, so the unrounded rate fails it. A test pins R07's pay formula in both planted copies, so a rate typed in place of `Plan!$D$4` fails.

## 2026-11-26: PR #51 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **Kiro's task 22.1 tests are replaced by one placement test, and the long-description test is scoped to its entry (round 1, blocking 1 and should fix 1 and 2).** All four of Kiro's tests passed with the description rendered inline in a `span` beside the mark, so none checked "under its label". Two of them repeated spec 1's test "lists every manifest entry in order, each with the label Invented test material", which task 22.1 says not to do. The new test checks, for every entry, that the description is its own paragraph in the same list item, right after the mark, which follows the button. Both the inline-span mutant and a mark moved after the description fail it. Kiro's original tests passed on the inline-span mutant. `SampleList.tsx` is unchanged.
- **Round 2 fix, with my own review in place of a third Codex round.** The placement test no longer pins the exact sibling order, which task 22.1 does not ask for. It checks that the description is in the entry, after the button and the mark, outside both, with a computed `display` of `block`. An inline `span` and a paragraph styled `display: inline` fail it, and a wrapper `div` around the button and the mark passes it.

## 2026-11-26: PR #50 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **A failed binding keeps the Lookup_Warning notes of its watched cells (round 1, blocking 1).** With no resolved binding, the view takes the watched cells from the rule's own text: the Watched_Cell, or the Total_Cell and the Row_Cell ranges. It compares sheets by the engine's sheet key and addresses in canonical form, so Requirement 16.3 holds for a Not_Run rule too.
- **The view keeps the status the Check gave (round 1, should fix 3).** A Broken or Can't test result with no detail shows its own status with no detail, not Not_Run. The design says the view never decides a status. Kiro's test "never shows a broken result with no detail as holding" now expects `broken` instead of `notRun`. Its point, never holding, stands. Codex also suggested typing `RuleResult` so the detail is required per status. That changes the design's type, so it is listed as a follow-up.
- **The reducer counts each rule of a Check once (round 1, should fix 1 and 2).** `ruleChecked` is taken only for a rule in the Check's `ruleIds` that has no result yet, and only when the result names the same rule and revision. Removing or changing the running rule clears `running`. No field was added to the state.
- **Kiro's placeholder guard test gains two checks (round 1, should fix 4).** The real listing must contain `commission-basic.xlsx`, and the pending-cell check takes the cell groups as an argument, so a self-test runs mixed filled and pending cells through it.
- **Round 2 fixes, with my own review in place of a third Codex round.** For a rule whose binding failed, each Lookup_Warning is matched against the cell or range as written, never expanded, so a Row_Cell range over the 1,000 cell limit still gives its notes. A range is read only where the rule allows one, so a range written as the Watched_Cell or Total_Cell counts as no cell (from my own review). A Can't test result with no detail still states that the rule was not checked (Requirement 12.9). The guard test pins that the pending check reads all three real cell groups.

## 2026-11-26: PR #49 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **`CheckDeps` gains `isLoading` and `isCheckCurrent` (round 1, blocking 2 and 3, should fix 3).** Design step 4 says `send` "checks `isCurrent` and `phase` before posting", but `CheckDeps` had no way to read the phase, so a second file open that started before the Check went on could let a run post while it loaded, and Kiro's pause test raced promise timing instead of reading the phase. Without a Check-level signal, Kiro read "no rule of the list is current any more" as a replaced workbook, which also ended a Check whose only rule had been edited. `send` now waits while `isLoading()` is true and posts right after it reads false, and `isCheckCurrent()` ends the Check. Kiro changed design.md (the `CheckDeps` block, "Pause while a file opens", "Yielding" and Decision R10) and task 23.1's list of `CheckDeps` members. requirements.md is unchanged.
- **`checkRule` takes an optional `observe` parameter (round 1, blocking 1).** It receives the rule's run counts, so a rule ended by an exception reports the Scenarios_Tried of the runs it sent (Decision R7, "Counting") instead of 0.
- **Kiro's test fixtures gain the two members.** Twelve `CheckDeps` fixtures add `isLoading: () => false` and `isCheckCurrent: () => true`. Kiro's context harness now leaves loading when its open settles, and its runCheck harness makes a replaced workbook end the Check, as the store will. Three tests gain assertions (the Direction pair known when the cap runs out, the count of a cannot-test probe, and the full adapter rejection). No assertion was weakened.
- **Round 2 fixes, with my own review in place of a third Codex round.** A run counts toward Scenarios_Tried once the port has taken it, even when its answer then fails, because the glossary counts "Scenario_Runs sent". An internal Not_Run is reported only while its rule and the Check are current. Outside a rule's turn, an exception from a store callback reads as "not current" or is dropped, with one fault record, so `checkEnded` is always reported with its real end. `checkRule` reads `isCheckCurrent` first, so a failed binding of an ended Check is stale. When a wait settles but the open goes on, `send` gives the page a turn before it waits again. A pause is reported once, and its resume when the next run is posted. That replaced my round 1 resume after each wait, which a second open could skip. No spec text changes: the design already says `send` posts only when `isLoading` is false, and the `check` state is cleared on `checkEnded`. Two round 1 test assertions became exact (the revisions asked, and each Reference's purpose).

## 2026-11-26: PR #48 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **Bounds and Direction compare the difference as written (round 1, blocking 1).** Decision R8 gave Bounds as `out < lower - tolerance` or `out > upper + tolerance`. For upper 10000000000 and output 10000000000.000002 the output is above the upper value by 0.0000019, more than the tolerance, yet `upper + tolerance` rounds to the output, so the shifted form says it holds and Requirement 9, criterion 6 says it breaks. Kiro changed the Bounds bullet to `lower - out > tolerance` or `out - upper > tolerance` (`design.md` only, requirements.md unchanged). The Direction judge used a shifted form too, against its own design bullet, and now uses the difference.
- **Twelve of Kiro's group 13 tests corrected or strengthened.** Three `toEqual` count checks gain the new `baseline` counter. Three cannot-test checks now expect the cells and reasons narrowing must return. Kiro's Direction tolerance case `1` against `1 - 0.000001` expected no break, but that difference is just above 0.000001 in floating point, and Decision R8 does not compensate, so it now uses an exact difference. The case that expected a pair with a text lower output to hold now expects the judge to refuse it, because that output breaks its own scenario. Kiro's "costs nothing for a middle value that was probed" relied on a cap of 0 moving the pair, which Requirement 11, criterion 10 forbids, so it now uses a used cap of 1. Three weak tests (a Bounds fixture that never broke, the offsetting cap test and the R 0 test) now check the exact result. Round 2 (should fix 4) made the no-note check `toStrictEqual` and made the R 0 test see runs answered from the cache. No assertion was weakened. The owner may want to look at these.
- **An overflowing Totals sum is rounded exactly once (round 2, blocking 1).** Requirement 9, criterion 7 says to sum in rule order, so the expected total stays the in-order floating-point sum, as a spreadsheet adds it (rows 1e16, 1 and -1e16 sum to 0). Only when that sum overflows although every row is finite is the exact sum rounded once instead. A truly unrepresentable sum stays Infinity, a spec gap listed under Follow-ups in PR #48.
- **Distances in the Smallness_Order compare exactly (round 2, blocking 2 and should fix 2).** Each size now carries its exact distance as a bigint in units of 2^-1074 and compares by that one key, so two distances that overflow or round to the same double are still told apart, and the order stays strict and total (Property 19). The design's `totalDistance: number` field stays, and the exact field is an addition, so no spec text changed.
- **A cap of 0 returns a Direction Breaking_Pair unchanged.** Before, `narrowPair` moved the pair with outputs it already knew when the cap was 0. Requirement 11, criterion 10 says to report the first breaking scenario found, unchanged, with "No narrowing was performed."

## 2026-11-26: PR #46 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25.

- **The offsetting pair at the load values is sent (round 1, blocking 3).** With loads (100, -5, 5) the first required pair (X = 100, R = 5) assigns exactly the load values. Decision R7 said a scenario equal to the load scenario is skipped, while Requirement 7, criterion 9 lists that pair first. The pair is compared with its Reference (100, 0, 0), not with the Baseline_Run, so dropping it could miss a break. Under the glossary a Scenario_Run is its list of Input_Assignments, so the pair's three assignments are not the Baseline_Run's empty list and criterion 3 holds. The code already sent it. Kiro changed the Decision R7 bullet "Order of probes" to say so (`design.md` only, requirements.md unchanged), and a test pins it. The cost is one run of budget, and only for a rule with a Load_Derived_Amount. Codex offered this or reusing the Baseline_Run's result. Sending it needs no change to the later controller tasks.
- **Five of Kiro's task 10.1 and 10.3 tests corrected (round 1, blocking 1 and 5).** Kiro's reference `sfc32` in `prng.test.ts` had the same early counter step as the production code, so three tests agreed with the bug. Its step order now matches the published code, and a new test pins the published first words for seed 1, 2, 3, 4 (417285410, 1196253302). Two refund grid cases in `grid.test.ts` expected the member 0, which the glossary leaves out ("a member equal to 0 is left out, because R is above 0"). Their expectations drop the 0. No other assertion changed. The owner may want to look at these.

## 2026-11-26: Owner calls on the PR #43 requirements change and worker_terminated

- **Requirement 4, criteria 6 and 8 (PR #43): approved.** In the owner's words: "The requirements.md change in PR #43 (Requirement 4, criteria 6 and 8, spill cells count as empty and are rejected with the real reason) is approved as is." The change was made under the standing go-ahead (entry "PR #43 review calls" below) and is now the owner's.
- **The unused `worker_terminated` code variant: remove it.** In the owner's words: "Remove the unused worker_terminated code variant (its banner was dropped in IAC-622). If any spec text in .kiro/specs names it, Kiro CLI removes that text; you remove the code and its tests, failing test or type check first where it applies. Do it in its own small PR after group 10 merges." No text under `.kiro/specs` names it on main `d0c3c7c`, so that PR changes code and tests only. The PR uses Linear IAC-624: IAC-622 is done and covered the spec text only.

## 2026-11-26: Three task 8.3 test fixtures changed in task 8.4 (PR #45)

Decided by Claude under the owner's standing go-ahead, Nov 25. AGENTS.md rule 7 says never to edit a test to make it pass, so this is recorded for the owner to review.

- **What happened.** Kiro built task 8.4 (cross checks) and stopped without ticking it, because three of its own task 8.3 tests failed. Each fixture used `Sheet1!C1` as both the watched cell and an input, which Requirement 4, criterion 11 rejects as cell used twice. Task 8.3 had no cross checks, so the tests passed then.
- **The call.** The code is right and the fixtures broke the requirement. In those three tests only, the watched cell moved from `C1` to `G3`, a cell that is no input there. Every assertion is unchanged, and each change carries a comment saying why. Kiro proposed the fix and applied it in commit `0cdc46d`. Kiro also added a labeled test that a watched cell that is also a rejected input gives two issues.
- **Check.** Claude Code's review agrees, and Codex round 1 (head `f474a07`) agrees: "The change was correct and minimal under the recorded standing go-ahead."
- **Two more fixtures, in the review fixes (`953542e`).** Codex round 1 found that the validator missed two overlaps: a Resort Watched_Cell inside its Sort_Block (the block's cells are the pattern's Input_Cells, glossary Rule_Cell_Order) and an Input_Cell inside a Row_Cell range over the cell limit. Two task 8.3 tests named such overlaps by accident, and Codex flagged that their expectations leave out the cell used twice issue. Claude Code moved the overlapping cell in each (the Resort watched cell from `C1` to `G3`, the Totals input from `A1` to `B1`), with every assertion unchanged and a comment on each change. The new behaviour has its own labeled tests in `src/rules/binding/validate.pr45.test.ts`.
- **One assertion changed, in the round 2 fixes (`3ea1d2f`).** Decided by Claude under the owner's standing go-ahead, Nov 25. Kiro's task 8.4 test "rejects a duplicate Input_Cell once, across entries" expected one issue for a cell named three times. It was written when every appearance of a cell merged into one issue. Round 1 (blocking 4) made each list entry its own item, and Codex round 2 (blocking 2) found that the third appearance then lost its duplicate reason, which Requirement 4, criterion 16 ("every reason that applies to it") calls for. Codex and Claude Code's review agree. The test now expects an issue for each later appearance and is renamed to say so. No spec text changes: criteria 10 and 16 already read this way. Claude Code's own round 1 test of an Input_Cell inside a Row_Cell range over the limit also changed: round 2 (blocking 3) names the shared cell rather than the whole range. The owner may want to look at both.

## 2026-11-25: PR #43 review calls

Decided by Claude under the owner's standing go-ahead, Nov 25. Codex round 1 (head `41b27d3`) and Claude Code's own review agree on both. Kiro made the spec text change.

- **Unannotated spill cells: document the limit.** The cell index is built from the model only (Decision R2), so a cell that a dynamic array formula spills into, with no cell of its own and outside every `arrayRange`, reads as `empty`, while spec 1's engine reports a formula. A binding that names such a cell as an Input_Cell or a Sort_Block cell is still rejected, with the reason empty cell instead of formula cell. Exact agreement would need data the model does not hold, and option C of Decision R2 (asking the engine) changes the protocol. design.md Decision R2 and task 5.3 say so.
- **Requirement 4, criteria 6 and 8: an explicit exception (round 2, head `71f34a5`).** Codex round 2 found the documented limit contradicts criteria 6 and 8, which give the reason formula cell for a formula cell; spec 1's owner decision of 2026-11-24 ("Spill cells come from the engine") makes spill cells formulas to spec 1. Each criterion now says that a cell a dynamic array formula spills into, with no cell of its own in the Workbook_Model and outside every array formula range, is an Empty_Cell there and is rejected with the reason empty cell. This is a change to requirements.md made under the standing go-ahead, the first one; the owner may want to review it. Task 8.5's oracle follows the same model-only reading.
- **Lists of cells in task 8.3: count first, then expand each entry on its own sheet.** Each entry of a Bounds or Totals list names its own sheet. Task 8.3 (not yet built) now tells the validator to count the list's entries first, each on its own sheet with its probe and its own issues, and to expand each entry with `expandRange` only when the list's total is at most 1,000. Every bad entry gets its own issue, and a list over the limit gets one too-many-cells issue with the total (Requirement 4.5). `expandList` (one sheet) already counts its whole list after the blocking 1 fix.

## 2026-11-25: Standing go-ahead for spec 2

The owner's words, while away from the laptop: "Also yes, update them. If you're asking me for permission, I think just keep going using best judgment from all sorts of reviews from all sorts of agents and keep going."

- Spec 2 continues group after group without waiting for the owner. Kiro still builds every spec task and writes all spec text (AGENTS.md rule 1); Claude Code runs Kiro, reviews, and writes the review fixes. For a judgment call that would normally stop for the owner, such as a should-fix item that needs spec text, it takes the option that the Codex review and its own review agree on. Kiro makes any spec text change. Each such call is written below as "decided by Claude under the owner's standing go-ahead, Nov 25".
- The hard stops stay: any spend, a new dependency, anything installed on the host, a force push or history rewrite, a main commit that is not Verified, and a secret anywhere. So do the earlier stops for a gate failure that cannot be fixed and a guard block with no obvious fix.

## 2026-11-25: Spec 2 groups 1 and 2 review calls

- **PR #41 (group 1), `loadDerived`: "Kiro pass on this PR".** `ResolvedBinding`'s `loadDerived` is an optional key, left out when there is no Load_Derived_Amount, because `isPlainData` rejects a key whose value is `undefined`. Task 8.3 also re-exports `BindingReasonCode` and `BindingIssue`. Kiro made the spec text change.
- **PR #42 (group 2), worker fault codes: "Yes, use worker codes".** Task 3.2 added `rules_exception` to `FAULT_CODES`, and both worker clients checked worker replies against that list. `WORKER_FAULT_CODES` now holds the seven spec 1 codes, and the clients read only those from a worker, as the design's "Worker protocol ... None. As is" requires. Spec 1's Property 27 generator (`src/testing/arbEventSequence.ts`) drew from `FAULT_CODES`. It now draws from the new `WORKER_FAULT_CODES`, the same seven codes it drew before task 3.2, a spec 1 test edit the owner approved (AGENTS.md rule 7).

## 2026-11-25: Websockets in the dev policy only to the hot-reload server

The owner's call (IAC-623, a PR #36 follow-up), in their words: "go with allowing websockets only to the hot-reload server in the dev policy, not any ws: or wss: address. Change csp.test.ts to match, failing test first, and ship it as a small fix".

- The development `connect-src` is `'self' ws://localhost:5173 ws://127.0.0.1:5173`, the addresses where Vite's hot-reload client opens its websocket. `vite.config.ts` pins the dev server to port 5173 with `strictPort`.
- The assertion in `src/security/csp.test.ts` that the dev policy contains `ws:` is replaced by an exact check, with the owner's approval (AGENTS.md rule 7). The production policy is unchanged.

## 2026-11-25: IAC-620 review calls

Calls asked after the Codex reviews of the IAC-620 spec pass (head `c9b781a`).

- **Resolution_Grid limit (round 2, head `a6261d9`): "Document the limit".** The glossary in spec 2's requirements.md says the Resolution_Grid is an ordered set, but when a Probe_Range's resolution is finer than the spacing of doubles at its magnitude, two series points are the same double. The glossary now says that in this case one value can sit at two neighbouring positions, as the design already says. No behavior changes. This is a requirements.md change, so the pull request waits for the owner's OK on the exact text.

- **Property 36: "Yes, same rule".** The call "Compare without sampleId" covers every sample-versus-file state comparison in `src/client/WorkbookService.samePath.property.test.ts`: spec 1's 20.11 example, Property 36, its shared helper and the other examples. Each leaves `sampleId` out of the comparison and, where the load succeeded (`current` is not null), asserts that it is set for the sample and absent for the file. The checks on load messages, records and call counts stay.
- **Spec 1 tests that pin the old shape: "Yes, update them".** The spec 2 tasks that make an approved change to spec 1 code update the spec 1 assertions that pin the old shape, in the same change (AGENTS.md rule 7). Task 22.2 scopes the button check in `src/app/App.test.tsx` to the sample buttons and checks them against every manifest entry. Task 3.2 updates the exact fault code lists in `src/worker/protocol.test.ts` and the code count in `src/log/safeLog.test.ts`. Task 2.1 gives inline `LoadedWorkbook` literals, such as the one in `src/app/findingsBanner.test.tsx`, the new `model` field.

## 2026-11-25: Worker termination, IAC-620 calls and the lockdown scan

Four calls asked together after the PR #37 round 1 review (group 24, head `704baaa`).

- **Worker termination: "Merge, fix spec later".** A browser `Worker` gives no termination signal, so `worker_terminated` and its banner text cannot occur, though design 13.6 and spec 1 task 24.2 require them. A silent worker already shows the 10-second timeout text, and one that errors shows the generic fault text; requirement 13.1 is met either way. PR #37 merges with this open. A Kiro spec pass on spec 1 removes the termination text from 13.6 and task 24.2, with requirements.md unchanged. Until it lands, the spec on main is wrong on this point.
- **IAC-620 item 1: "Compare without sampleId".** Spec 1's 20.11 example "sample and file are one path" compares the two `WorkbookState` values with `sampleId` left out, and also asserts that `sampleId` is set for the sample and absent for the file.
- **IAC-620 item 4: "Own folder and script".** Spec 2's four `rules-*.spec.ts` browser tests go in their own folder (for example `e2e-rules/`) with their own npm script, so the gate's Playwright run never sees them (Requirements 20.4 and 20.5). The gate and the existing Playwright config stay unchanged.
- **Lockdown scan (PR #36 follow-up): "Tighten to name only".** `src/worker/lockdown.ts` may name and replace the five Disabled_Network_APIs, but a call to one fails the source scan. The owner allows changing the existing assertion in `src/security/sourceScan.test.ts` that let the lockdown call them (AGENTS.md rule 7).

## 2026-11-25: Fix the group 20 review, models included

The Codex review of PR #34 (group 20, head `a113651`) found two defects that Kiro's own tests encode: after an engine failure, a run started a new worker, though the design's client state table lets only the next load do that (Property 27's model expected the restart); and an engine failure kept a leftover import rejection while a later load kept the failure, so the banner could hold two messages against the Error Handling rule "one message built by `describeEngineFailure`" (Property 26's model followed the reducer table, which is silent on both). AGENTS.md rule 7 says to stop when a test looks wrong, so the question went to the owner. The owner's call: "Fix all, edit models".

- Claude Code fixes every blocking and should-fix item of that round, each with a failing test first, and changes the Property 27 and Property 26 models to the design's state table and the one-message rule.
- Blocking 8 (`fetchSample` rejects with the native error) is declined: that rejection is never shown or logged, because `boundedBytes` maps every fetch rejection to a code. The design's rule is that no library error text is shown or logged.

## 2026-11-25: Spec 2 starts after spec 1 group 24

The owner's call on the spec 2 order (IAC-538): "Change it". In the owner's words: "Spec 2 starts after spec 1 group 24 instead of after all of spec 1."

- The spec text change is spec 2's one real spec change. The owner ran it in the Kiro IDE on branch `rules-check-start-after-ui`: in `.kiro/specs/rules-check/tasks.md`, the overview line "run AFTER EVERY SPEC 1 TASK IS BUILT" and task 1.1's stop clause now say "after spec 1 groups 1 to 24 are built"; spec 2 group 28 waits for spec 1 group 25 (the browser harness) and task 29.1 waits for spec 1 task 27.2. `design.md` ("Changes this spec makes to spec 1 code") has matching wording. `requirements.md` is unchanged.
- Build order after spec 1 group 24 merges, in the owner's words: "tasks.md order with the property tests held back: 1.1, 1.2, 2.1, 3.2, 2.2, 3.1, cp 4; 5.1, 5.4, 6.1, 5.3, 6.3, 7.1, 7.2, 8.2, 8.3, 8.4, cp 9; 10.1, 10.3, 11.1, 11.2, 11.3, cp 12; 13.1, 13.3, 13.4, 13.2, 13.5, 14.1, 14.3, 14.5, 14.6, cp 15; 16.1, 16.3 to 16.7, 18.1, 18.2; 19.1, 20.1, 20.4, cp 21; 22.1, 22.2; 23.1 to 23.4. Then 16.2, 27.3, 27.4, 27.1, 27.2 (27.4 proves the refund figures), then the held property tests in tasks.md order, then 24.x, 25.x, cp 26, then 28.x after spec 1 group 25, then 29.1 after spec 1 27.2, then cp 30."
- "Before 22.2, stop for me: I add scripts/samples/ai-built-commission.xlsx."
- The order above leaves out tasks 8.1 and 19.3, which are not property tests (PR #33 review, blocking 4). The owner's call: "Split". Task 8.1 runs just before 8.2, and task 19.3 runs right after 19.1.
- The same review found older defects in spec 2's text that do not come from this change: task 2.2 against spec 1 task 20.11, task 19.1 against task 22.2, the sample ids that task 20.1's event takes, and task 25.2 against the Playwright step of `check_app`. Under the same call, a Kiro spec pass fixes them on its own branch before spec 2 task 1.1 (IAC-620), and this change merges without them.
- This replaces the demo-path map of the decision "Pace rules for the Dec 4 deadline" (rule 4). Spec 1 continues from group 20 after this change merges.

## 2026-11-25: Pace rules for the Dec 4 deadline

In the owner's words, for the rest of spec 1 and all of spec 2:

"1. One Codex round per PR. Fix the blocking and should-fix items from that round, failing test first. Run a second round only if round 1 found a blocking item, and then only on those fixes. Don't fix nits: list them under Follow-ups in the PR description. This starts with PR #32 now."

"2. Checkpoints 23, 26 and 28 have no code. Have Kiro run each one on the same branch right after the group before it (22, 25 and 27), and ship it in that group's PR, with no separate PR or review."

"3. Keep going without waiting for me: overnight, on Thanksgiving, and while I'm at re:Invent from Sunday. Run caffeinate while work is running so the Mac doesn't sleep. The stop list stays the same: a new dependency, spend, missing Verified, a history rewrite, a spec change, or a gate failure you can't fix."

"4. Before spec 2's first task, wait for a demo-path map I'll send you. It will list which spec 2 groups the demo needs (the refund rule, the cannot-test mark, findings in the UI) and the order their dependencies allow. Build those first. Until the map arrives, keep going on spec 1."

"Nothing else changes: Kiro builds spec tasks and spec text, you write the fixes, PRs stay serial, squash merge, Verified check and cleanup as before."

- This replaces the three-round cap for review fixes. Pull requests #14 to #31 had up to three rounds each.

## 2026-11-25: Correct the reference evaluator lines

During the third Codex round of pull request #31, the owner asked to fold in the Property 9 design fix: the design still says the reference evaluator is used in Property 9, which is wrong after the decision "Property 9 follows requirement 7.4". In the owner's words after the merge: "start group 19 with the Property 9 design text (lines 1632 and 1666) in its first Kiro spec pass. Keep the task 20.1 counter carry."

- The two lines are in the design's Testing Strategy: the reference evaluator bullet ("used only in Property 5 and 9") and "Limits of the tests" ("Property 9 and 13 compare the engine with itself or with a small reference evaluator"). Only Property 5 (`src/engine/loadFidelity.property.test.ts`) uses the evaluator.
- Kiro writes the change on the group 19 branch. Spec text only, no code change; `requirements.md` is unchanged.
- Still carried to task 20.1: the client's request counter starts at 1, so id 0 stays the id of a malformed message.

## 2026-11-25: Carry PR #30 round 3 items into the next spec pass

After the third Codex round of pull request #30, the owner wrote: "Yes, squash-merge PR #30 at 534991f. Then check main shows Verified, delete the branches, fetch with prune, gate main, and start group 18 under the same goal rules. Carry Nit 2 and the Properties 23 and 31 design text into the next Kiro spec pass."

Nit 2 of round 3: Properties 4, 11, 12, 13, 14, 15, 18 and 31 assert coverage counts that depend on the random sample (Codex found no failing seed and did not estimate rates). The Properties 23 and 31 design text does not yet mention the volatile-name case that the decision "Lookup arguments that use volatile names" added to tasks 16.3 and 17.15. Kiro writes both into the spec on the group 18 branch, and the Nit 2 work becomes task 18.3.

## 2026-11-25: Lookup arguments that use volatile names

The owner was asked, for pull request #30 (Codex round 2, blocking 1 follow-up): "A gap Kiro found in today's 'Lookup arguments that read volatile cells' decision: the design still says 'A volatile function reached only through a defined name is not looked for.' So MATCH(2,A1:A3,M) with a name M = IF(RAND()<0.5,"",0) is still evaluated at load, and fresh loads can disagree on matchEmptyText, the same 7.4 break as blocking 1. Should a lookup argument that uses a name whose definition calls a volatile function, directly or through other names, also count as volatile?" The label they chose:

"Yes, count it (Recommended)"

The option text:

"An argument that uses a name whose definition chain calls RAND, RANDBETWEEN, NOW or TODAY is treated like a volatile argument: no matchEmptyText mark and no order check. The cell already gets volatileViaName, so it stays cannotTest. 7.4 then holds for names too. Kiro updates the design sentence and tasks 16.1, 16.3 and 17.15. Cost: the name expansion result is read per argument, not only per cell."

## 2026-11-25: Lookup arguments that read volatile cells

The owner was asked, for pull request #30 (Codex round 2, blocking 1): "MATCH(2,A1:A3,H1) with H1 = IF(RAND()<0.5,"",0). The analyzer evaluates H1 at load, so one fresh load adds the matchEmptyText reason and another does not. The cell is cannotTest either way, through its volatile precedent; only the reason list differs. The same holds for a lookup warning over keys computed from RAND. This breaks 7.4 exactly, but needs a random value choosing a lookup mode or keys. What rule?" The label they chose:

"Skip like volatile args (Recommended)"

The option text:

"An argument that reads a cell with a volatile reason (own or upstream) is treated like a volatile argument: no matchEmptyText mark and no order check. 7.4 then holds exactly. Cost: the volatile marks must be known before own reasons are collected, so analysis gains a pass, and Kiro writes the spec text."

## 2026-11-25: Import notices travel in the load message

The owner was asked, for pull request #30 (Codex round 2, blocking 2): "The worker load message in the design and src/worker/protocol.ts carries only model, but task 17.5 has the facade take the import notices (pivot, macro, link) passed in with the model. As specified, group 18's host would load a workbook without its notices. Where should notices travel?" The label they chose:

"In the load message (Recommended)"

The option text:

"The load message becomes { type: 'load', model, notices }, and the host passes the notices to facade.load, which already orders them with the engine Findings. Kiro updates the design protocol and task 18.1, and group 18 builds it. Cost: a protocol type change."

## 2026-11-25: Qualify the volatile MATCH sentence in the design

The owner was asked, for pull request #30 (Codex round 2, nit 1): "The carried design text after MATCH(RAND(),A1:A3,"") says 'the same call' warns on unsorted data, but your volatile-argument decision suppresses that warning (the empty-text mark still applies). May Kiro qualify that sentence to describe a call without a volatile argument?" The label they chose:

"Yes, qualify it (Recommended)"

The option text:

"Kiro edits that one sentence in design.md to match the approved volatile-argument rule. No behavior change."

## 2026-11-25: Property 10 exempts any volatile reach

The owner was asked, for pull request #30 (round 1 follow-up): "A cell that reads a volatile cell and also another cannot-test cell carries one upstream reason, which may name the other cell. Your rule exempts only cells with a volatile reason, so it would require that cell's value to stay equal, though RAND can change it. The test currently avoids building that shape. How should the rule read?" The label they chose:

"Exempt any volatile reach (Recommended)"

The option text:

"The value exemption covers any formula cell that reads a cell with a volatile reason through any chain, whatever its own upstream reason names. Kiro updates Property 10 and task 17.8; the generator then builds the two-root shape."

## 2026-11-25: Sheet-scoped names with OFFSET

The owner was asked, for pull request #30 (found by Kiro in task 17.16): "A formula that uses a sheet-scoped defined name together with OFFSET (for example Rate+OFFSET(A1,1,0), where Rate is local to Sheet1) makes HyperFormula 3.5.0 throw 'There is no AST with such key in the cache'. It throws in addNamedExpression, which our loader calls after the build. Passing the name to buildFromSheets throws too. A workbook-scoped name, INDEX in place of OFFSET, or the two in separate cells all load. Kiro found this in 17.16 and kept it out of its generator without a decision. Sheet-scoped names and OFFSET are both common in real workbooks, so this is more likely than the SORT cycle. One probe shows a workaround: leave that cell empty at build, add the names, then write the formula, and it loads with the right value. What should the rule be?" The label they chose:

"Write them after names (Recommended)"

The option text:

"Kiro adds a design load step: a formula cell whose text uses a sheet-scoped name and calls OFFSET is built empty, then written in one batch after every name is added, before the spill re-set of step 5. I implement it with a failing test first, pin the throw and the workaround through the adapter, and drop the generator exclusion. Cost: a spec change and a new load path tested by one probe so far; if more shapes turn up, they would come back to you."

## 2026-11-25: Property 9 follows requirement 7.4

The owner was asked, for pull request #30 (Codex round 1, blocking 2): "Requirement 7.4 says a run's results equal those of loading the workbook again and running the same request. Design Property 9 and task 17.7 instead use a fresh load with the inputs already written into the constants. The two differ when a mark depends on load-time values. Example: B1 = MATCH(2,A1:A3,H1), where H1 = IF(C1=0,"",0) and C1 is 0 at load, so B1 carries the matchEmptyText mark (11.18). A run that assigns C1 = 1 keeps that mark and returns cannotTest, but the pre-written model loads with C1 = 1, so B1 has no mark and returns 2. The test's generator has no lookups, so it never sees this. Which reference should Property 9 use?" The label they chose:

"Follow 7.4 (Recommended)"

The option text:

"Kiro rewrites Property 9 and task 17.7: the reference is a fresh load of the original model, then the same request. I change the test to match and add lookups to its generator, with a named example of the MATCH case. Cost: the property no longer checks recalculation against a model with the inputs built in; Property 10 and the run unit tests still cover writes."

## 2026-11-25: Property 10 compares content and stable values

The owner was asked, for pull request #30 (Codex round 1, blocking 3): "Property 10 says the full set of cell values of every sheet is equal before and after any valid run. Volatile formulas break that: B1 = A1+RAND() recalculates when a run writes and restores A1, so its raw value changes even though the restore is correct. The test excludes volatile formulas from its generator, which the property text does not allow. What should Property 10 compare?" The label they chose:

"Content, plus stable values (Recommended)"

The option text:

"Kiro qualifies Property 10 and task 17.8: the serialized content of every cell is equal, and the value of every cell is equal except formula cells carrying a volatile mark (own or upstream), whose public result stays cannotTest. I add volatile formulas to the generator and test exactly that. Cost: a volatile cell's raw value is not checked, because it cannot be."

## 2026-11-25: Cyclic spill read as an array

The owner was asked, for group 17 (found by Property 4 on the gate of 0c354d0): HyperFormula 3.5.0's buildFromSheets throws an internal 'Error: Unknown array' when one formula spills over its own range (A1 = SORT(A1:A3), a cycle) and another formula reads that range as an array (B15 = A1:A3). SUM(A1:A3) in that spot loads fine. Today that load becomes load_exception, and the user sees 'The engine stopped because of an internal fault. Open the file again', which fails the same way every time. Property 4 says 'for any workbook model'. What should the rule be? The label they chose:

"Accept as load fault (Recommended)"

The option text:

"Keep the load_exception behavior. Kiro adds one design sentence and a Property 4 qualifier naming this library limit. I pin the throw through the adapter in hyperformulaFacts.test.ts, add a named example test (the load throws and the old workbook stays active), keep the shape out of the shared generator, and file a Linear issue. Cost: a rare cyclic-spill workbook cannot be opened, with a generic message."

- The generator that makes this shape is Property 4's own formula pool in `src/engine/formulaText.property.test.ts`, not the shared `arbWorkbookModel`, so the exclusion goes there.

## 2026-11-25: Claude Code writes review fixes

To save Kiro credits, the owner changed who writes fixes, starting during group 17. In the owner's words:

"Kiro CLI still builds every spec task (each tasks.md subtask, one per commit), and any spec text change still goes through Kiro. That stays exactly as it is, including the group 17 run in progress."

"Everything after that is yours to write yourself, directly in the repo, without calling kiro-cli: fixes for Codex review findings (blocking, should-fix and nits, every round, as before), items carried into the next group, gate failures, and small follow-ups. This replaces the earlier rule that you never write app code or tests, for fixes only."

"For each fix: write a failing test first that reproduces the finding, then the fix, then run the gate in the container."

"Don't edit .kiro/specs yourself; if a fix needs spec text to change, stop and ask."

- This narrows AGENTS.md rule 1 and the 2026-11-11 tools decision for fixes only. The Kiro writeup names Claude Code as the author of these fixes.
- Before this date, every review fix on pull requests #14 to #29 and the carried items commit on the group 17 branch were written by Kiro.

## 2026-11-25: Computed lookup ranges

The owner was asked, for pull request #29 (nested lookup, confirmed by Kiro): in `=FILTER(B1:B3,B1:B3>=MATCH(2,A1:A3*1,1))` FILTER makes the engine compute `A1:A3*1` as a 3-value array, but the analyzer evaluates `=A1:A3*1` alone and gets the scalar 3, so it judges a 1-value vector and misses the unsorted 3,1,2. What rule should lookup analysis use for a computed (non-reference) range argument? The label they chose:

"ARRAYFORMULA, else skip (Recommended)"

The option text:

"Evaluate a computed range argument wrapped in ARRAYFORMULA(...) so it yields the array; Kiro first pins whether that matches FILTER's array mode in HyperFormula 3.5.0. If it does not, fall back to skipping the order check for computed ranges and say so in the design. Design and task 16.3 text change; requirements.md unchanged. Cost: one more engine fact to rely on; the fallback misses warnings on computed vectors."

- A computed range argument is evaluated as `ARRAYFORMULA(...)`. The pin held (`calculateFormula('=ARRAYFORMULA(A1:A3*1)')` returns the same three values), so the fallback is not used. Design "Lookup analysis" and task 16.3 say so, and `lookups.round1b.test.ts` ("decision A") tests it.

## 2026-11-25: Volatile lookup arguments

The owner was asked, for pull request #29 (confirmed): for `MATCH(2,$A$1:$A$3,RANDBETWEEN(0,1))` copied down, the analyzer draws `RANDBETWEEN` once and shares that draw across all copies, so a cell's warning may not match the mode its own load used. The cells already carry the volatile mark. What should lookup analysis do? The label they chose:

"Skip volatile calls (Recommended)"

The option text:

"Skip the order check for a lookup call whose arguments contain a volatile function; the cell is already marked volatile, so it is unprovable anyway. Design and task 16.3 text change; requirements.md unchanged. Cost: no lookup warning on those calls."

- A lookup call with `RAND`, `RANDBETWEEN`, `NOW` or `TODAY` in any argument gets no order check and its arguments are not evaluated by the lookup analysis. The volatile marks are unchanged. Test: `lookups.round1b.test.ts` ("decision B").

## 2026-11-25: Rectangular lookup modes

The owner was asked, for pull request #29 (matrix-valued mode, confirmed): for `MATCH(2,A1:A3,$H$2:$I$3)` HyperFormula returns `#VALUE!` whatever H2 holds, but the analyzer reads H2 (0 = exact, no warning; 1 = warning). What rule? The label they chose:

"Follow the engine (Recommended)"

The option text:

"A rectangular mode argument counts as an error-valued mode, like the engine's #VALUE!, so the existing 11.12 rule applies (warn when the keys are unsorted). Design and task 16.3 text change. Cost: a cell already showing #VALUE! can also get a lookup warning."

- An argument that evaluates to a matrix of more than one cell reads as an error value in the shared evaluator, so H2 = 0 and H2 = 1 give the same outcome. Test: `lookups.round1b.test.ts` ("decision C").

## 2026-11-25: analyze returns loadContent

The owner was asked, for pull request #29 (analyze result): design load step 6 says `analyze` returns `loadContent` with its metadata, but `analyze` returns six keys without it (the map is on `LoadedWorkbook`, where the run design's restore step reads it). Which way? The label they chose:

"Return it (Recommended)"

The option text:

"analyze returns loaded.loadContent by reference, as design step 6 says. One line, no copy, no spec edit."

- `analyze` returns `loaded.loadContent` itself, not a copy. Test: `lookups.round1b.test.ts` ("decision D"). No spec edit.

## 2026-11-24: Spill cells come from the engine

The owner was asked how to proceed after pull request #28 review round 5 found that guessing each spill's size by evaluating its formula alone at A1 gives wrong answers for a blocked spill, a `ROW()`-dependent spill, a spill under a one-cell array reference, and a spill with one match or none. The label they chose:

"Round 6: ask the engine (Recommended)"

The option text:

"Drop the size guess. A cell's kind is the model's kind first; a cell the model does not list counts as a formula only if the live engine reports it as part of an array (isCellPartOfArray), and the 9.8 array mark uses the same engine check on anchors. Tasks 15.3, 16.1, 16.4 and 17.1 and the design follow; requirements.md unchanged. Removes the whole class, and stays right when a scenario changes a spill's size. Cost: validation needs the engine instance (the worker has it), plus one more Codex round."

- `LoadedWorkbook` has `cellKind(sheet, address)` and `holdsArrayFormula(sheet, address)`, both reading the live engine for cells the model does not list. The standalone-size spill boxes are removed.

## 2026-11-24: Name bodies resolve at workbook scope

Owner's words, when asked what should change after the container showed that HyperFormula 3.5.0 computes `=PayRate` as 20 (the body uses the workbook `BaseRate`) with workbook `BaseRate` 10, sheet-local `BaseRate` 1 and sheet-local `PayRate` of `BaseRate*2`, in every load order, while Coldspot's name walk resolved the local `BaseRate` (value 2) and missed `RAND()` if the workbook `BaseRate` is volatile, against requirement 9.17 (pull request #28, review round 2, blocking 1). The label they chose:

"Walk follows engine (Recommended)"

The option text:

"Inside a name's definition, the walk resolves names at workbook scope, as HyperFormula does; direct references in cells stay local-first. Design name-walk text and task 16.1 change; requirements.md unchanged. Cost: on such workbooks the value differs from Excel (which would use the local name), and Coldspot says nothing about that."

- The name walk resolves a name inside any definition at workbook scope only; a name written in a cell is still local first. Design "Scope: workbook versus sheet" and tasks 9.1 and 16.1 say so, and `names.ts`, the table shape reader and the reference walks follow it. requirements.md is unchanged.

## 2026-11-24: Re-set spill formulas after names load

Owner's words, when asked what the loader should do after the container showed that, with workbook `Cutoff` 100 and sheet-local `Cutoff` of `S!$C$1` (C1 = 2), a multi-row `=FILTER(A2:A4,A2:A4>Cutoff)` loads as #N/A and stays #N/A after C1 changes, while a scalar `=SUM(FILTER(...))` is correct and passing names at build time loads the right value but still does not update (pull request #28, review round 2, blocking 2). The label they chose:

"Re-set spill formulas (Recommended)"

The option text:

"After all names are added, the loader writes each array (spill) formula back into its anchor cell so HyperFormula rebuilds its dependencies; a test checks 3,5 on load and 5 after C1=4. Design load steps and task 15.3 change. Unverified: if re-setting does not fix it, Kiro stops and reports, and I come back to you."

- After every name is added, `loadWorkbook` writes each formula cell that the engine reports as part of an array (its array check, `isCellPartOfArray`, selects the formulas to re-set, whether or not the model has an `arrayRange`) back into its anchor cell with its loaded content. A scalar formula stored with a one-cell `arrayRange` is not written. Design load step 5 and task 15.3 say so. `loadContent` and `cellKinds` are not changed by it.

## 2026-11-24: Lookup mode at the formula cell

Owner's words, when asked what task 16.3 should do because `calculateFormula` always evaluates at A1 and HyperFormula 3.5.0 has no variant that takes an address, so `=ROW()` gives 1 anywhere and a `MATCH` mode argument such as `INDEX($H$1:$H$20,ROW(),1)` copied down reads H1 instead of its own row (pull request #28, review round 2, blocking 3). The label they chose:

"Substitute ROW/COLUMN (Recommended)"

The option text:

"Before evaluating an argument, 16.3 replaces argument-less ROW() and COLUMN() with the origin cell's row and column numbers. Design (lookup analysis) and task 16.3 text change now; the code comes with 16.3. Cost: other position-dependent forms (for example INDIRECT in R1C1 relative style) stay wrong; none named in the spec."

- Task 16.3 replaces argument-less `ROW()` and `COLUMN()` in an argument with the numbers of the formula cell before it calls `calculateFormula`. Design lookup analysis and task 16.3 say so, with two added unit test cases. No code changed.

## 2026-11-24: Restore constants from loadContent

Owner's words, when asked whether task 17.4 and design run step 6 should point at `LoadedWorkbook.loadContent`, since round 1 added it (the exact content each constant was loaded with) but both still said to restore from `cellKinds`, which now holds only the kind (pull request #28, review round 2). The label they chose:

"Point at loadContent (Recommended)"

The option text:

"Kiro edits task 17.4 and design run step 6 to restore and verify from loadContent. Spec text only; requirements.md unchanged."

- Task 17.4 and design run step 6 restore and verify each overwritten constant from `LoadedWorkbook.loadContent`. Spec text only.

## 2026-11-24: Non-finite engine numbers

Owner's words, when asked what a non-finite engine value should become, after HyperFormula 3.5.0 read a finite stored number below about 1e-290 in magnitude (for example 1E-300) back as NaN and about 1.8e308 as Infinity, and no requirement said what the user sees (pull request #28, review round 1, blocking 3). The label they chose:

"Engine #NUM! error (Recommended)"

The option text:

"Map a NaN or infinite engine value to the error result `#NUM!` (Excel's own code for numbers it cannot represent). Users see an error value on that cell like any other, and the plain-data check holds. Spec edit in design (result mapping) and task 15.1; requirements.md unchanged. Cost: 1E-300 shows #NUM! even though Excel would show the number."

- A number that is NaN, Infinity or -Infinity becomes the error result `#NUM!` in the adapter and in `toCellResult`, each element of a `calculateFormula` matrix included. Design "Finding" notes and tasks 15.1 and 15.4 say so. requirements.md is unchanged.

## 2026-11-24: Defined name formula prefixes

Owner's words, when asked which rule applies to a defined name's definition, since design load step 2 passed it to HyperFormula as `'=' + Ref` (raw) while cell formulas get `toEngineFormula`, which strips the `_xlfn.` prefix, and the code applied it to names too (pull request #28, review round 1, blocking 5). The label they chose:

"Normalize like cells (Recommended)"

The option text:

"Keep Kiro's behavior and change design step 2 to say definitions get the same `toEngineFormula` as cell formulas, with a named-formula test. Consistent: the same function behaves the same in a cell and in a name. Spec edit in design only."

- A name definition is passed as `'=' + toEngineFormula(Ref)`, the same as a cell formula. Design load step 2 says so, and a named-formula test checks that a name defined as `_xlfn.XLOOKUP(...)` gives the same value as the call in a cell. The code did not change for this decision.

## 2026-11-24: Sheet allocation limit

Owner's words, when asked how to count a sheet's array allocation in design "Load limits" when task 15.2's example (a lone `XFD1048576` cell fails `too_large`) did not match the design's counting rule. The label they chose:

"Keep design rule (Recommended)"

The option text:

"Kiro fixes task 15.2's example: the lone XFD1048576 cell loads (1 064 960 slots), and the too_large test uses a sheet over 2 000 000 (for example 123 rows reaching column XFD). Also corrects the design sentence that implies the lone cell fails, and pins in a test that loading it works in the container. Cost: a sparse far-corner sheet costs about a million row arrays in HyperFormula; time and memory unmeasured until that test runs."

- The counting rule stays: rows up to the last used row plus the sum of used row lengths, limit 2 000 000. A lone cell at `XFD1048576` counts 1 064 960 slots and loads. Task 15.2 and design "Load limits" now say so, and the `too_large` test uses 123 rows that each reach `XFD` (2 015 355 slots). requirements.md is unchanged.

## 2026-11-24: HyperFormula address mapping

Owner's words, when told that a lone cell at `XFD1048576` ran HyperFormula out of memory under its default address mapping (one run, 4 GB), while `DenseSparseChooseBasedOnThreshold(0.8)` built it in 40 ms with 60 MB heap and `AlwaysSparse` in 38 ms with 60 MB (one run each). The label they chose:

"Threshold policy (Recommended)"

The option text:

"Design step 4 and task 15.1 set `chooseAddressMappingPolicy: new DenseSparseChooseBasedOnThreshold(0.8)` (dense for well-filled sheets, sparse for sparse ones), with a test that the lone cell loads. Keep the design's counting rule and your earlier choice; task 15.2's example becomes 'loads'. Cost: two spec edits, and a dense-sheet speed check left for task 25.6."

- The engine config sets the threshold policy, held as plain data in `config.ts` and built into the policy object by the adapter. A pin test builds the lone cell through the adapter. Speed on dense sheets under this policy is not measured; task 25.6 times one. requirements.md is unchanged.

## 2026-11-24: Read the zip entries on every import

Owner's words, when asked how to reconcile task 13.8 and design step 6 (which said `CFB.read` runs only when a package feature exists) with the importer (which reads the entries on every zip; review round 2, blocking 5, pull request #26). The option they chose read: "Kiro edits design step 6 and task 13.8 to say the entries are always read, for CRC, shared formulas and data tables, and names the double inflate as a cost that task 25.6 measures. requirements.md unchanged."

"Change spec text"

- Design steps 6 and 7 and task 13.8 now say the entries are always read through `CFB.read`, for the CRC check, shared formulas, data tables, formula text decoding, the local-size copy and the package features. SheetJS then inflates the archive a second time. The cost is not measured; task 25.6 now times both passes against the 30 second limit. requirements.md and the code are unchanged.

## 2026-11-24: Excel data tables

Owner's words, when asked how the importer should model data-table cells (review round 1, blocking 3, pull request #26). The option they chose read: "Give each data-table cell the formula text Excel shows, `TABLE(rowInput,colInput)`. HyperFormula does not support TABLE, so the existing rules mark it Cannot_Test as an unsupported function, and its dependents get the upstream mark."

"Load as TABLE() formula"

- Every cell of an Excel What-If data table range loads as a formula cell with that text, never as a constant, so a scenario run cannot take a computed table for inputs. design.md carries the text mapping. requirements.md is unchanged.

## 2026-11-24: Import request file buffer is the one exception to the plain-data check

Owner's words:

"Q4 Task 11.1: change tasks.md so the import request's file buffer is the one named exception to the plain-data check. Do this before task 11.1."

- Task 11.1 (tasks.md) now names `ImportRequest.bytes`, an `ArrayBuffer` posted to the Import_Worker as a transfer, as the one exception. Every other valid protocol message passes `isPlainData`; a `run` request carrying an invalid input (`NaN`, `Infinity`, an explicit `undefined` sheet value) is still structured-clone safe and is tested through the rejection path (task 17.1), not through `isPlainData`. For an `ImportRequest`, the message without `bytes` passes and `bytes` is an `ArrayBuffer`. A new unit-test clause checks that any other `ArrayBuffer` or typed array still fails.
- design.md carries the same exception in one clause each: the boundary rules (structured-clone-safe types) and the note on `bytes` under the protocol types.
- `isPlainData` is not widened, and no code changed. requirements.md is unchanged: 4.3 (the Workbook_Model is plain data) holds as before.

## 2026-11-24: #GETTING_DATA not added to the error-code type (accepted for later)

Owner's words, first answer:

"Q2 #GETTING_DATA: add it to the error-code type in design.md so it can be reported. Do this before group 15."

Context, not the owner's words: Kiro then found that HyperFormula 3.5.0 has no #GETTING_DATA error, so a typed #GETTING_DATA loads as text and no Finding or Cell_Result can carry it as an error code. Three options were put to the owner. Option B read: "Treat it like #NULL!. Don't add it to ErrorCode, extend the 15.4 exception to cover it, and record it under "Accepted for later". This is the smallest change and matches your round 4 #NULL! decision, but it reverses your Q2 answer."

Owner's words, choosing option B:

"sure B"

- `ErrorCode`, the 10.7 table and its counts are unchanged.
- Task 15.4 has one exception line for a typed `#NULL!`. It now covers a typed `#GETTING_DATA` too: both load into the engine as their text, so the read-back assertion expects text for those two codes. The `#NULL!` clause in task 15.3 names `#GETTING_DATA` as well.
- The design sentence near the 10.7 table, "Any code in `ErrorLiteral` can also come from an error value that the workbook holds as a constant (10.1)", now excepts `#NULL!` and `#GETTING_DATA`, which the engine loads as text.
- A typed `#GETTING_DATA`, like a typed `#NULL!`, is accepted for later.

## 2026-11-24: Typed #NULL! constants accepted for later (pull request #19)

Owner's words, after review round 4:

"Drop 10.9. Typed #NULL! constants are accepted for later: list them under "Accepted for later" in the PR body with the hyperformulaFacts test as the evidence, and give task 15.4 a one-line exception that a typed #NULL! loads as text. Keep the facts test."

- Criterion 10.9 was removed from the requirements, with every passage that was added for it in the design and the tasks. The two entries below that mention 10.9 are superseded on that point. Task 15.4 has the one-line exception that a typed `#NULL!` constant loads as the text "#NULL!" (`src/engine/hyperformulaFacts.test.ts` is unchanged).

## 2026-11-24: Finding wording approved (pull request #19)

Owner's words, first approval, given ahead of the third review round:

"PR #19 approval, given ahead of Codex round 3:
1. The revised wording texts, as in the PR body (for example "This cell shows #DIV/0!, which means this cell or a cell it depends on has a division by zero error.").
2. A cell holding a typed error constant gets no error-value finding, but a formula that reads it does.
3. A cell downstream of a cycle gets the code it actually shows, and no finding if its value isn't an error (for example =IFERROR(A1,0))."

Owner's words, second approval, after review round 3:

"Extra round, yes. I approve both wording changes as you wrote them (10.1 "...when its own value is an error" and the #CYCLE! "such as" text)."

The two wording changes approved there are:
- Criterion 10.1: "...and a formula that reads it gets one when its own value is an error."
- The #CYCLE! explanation: "this cell or a cell it depends on has a cycle error, such as a formula that uses its own result, directly or through other cells".

- Requirements 10.1 and 10.7 and design Decision 5 carry exactly these texts. The wording drafted in the entry below is approved.
- HyperFormula 3.5.0 cannot hold a `#NULL!` constant as an error (checked in `src/engine/hyperformulaFacts.test.ts`), so requirement 10.9 marks the formulas that depend on such a constant with the existing "depends on" reason. This follows from criterion 2 and is a spec consequence, not new wording for a Finding.

## 2026-11-24: Finding wording for error values and circular references

Owner's words: "Q3 Finding wording: Kiro drafts the message text for error-value and circular-reference findings in the spec. Pavan approves the wording in the PR before task 16.2."

- Design Decision 5 gets the exact texts for the `errorValue` Finding (one template, `This cell shows CODE, which means EXPLANATION.`, with an explanation for each of the ten codes, each worded to be true whatever the source of the code: a formula in the cell, a formula in a cell it depends on, or an error constant that the workbook holds) and the `circularReference` Finding (one text for a cell that refers to itself, one for a group of two or more cells, cells listed in tab order of the sheets, then by row and column number).
- Requirements 10.7 and 10.8 pin the texts in EARS form. Criterion 10.1 and 10.3 say that a cell in a cycle is reported by the circular-reference Finding and by no error-value Finding, and that a cell that only depends on a cycle gets the code it shows, or no Finding when its value is not an error. A cell that holds an error as a constant gets no error-value Finding, and a formula that reads it gets one when its own value is an error (a `#NULL!` constant is the exception of 10.9: the engine holds it as text, so its readers are marked and get none). A cycle through a defined name is reported with workbook cells only. The wording checks (no spreadsheet program, no dash) apply to the fixed words, and workbook sheet names appear exactly as the workbook has them. The design sentence that said every message text is in the Decision 5 table now points to both tables.
- Task 16.2 names the builders in `src/model/findings.ts` and the tests: each exact text, verbatim sheet names, tab order against the engine's sheet id, inherited errors, imported error constants, dependents of a cycle, a cycle through a defined name and one-cell and multi-loop cycles. The wording was a draft until the owner approved it in the pull request, which the entry above records.
- Spec only: no code, no tests, no change to any task checkbox. This describes the scope of the original wording change only; the reviewed commit later added nine characterization tests.

## 2026-11-24: block log records no command text

Owner's words: "stop patching redaction. Have Kiro change the block log to record only the command's
first word, the rule it broke, a short hash and the time, never the command text."

- Each block appends one line to the git-ignored `local/guard-blocks.log`: UTC time, the block
  reason, the first word and a short hash, separated by tabs. Nothing else from the command or the
  raw hook input is written.
- The first word is kept only if it is 1 to 32 characters from `A-Za-z0-9_./-` with no `=`;
  otherwise `(other)`, and `(unreadable)` when the input could not be read. The hash is the first 12
  hex characters of the SHA-256 of the command, or `nohash` if no hash tool works. The hash only
  groups repeats; a short, guessable command could be recovered from it by guessing.
- The redaction code and its rules are removed. The old redaction tests stay, each now checking
  that the secret and the rest of the command are absent from the line.
- This supersedes the redaction statements in the 2026-11-23 entry "narrow host shell form, block log
  and guard eval". That entry is not rewritten.

## 2026-11-23: guard eval pending file is local and triaged

Owner's words: "git-ignore the pending file, like the block log. Add a triage step: before any
pending entry becomes a case, you [Claude Code, the reviewing session] mark each one real miss or
by design, with a one-line reason, and Kiro writes cases only from real misses. Put that loop in
the README note in a line or two."

- `scripts/guard-cases-pending.tsv` is git-ignored (one anchored line in `.gitignore`).
- `scripts/guard-ai-eval.sh` writes each entry as `untriaged`. Claude Code sets `real` or
  `by-design` with a one-line reason. Kiro writes a case only from a `real` entry, fixes the guard,
  then deletes the entry. `by-design` entries stay so the eval does not suggest them again.
- The loop is described in `.kiro/hooks/README.md`.

## 2026-11-23: narrow host shell form, block log and guard eval

Owner's words: "switch the guard to the narrow form and add a learning loop with a simple eval,
without hurting the Kiro flows judges will see". The guard stays deterministic: no AI inside the hook.

- `guard-shell.sh` passes only `docker compose run --rm dev` followed by plain words (`A-Za-z0-9_-./:=,+@%`)
  and single-quoted runs. Pipes, redirects, `;`, `&&`, double quotes, `$`, comments, backslashes,
  newlines and the rest are blocked, and the old scanner (comments, `$'...'`, backslash-newline,
  redirect allowlist, `${...}` checks) is gone. Kiro puts anything complex inside `sh -c '...'`
  (`.kiro/steering/tech.md`, "How Kiro runs commands").
- Readers: jq reads one top-level object and checks its exit status; the no-jq reader blocks any
  backslash, trailing commas and a `command` key outside `tool_input`; both block a NUL byte.
- Learning loop: every block is appended to the git-ignored `local/guard-blocks.log` with secrets
  redacted. Every new bypass or false block becomes a case in `scripts/guard-cases.tsv` before its
  fix, and `scripts/test-hooks.sh` (so the gate) runs every case. `scripts/guard-ai-eval.sh` is the
  owner's on-demand Codex eval.
- Limits: a text check, not a shell parser; anything inside the container (and inside `sh -c '...'`)
  is not checked; another tool is not covered.

## 2026-11-23: the host shell guard stays strict for every agent

Owner's words: "keep the guard strict: the reviewer agent and IDE chats stay blocked from host commands"

The hook applies to every agent and chat in this workspace, so the reviewer sub-agent and Kiro IDE
chats cannot run host git or other host commands. They read files with the file tools instead.

## 2026-11-23: host shell is container only

Owner's words: "a guard that blocks every host shell command except docker compose run --rm dev ...,
including redirects like `cat > file`"

Cause (IAC-517): in a headless kiro-cli run, `cat > /tmp/edit.py 2>/dev/null; echo skip` ran on the
host. `guard-shell.sh` was a blocklist and exited 0 because `cat` and `echo` were not on it, and
kiro-cli 3.5.0 then allowed its built-in read-only commands without a prompt, so the allow list in
`coldspot.json` never had to match.

What changed:
- `.kiro/agents/coldspot.json` now has two shell rules, an allow for
  `docker compose run --rm dev *` and a deny for `*` that excludes it (the shape `reviewer.json`
  uses). The subagent rule and the tools list are unchanged.
- `guard-shell.sh` is an allowlist. Every segment must start with
  `docker compose run --rm dev ` and a command. Host redirects (except `/dev/null` and descriptor
  copies), `$(`, backticks, `<(`, `>(`, a leading `VAR=value` and wrappers are blocked. The old
  per-tool blocklist, the nested shell and script checks and the git commit message check were
  removed, because every host command, git included, is now blocked.
- `scripts/test-hooks.sh` expects the new results. Existing guard tests that expected 0 for host
  commands now expect 2.

Limits:
- Anything inside the container is not checked.
- An agent that edits `compose.yaml` could add a host mount.
- Hooks and agent rules are Kiro features, so another tool is not covered.
- The hook applies to every agent in this workspace. The reviewer sub-agent and Kiro IDE sessions
  can no longer run host git commands such as `git diff`.
- The guard is a text check, not a shell parser, and does not look into aliases or functions.

## 2026-11-23: Chromium runs without its sandbox in the dev container

Owner's words: "accept --no-sandbox inside the container"

Playwright 1.64.1 adds `--no-sandbox` to Chromium unless `chromiumSandbox` is `true`, and a launch
with `chromiumSandbox: true` in the dev image fails with "Chromium sandboxing failed!". The
container is the isolation boundary, and it mounts the repo read and write, so a renderer exploit
would reach the repo. Tests therefore load only local pages and never visit an untrusted site.

## 2026-11-23: the gate runs the full e2e suite

Owner's words: "keep the full e2e suite in the gate"

The gate's app check runs `npm run test:e2e` after the unit tests, so every browser test added
later decides the gate. The gate therefore needs the dev image with Chromium.

## 2026-11-23: TypeScript 7 for typecheck, TypeScript 6 API for the linter

Owner's words: "TypeScript 7.0.2 runs typecheck. typescript-eslint 8.74.0 supports only
TypeScript below 6.1, so the TS 6 API is installed as @typescript/typescript6 6.0.2 under the
typescript name for the linter."

In `package.json`, TypeScript 7.0.2 is the `typescript7` alias (`npm:typescript@7.0.2`) and the
`typecheck` script calls `node node_modules/typescript7/bin/tsc --noEmit`, because the `tsc` link
in `node_modules/.bin` resolves to TypeScript 6.0.3, a dependency of `@typescript/typescript6`.
The `typescript` entry is `npm:@typescript/typescript6@6.0.2`.

## 2026-11-23: sandbox only, and the guards that enforce it

Owner's words: "ALWAYS ALWAYS want any installs and dev work done in sandbox via orbstack docker
containers or orbstack k8s.. never directly local in any systems".

The setup is described in one place: the "Agents, hooks and ignore file" section of
`.kiro/steering/tech.md`.

The user-level permissions deny (in `~/.kiro/settings/permissions.yaml`, outside the repo) is set,
but it was not seen to block on its own, because the guard blocked the test commands first.

Limits:
- It does not look inside `$(...)`, `<(...)` or backticks, or into aliases or functions.
- Case patterns are not parsed.
- Interpreters not on the blocklist are not checked.
- Scripts run inside the container are not checked.
- Any docker command passes the guard, and an agent that edits `compose.yaml` could add a host
  mount, so `coldspot.json` asks before docker commands other than `docker compose run --rm dev`.
- Pre Task Execution hooks warn but do not block.

## 2026-11-23: rules check design

Owner's words for every item below: "sure go with all five".

- Five additive changes to spec 1 code (CR-1 to CR-5 in `.kiro/specs/rules-check/design.md`) are
  tasks of the rules check spec. They are made after spec 1's tasks are
  built, because no spec 1 code exists yet. Spec 1's merged spec files are not edited.
  - CR-1: the loaded workbook keeps its model.
  - CR-2: the loaded workbook keeps the sample id.
  - CR-3: the workbook service owns the one engine client and exposes the scenario call to the
    rules panel.
  - CR-4: four sample entries and files, with each entry's description shown under the label.
  - CR-5: the fault type and code for rules errors in the safe logger.
- Two further changes are deferred and are not tasks yet. CR-D1 keeps number format codes in the
  workbook model. CR-D2 is a batch scenario call, which waits for a measurement of check
  throughput. Until CR-D1, every value shows as a plain number.
- A Check pauses while a file is opening.
- An internal exception in the rules code gives the status Not_Run for the rule.
- Requirement 2, criterion 2 of the rules check spec was reworded to match its example. The
  Sort_Block is written as the label of its first corner, a colon, and the address of its second
  corner without a sheet name, for example Sheet1!A2:C20.

## 2026-11-22: rules check
- Rule kinds: rules are built-in patterns with parameters. The patterns are unchanged, direction,
  bounds and totals. They run offline in the browser, with no model call and no network request.
  Plain-language rules written by a model are out of scope for the rules check spec
  (`.kiro/specs/rules-check/`).
- Breaks with no narrowing left: a break that cannot be narrowed further is still reported, and it
  is labelled not narrowed.
  - Zero narrowing budget: "Report the original scenario unchanged, treating zero budget as 'no
    narrowing performed'".
  - Narrowing cap used up partway: "report the narrowest breaking pair reached so far, labelled
    not fully narrowed, the same way as a zero budget".
- Failed binding: "Broken requires the binding to have passed Requirement 4; if it failed, the
  status must be Not_Run even if a scenario appears to break the rule." A Not_Run that comes from a
  Scenario_Rejection ranks the same as any other Not_Run. The order is Not_Run, Can't_Test, Broken,
  Holds.
- Bisection: "Always prefer (a,middle) when it breaks, per the literal order in the text, ignoring
  whether (middle,b) also breaks." So bisection keeps the lower half.
- Gate and browser rule tests: "The Gate must never report any browser rule test result, even if
  one exists from an out-of-band run". Browser result files are out of scope for the rules check
  spec, and `README.md` and `local-ci/README.md` stay unchanged for it.
- Refund demo numbers:
  - The expected pay is the AI-built sheet's own 6,701.93, from months 1 to 3 at 10,000,000, 0 and
    0.
  - The actual pay after the refund and rebooking stays 10,052.89.
  - The plan at its printed rate pays 6,701.90. The sheet pays 6,701.93 with no refund because it
    uses the unrounded rate.
- Planted "more sales, less pay" sheet: rep R07 has one deal of 97,500, on the planted sheet and on
  its clean copy. The Direction rule is bound to that deal's amount (a constant), with R07's pay as
  the watched cell.
  - The smallest breaking input is 100,001, from 100,000.
  - At 100,000 both copies pay 9,000.00.
  - At 100,001 the clean copy pays 9,000.12 and the planted copy pays 0.12.

## 2026-11-22: spec review answers
- Sample fetch (requirements 2.5 and 3.15): "a bundled sample that is missing counts as a failed
  fetch and gets the 'fetching the sample' error". It is written into the requirements.
- Lookup tables (9.12): a chain of defined names that ends in one cell is marked cannot-test. A
  table argument that contains an INDEX or OFFSET call anywhere is marked. A defined name whose
  definition contains an INDEX or OFFSET call, used as a lookup table, is marked, because the name
  walk follows the name into its definition. Every OFFSET table stays marked: the shape reader does
  not evaluate formulas, and a later engine version may accept cell references. HyperFormula 3.5.0
  reads a cell reference in an OFFSET argument as a parsing error, so those cells also carry the
  unreadable-formula mark.
- Defined names (9.10): a definition is not loaded when the engine refuses it or its definition
  text reads back as an error. A loaded name whose value is an error stays loaded. A refused name
  that is also circular gets the 9.10 mark when a formula uses it directly, the 9.14 mark when it
  is reached through a definition, and never the circular mark, because a name that never loads
  cannot be seen as circular.
- Circular names (9.15): a walk is circular only when it reaches a name already on its own path. A
  shared name reached twice by different paths is not circular. A name that leads into a cycle also
  gets the circular mark. The circular mark replaces only the unusable-name mark, and the cell
  keeps the other marks its walk finds (refused name, unsupported function, volatile function).
- Scenario rejections (8.1 and 8.7): a sheet value that is not text fails 8.1 and is left out of
  the duplicate comparison. The rejection entry names the sheet by the item's 1-based position in
  the whole request, inputs first and then outputs, and states the type, for example "sheet 3 is a
  number". Duplicates compare the normalized form: the sheet name by the engine's case rule and the
  address in upper case with dollar signs removed.
- Lookup warning wording (11.5): keep the sentence that the result of the lookup depends on the
  order of the data, so a person should check it. It names no spreadsheet program.
- Worker lockdown (5.6, 16.5 and 16.8): both workers disable fetch, XMLHttpRequest, WebSocket,
  EventSource and importScripts at startup, so any call throws. That error is handled like any
  other under 16.5: the console records only its error category and code, nothing is shown about
  the call, and nothing is sent anywhere.
- Null sheet value (8.1): a null sheet value reads "sheet N is null", with no article, for
  example "sheet 3 is null".

## 2026-11-21: SheetJS build and hosting
- SheetJS comes from the SheetJS CDN, not npm: "use SheetJS 0.20.x from the SheetJS CDN tarball,
  pinned with its integrity hash and installed through the dev container, not npm 0.18.5". The npm
  `xlsx` 0.18.5 copy is stale and has two published advisories (prototype pollution and ReDoS). The
  SheetJS docs listed 0.20.3 as the current release when checked on 2026-11-21; the exact version
  and the integrity hash are recorded in `package-lock.json` when the tarball is first installed
  in the dev container. Confirm the license in the installed package's metadata at that point.
  A task tests the build against the sample workbooks. This supersedes the `xlsx` 0.18.5 line in
  the 2026-11-13 license decision.
- The tarball is not vendored: "Keep the SheetJS CDN install with its integrity hash; do not vendor
  the tarball". Installs and gate runs therefore need `cdn.sheetjs.com` reachable. That is an
  accepted risk, guarded by the integrity hash in the committed `package-lock.json`.
- Hosting is Netlify, and the Content Security Policy is sent through a `_headers` file: "Hosting
  is Netlify with the _headers file".

## 2026-11-21: browser tests in the dev image
- Playwright and Chromium are added to the existing `dev` image so the Content Security Policy,
  no-network-request and worker policy tests can run in a real browser: "plan adding Playwright
  and Chromium to the dev image as a task". The image keeps the pinned `node:26.13.1-bookworm-slim`
  base and the non-root `node` user, and stays one service. The Chromium system libraries and the
  browser are installed as root during the image build, then the user returns to `node`. One
  exact Playwright version is shared between the image and `package.json`. A second compose service
  is the fallback if image size or build time becomes a problem.
- Not built yet. Until the task lands, those browser tests are written but cannot run, and nothing
  may claim they passed. Details and the checks behind them are in
  `.kiro/specs/workbook-import-formula-runner/design.md`, Decision 13.

## 2026-11-20: Kiro command sandbox off
- Kiro's command sandbox is off for this repo because it blocks `~/.docker`, so `docker compose`
  cannot run inside it. Isolation comes from the dev container. The `coldspot` agent's permission
  rules (`.kiro/agents/coldspot.json`) block host Node tooling and destructive commands.
## 2026-11-20: sandboxed dev environment
- Replaces the 2026-11-13 decision to work directly on the Mac. All installs and commands run in an
  OrbStack Docker container, never on the Mac. `compose.yaml` defines one service, `dev`, on the
  pinned Node 26.13.1 LTS image (arm64, non-root `node` user), with `node_modules` in a named
  volume and port 5173 published on 127.0.0.1 only. Every node, npm or test command is
  `docker compose run --rm dev <command>`. The Kiro IDE and CLI still run on the Mac.
## 2026-11-13: license and source disclaimers

- License confirmed as GPLv3: "I'm fine with the licenses because the project will be open
  source". HyperFormula 3.5.0 is `GPL-3.0-only` and allows GPLv3 in an open-source project, so the
  app's `package.json` says `GPL-3.0-only` and the engine config sets `licenseKey: 'gpl-v3'`.
  Switch both if the engine changes.
- The other planned libraries are GPLv3 compatible, per their npm metadata on 2026-11-13: SheetJS
  `xlsx` 0.18.5 and TypeScript 7.0.2 are Apache-2.0; React 19.3.1 and Vite 8.3.8 are MIT. The npm
  copy of SheetJS is old (SheetJS ships newer builds from its own CDN), so recheck whichever build
  Kiro installs.
- Name the SEC document reviewed and the date wherever the commission plan is used: "we should add
  disclaimers indicating which SEC document we reviewed and the date, just to cover our bases".
  The README carries the disclaimer; the Devpost text and the video should cite the same source.

## 2026-11-14: hero beat

- A real AI-made bug opens the video: the commission sheet that overpays after a refund and the
  same rebooking. A planted "more sales, less pay" sheet is the second beat, and the video says it
  was planted. Recorded in the Notion tracker as "your pick, Nov 14". Details in
  `docs/research.md` section 3.
- The refund rule is a must-have (Linear IAC-539). If it is not working by Nov 27, the planted
  sheet becomes the hero.

## 2026-11-13: Devpost listing and category

- Pitch and thumbnail drafts built on the refund bug, approved with "yes". Text in
  `docs/research.md` section 4. They go live only after the numbers are reproduced.
- Category stays Frankenstein, recorded in the Notion tracker as settled.

## 2026-11-13: repo scaffold

- The repo stays private until the final Devpost submission: "repo will be private until i
  complete my final submission on devpost".
- No dev container for this repo: "we can skip the dev container workflow for kiroween". Work runs
  on the Mac, where the Kiro IDE and CLI are installed.
- Repo layout follows the owner's earlier hackathon repos: "just follow how shipd and/or aidtrace
  has been". So `AGENTS.md` with numbered rules, `CLAUDE.md` importing it, an ignored `local/`,
  this decisions file, a pull request template and `local-ci/gate.sh`.

## 2026-11-11: idea, name and tools

- Idea: the spreadsheet ghost hunter, entered in Frankenstein.
- Name: Coldspot, for both the Devpost team and the project.
- Tools: the Kiro IDE and the Kiro CLI, both on the Mac. The IDE is needed because Kiro runs
  property-based tests only in the IDE.
- Kiro does all planning and building. Claude Code researches and reviews, and the writeup says so.

## Open

- None.
