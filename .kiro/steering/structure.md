# Structure

| Path | Purpose |
| --- | --- |
| `AGENTS.md` | Rules for every agent. Read first. |
| `CLAUDE.md` | Imports `AGENTS.md`. Claude Code only researches and reviews; it does not write app code, specs or steering. |
| `README.md` | Overview, setup, source disclaimers (SEC filing), license. |
| `docs/rules.md` | Contest rules, dates, compliance checklist. |
| `docs/decisions.md` | Owner decisions, newest first, with date and the owner's words. Add new decisions here. |
| `docs/research.md` | Prior art, outside reviews, the hero bug, open checks. |
| `local-ci/` | `gate.sh` project gate and its `README.md`. |
| `.githooks/` | `commit-msg` hook that refuses tool signatures and dashes. |
| `.github/` | Pull request template. |
| `.kiro/` | Kiro specs, steering, agents and hooks. Always committed. |
| `.kiro/agents/` | `coldspot.json` (main agent) and `reviewer.json` (read-only sub-agent). |
| `.kiro/hooks/` | The four hook definitions the owner made in the Hook editor, committed: `guard-host-shell.json`, `engine-tests-after-edits.json`, `app-checks-after-task.json`, `no-tasks-on-main.json`. |
| `.kiro/hooks/scripts/` | Bash scripts the hook definitions run. |
| `scripts/` | `test-hooks.sh`, which tests the four hook scripts in the dev container. |
| `.kiroignore` | Keeps `local/`, env files, keys and build output away from Kiro. |
| `local/` | Git-ignored private notes, ideation, Devpost assets, scratch. Do not commit or cite as public. |

## Conventions
- Kiro writes all specs, steering, hooks, custom agents and app code. Planning and bug causes live in Kiro specs (`.kiro/specs/`), not chat.
- Never add `.kiro` or anything under it to `.gitignore`. That can disqualify the entry (the gate checks it).
- App code follows the standard Vite layout: `src/` with tests next to the code, config files at the repo root. Only a scaffold exists so far (`src/main.tsx`, `src/config/`). Update this file as folders are added.
- Agents: `coldspot` does the work. `reviewer` is read only and runs as a sub-agent after each spec task and before a pull request.
- Host denies for built-in agents live in the owner's Kiro user permissions, outside the repo.
- Open work is tracked in the Linear project "Coldspot (Kiroween 2026)".
