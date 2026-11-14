# Decisions

Owner decisions, newest first, with the date and the owner's words where they were recorded.
Research and the reasoning behind each live in the project's Notion page and Linear.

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
