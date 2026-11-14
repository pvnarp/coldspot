# Decisions

Owner decisions, newest first, with the date and the owner's words where they were recorded.
Research and the reasoning behind each live in the project's Notion page and Linear.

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

- License. `LICENSE` is GPLv3 because HyperFormula, the planned formula engine, is GPLv3 for open
  source use. Confirm before the first app commit, and switch both if the engine changes.
  Checked 2026-11-13: HyperFormula 3.5.0 on npm is `GPL-3.0-only`. Its licensing page offers
  GPLv3 "in a non-commercial or open-source project" or a paid proprietary license. The app must
  set `licenseKey: 'gpl-v3'` in the engine config. So the app's `package.json` should say
  `GPL-3.0-only` to match. Not checked: the license of the other planned libraries.
