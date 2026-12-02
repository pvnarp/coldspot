# Coldspot: instructions for every agent

Coldspot is a solo entry for Kiroween 2026 (Frankenstein category). It tests a spreadsheet's real
formulas against plain-English rules with thousands of generated inputs, and shows each broken rule
as a ghost on the cell. Owner: Pavan Aripakula (pvnarp). Contest rules and the compliance checklist
are in `docs/rules.md`; owner decisions are in `docs/decisions.md`. Read both before substantial work.

1. **Kiro builds.** Kiro (IDE and CLI) builds every spec task and writes all spec text, steering,
   hooks and custom agents. Kiro CLI also owns git, the gate and the whole PR flow: branch, commit,
   push, `gh pr create`, review fixes, merge and the Linear updates (owner decision 2026-11-30,
   `docs/decisions.md`), split between the agents of rule 5. The Codex review is run by the
   maintainer in a plain terminal, outside every Kiro agent, and no Kiro agent gets a codex allow
   rule. Claude Code and Codex are reviewers: they read and
   report, and do not commit, push or open pull requests. The Kiro writeup names where each tool
   was used. Judges can disqualify an entry for too little Kiro use, so planning and bug causes
   live in Kiro specs, not in chat.
2. **`.kiro/` is always committed.** Never add `.kiro` or any folder under it to `.gitignore`; that
   alone can disqualify the entry. MCP config in `.kiro/settings/mcp.json` names environment
   variables only, never a credential.
3. **Runs in a container.** Every node, npm and test command runs as
   `docker compose run --rm dev <command>` (OrbStack, `compose.yaml`), never on the Mac. Nothing is
   installed on the Mac. Pin exact versions.
4. **Gate every landing on main.** Kiro CLI commits on a branch, then runs `bash local-ci/gate.sh quick` on
   the clean committed head and acts on its exit code (the guard allows exactly that command; the
   gate has no other mode). Any change under `local-ci/` is called out in the PR body. Wire the app's tests into `check_app` in
   the same change that adds the first app code. See `local-ci/README.md`.
5. **Git and the three agents.** The builder can't ship, and the shipper can't build. The
   `coldspot` agent writes code, tests, specs and docs and runs commands only through
   `docker compose run --rm dev <command>`. It also writes review fixes, runs the container suite,
   and never runs git (`.kiro/agents/coldspot.json`). The `reviewer` agent reads files and may run
   only the read-only host commands `git status`, `git diff`, `git show` and `git log`. Its file is
   `.kiro/agents/reviewer.json`. The `shipper` agent runs only the allowed git forms, `gh` and
   `bash local-ci/gate.sh quick`, and writes only `.kiro-pr-body.tmp.md`. The allowed git forms
   are `git status`, `git diff`, `git log`, `git show`, `git fetch origin`, `git switch main`,
   `git switch iac-*`, `git switch --create iac-*`, `git add` with named files, `git commit`,
   `git push origin iac-*`, `git push -u origin iac-*`, `git merge main`, `git merge origin/main`,
   `git pull origin main`, `git rev-parse` and `git branch --show-current`. The allowed gh forms
   are `gh pr create`, `gh pr edit`, `gh pr view`, `gh pr checks`, `gh pr merge`, `gh pr list` and
   `gh api` reads under `repos/pvnarp/coldspot`. It commits, runs the
   gate, pushes, opens and merges pull requests and updates Linear (`.kiro/agents/shipper.json`).
   The Codex review is run by the maintainer in a plain terminal, outside every Kiro agent, and no
   Kiro agent gets a codex allow rule. Neither the coldspot agent nor the shipper does the other's
   job: when the gate or a review fails, the shipper reports it and the coldspot agent makes the
   fix. Host commands run one per
   call (the guard in `.kiro/hooks/scripts/guard-shell.sh` denies chained ones). One Linear issue,
   one branch, one pull request, merged before the next starts. Never
   run Kiro's "Run all" tasks. Stage by explicit path and never force push. Every commit is
   authored as Pavan Aripakula with `36963345+pvnarp@users.noreply.github.com`. No Co-authored-by,
   "Generated with" or other tool trailers: `.githooks/commit-msg` refuses them. Subjects are
   imperative, about 50 characters, and end with the Linear id in parentheses, for example
   `Add the formula engine wrapper (IAC-514)`. Do not use Kiro Web for commits: it adds itself as
   co-author with no off switch.
6. **Secrets.** Never committed and never written in plain text. They live in the owner's password
   manager and are read at runtime. `.env.example` lists variable names with fake values.
7. **Tests.** Every non-trivial change has tests. Never edit or delete a test to make it pass; stop
   and say why it looks wrong. Validated means the full suite passes and the app runs end to end.
8. **Public from day one.** The repo goes public for judging. No employer, customer or colleague
   names, internal URLs or private data in files, commits, branch names or pull requests. Sample
   sheets are invented test material: never present them as real users' sheets.
9. **Writing.** No em dashes or en dashes anywhere. Never say a thing ran, passed or was verified
   unless it did, and name the limits of any result beside it.
10. **Decisions** go in `docs/decisions.md` with the date and the owner's words. Open work lives in
    the Linear project "Coldspot (Kiroween 2026)".
