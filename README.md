# Coldspot

AI writes the sheet, Coldspot proves it. Drop in a spreadsheet, and Coldspot runs thousands of
generated inputs through its real formulas, checks them against rules written in plain English,
and shows each broken rule as a ghost on the cell, with the smallest input that breaks it.

Solo entry by Pavan Aripakula for Kiroween 2026, Frankenstein category.

| | |
| --- | --- |
| Status | Repo scaffold only. No app code yet. |
| Build window | 2026-11-19 to 2026-11-28 |
| Hard cutoff | 2026-12-04, 2:00 PM PT |
| Built with | Kiro IDE and Kiro CLI |
| Tracking | Linear project "Coldspot (Kiroween 2026)" |

## Setup

After cloning, turn on the repo's git hooks once:

    git config core.hooksPath .githooks

## Check

Run the project gate on a clean, committed tree:

    bash local-ci/gate.sh quick

## Where things live

| Path | What it holds |
| --- | --- |
| `AGENTS.md` | Rules for any agent working in this repo. Read first. |
| `docs/rules.md` | Contest rules distilled, dates and the compliance checklist |
| `docs/decisions.md` | Owner decisions and open questions |
| `docs/research.md` | Prior art, outside reviews, the hero bug and open checks |
| `local-ci/` | The project gate and what it checks |
| `.githooks/` | The commit-msg hook that refuses tool signatures |
| `.kiro/` | Kiro specs, steering and hooks. Created by Kiro and always committed. |
| `local/` | Ignored. Private notes, recordings and scratch work. |

## License

GPLv3. See `LICENSE`.
