# Decisions

Owner decisions, newest first, with the date and the owner's words where they were recorded.
Research and the reasoning behind each live in the project's Notion page and Linear.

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
