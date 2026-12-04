<p align="center">
  <img src="docs/images/coldspot-readme-header.png" width="100%"
       alt="Coldspot banner: a ghost mark beside the name Coldspot, and the line: Tests a spreadsheet against your rules and shows the cell that breaks.">
</p>

# Coldspot

Coldspot tests a spreadsheet's formulas with generated inputs. You write rules in plain words, and it runs the sheet's own formulas over up to 2,000 generated inputs per rule and shows the smallest breaking input it found, on the cell that breaks. It tests a sheet. It does not prove a sheet correct.

**Live site: [https://coldspot-app.netlify.app](https://coldspot-app.netlify.app)**

<p align="center">
  <a href="https://kiro.dev"><img alt="Built with Kiro" src="https://img.shields.io/badge/Built_with-Kiro-7B3FE4?style=for-the-badge"></a>
  <a href=".kiro/specs"><img alt="Kiro specs: 4" src="https://img.shields.io/badge/Kiro_specs-4-7B3FE4?style=for-the-badge"></a>
  <a href="https://kiroween.devpost.com"><img alt="Kiroween 2026: Frankenstein category" src="https://img.shields.io/badge/Kiroween_2026-Frankenstein-2B2D42?style=for-the-badge"></a>
</p>
<p align="center">
  <a href="https://coldspot-app.netlify.app"><img alt="Live demo" src="https://img.shields.io/badge/Live_demo-open_the_app-0A7D5C"></a>
  <a href="LICENSE"><img alt="License: GPLv3" src="https://img.shields.io/badge/License-GPLv3-1F6FEB"></a>
  <a href="https://github.com/pvnarp/crosscheck"><img alt="Sister project: Crosscheck, a Kiro Crew app" src="https://img.shields.io/badge/Kiro_Crew_app-Crosscheck-7B3FE4"></a>
  <!-- VIDEO_URL: demo video badge goes here -->
</p>

**AI writes the sheet, Coldspot tests it.**

**Built with Kiro.** Four Kiro specs planned every feature, Kiro IDE and Kiro CLI built it, and an overnight Kiro Crew run built part of the guided screens. The specs, steering, hooks, agents and the MCP config are all in [`.kiro/`](.kiro). See [How Kiro built Coldspot](#how-kiro-built-coldspot).

## Try it

1. Open **[coldspot-app.netlify.app](https://coldspot-app.netlify.app)**. No sign in, nothing to install.
2. Press **Run the sample**. It opens an invented commission workbook that an AI assistant wrote.
3. Read the finding. The refund rule breaks on `Tracker!M21`.

Your own .xlsx file works the same way. The workbook stays in your browser: the formulas run in a Web Worker on your machine, and no cell value goes to a server.

<p align="center"><img src="docs/images/screenshot-landing.png" width="80%" alt="Coldspot's landing screen with three steps: open a sheet, say what should hold, see what breaks, and a Run the sample button."></p>

<p align="center">
  <a href="https://youtu.be/H9lOSGAfvo0"><img src="docs/media/coldspot-teaser-poster.png" width="80%" alt="Coldspot teaser on YouTube: This AI-built sheet pays 50% too much after one refund. Tracker!M21 shows $10,052.89."></a>
  <br><sub>Teaser, on YouTube</sub>
</p>

## How it works

1. **Open a sheet.** Drop in a .xlsx file or run a sample. SheetJS reads the file and HyperFormula runs its real formulas in a Web Worker.
2. **Say what should hold.** Pick one of four rule kinds and fill in its fields:
   - **Unchanged:** an output stays the same when inputs change in a way that should not matter, such as re-sorting rows or a refund offset by the same rebooking.
   - **Direction:** an output moves the right way, for example more sales never means less pay.
   - **Bounds:** an output stays between two values.
   - **Totals:** a total equals the sum of its parts.
3. **See what breaks.** Coldspot generates inputs, runs the formulas for each one and shrinks any break it finds. Shrinking finds the smallest breaking input among the ones it tried. A broken rule shows as a ghost: a marker on a map of the workbook and on the name of the broken cell. The ghost is not drawn over the original spreadsheet grid.

A rule that holds means no break was found in the scenarios tried. Other inputs were not tried. The verdict comes from calculating the sheet, not from a language model.

### A worked example

AI can build a working spreadsheet in seconds. A sheet that looks right can still pay the wrong amount when the numbers move in a way nobody tried.

Here is the case Coldspot was built around. An AI assistant built a commission tracker from a public sales commission plan. A rep books $10,000,000 of sales in month 1, refunds $5,000,000 in month 2 and books the same $5,000,000 again in month 3. Net sales are unchanged, so the pay should not change. The sheet pays $6,701.93 before the refund and $10,052.89 after it is rebooked.

Coldspot finds that with one rule: "pay stays the same when a refund is offset by the same rebooking". The corrected sample sheet holds under the same rule.

<p align="center"><img src="docs/images/screenshot-finding.png" width="80%" alt="Coldspot's finding for the refund rule on Tracker!M21: expected $6,701.93, actual $10,052.89, off by $3,350.96, with Before and After columns for B19 at $10,000,000.00, B20 at minus $5,000,000.00 and B21 at $5,000,000.00."></p>

<p align="center"><img src="docs/images/screenshot-overview.png" width="80%" alt="Coldspot's overview: a map of the workbook with a ghost marker on the broken cell Tracker!M21 and the cells the rule moves marked."></p>

### Why Frankenstein

Coldspot stitches three parts that were never meant to meet: a spreadsheet file reader (SheetJS), a spreadsheet formula engine (HyperFormula), and the input shrinking idea from property-based testing in software.

## How Kiro built Coldspot

Every feature started as a Kiro spec with numbered requirements and correctness properties, and each property became a property-based test. The files below are the real ones Kiro used.

| Kiro feature | What it did here | Where |
| --- | --- | --- |
| Specs | Four specs: workbook import and formula runner, the rules check, the guided check screens, and a restyle of those screens to the design mock. 94 requirements and 94 correctness properties in all. | [`.kiro/specs/`](.kiro/specs) |
| Property-based tests | Each correctness property has a fast-check test that names it. 94 property test files. | `src/**/*.property.test.*` |
| Steering | Seven files that keep every session on the same product, stack, structure, engine, testing, TypeScript and submission rules. | [`.kiro/steering/`](.kiro/steering) |
| Hooks | Four hooks: a host shell guard, engine tests after edits, app checks after each task, and a block on Kiro writing files while the branch is main. | [`.kiro/hooks/`](.kiro/hooks) |
| Custom agents | Three: `coldspot`, which builds and runs Node only in the dev container, `reviewer`, a read-only reviewer that ends with a verdict, and `shipper`, which handles git, the gate and the pull request flow only. | [`.kiro/agents/`](.kiro/agents) |
| Workflow | `verify-before-ship` runs the gate, two property test files, the demo tests and a review. | [`.kiro/workflows/`](.kiro/workflows) |
| MCP | A Playwright MCP server in a container with no network, so Kiro can drive the built app in a browser. | [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json) |
| Power | `coldspot-ghost-check`: Kiro opens a sample, checks its rules and reports each ghost as the page shows it. | [`powers/coldspot-ghost-check/`](powers/coldspot-ghost-check) |
| Kiro CLI | Since 2026-11-30, runs the gate and the whole pull request flow (branch, commit, push, review, merge) and fixes review findings. | [`local-ci/`](local-ci) |
| Kiro Crew | An overnight batch of Kiro workers built subtasks of the guided screens spec. | [Crosscheck](https://github.com/pvnarp/crosscheck) is our Crew app |

The full story of where each Kiro tool was used is the table above, with the specs and decisions behind it in [`.kiro/specs/`](.kiro/specs) and [`docs/decisions.md`](docs/decisions.md).

**Other AI tools.** Kiro did most of the building. Claude Code wrote some of the fixes, and OpenAI Codex ran a read-only review of each pull request before I merged it.

## Run it locally

Needs Docker (tested on OrbStack, Apple silicon). Node runs only inside the containers in `compose.yaml`; nothing is installed on the host.

    git clone https://github.com/pvnarp/coldspot.git
    cd coldspot
    git config core.hooksPath .githooks
    docker compose run --rm dev npm ci
    docker compose run --rm --service-ports dev npm run dev -- --host

Then open http://127.0.0.1:5173.

SheetJS is installed from the SheetJS CDN tarball (`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`), not from npm. Its integrity hash is pinned in `package-lock.json`, which npm checks on every install, so installs need `cdn.sheetjs.com` reachable.

### Checks

    docker compose run --rm dev npm run typecheck
    docker compose run --rm dev npm run lint
    docker compose run --rm dev npm test
    docker compose run --rm dev npm run build
    docker compose run --rm dev npm run test:e2e
    docker compose run --rm dev npm run test:e2e-guided
    bash local-ci/gate.sh quick

The browser tests use Playwright with Chromium only. The guided screens have their own browser tests in `e2e-guided/`; the gate does not run them. The gate runs on a clean, committed tree; `local-ci/README.md` lists what it checks. The recipe `.kiro/workflows/verify-before-ship.workflow.json` runs the gate, two property test files, the demo tests and a review. Its start command is in `local-ci/README.md`.

### Kiro's browser check (optional)

Kiro drives the built app through the Playwright MCP server in `.kiro/settings/mcp.json` and the power in `powers/coldspot-ghost-check`. Kiro starts the server itself, in the `mcp` service, which has no network. Before the first use, after `npm ci`:

    docker compose run --rm mcp-fetch
    kiro-cli powers install ./powers/coldspot-ghost-check

Run the fetch again whenever the `mcp_npm` volume is new, and the install again after the power folder changes. `docs/ghost-check-run.md` records Kiro's runs in the CLI and the IDE.

## Sample workbooks

The six workbooks in `public/samples/` are invented test material, not real users' sheets. `commission-ai-built.xlsx` and `commission-correct.xlsx` are built on the public plan named under [Sources and disclaimers](#sources-and-disclaimers). `commission-basic.xlsx` and `findings-tour.xlsx` do not use it. To regenerate them:

    docker compose run --rm dev node scripts/make-samples.ts

## Where things live

| Path | What it holds |
| --- | --- |
| `.kiro/` | Kiro specs, steering, agents, hooks, workflow and MCP config. Always committed. |
| `src/` | The app: importer, formula engine wrapper, rules check, screens. |
| `powers/` | The ghost-check power for Kiro. |
| `local-ci/` | The project gate and what it checks. |
| `e2e/`, `e2e-guided/` | Playwright browser tests. |
| `public/samples/` | The invented sample workbooks. |
| `docs/rules.md` | Contest rules distilled and the compliance checklist. |
| `docs/decisions.md` | Owner decisions, with dates. |
| `docs/research.md` | Prior art, the hero bug and its arithmetic. |
| `AGENTS.md` | Rules for any agent working in this repo. |

## Built on

| Part | License | Used for |
| --- | --- | --- |
| [HyperFormula](https://github.com/handsontable/hyperformula) 3.5.0 | GPLv3 (used under the `gpl-v3` license key) | Running the workbook's formulas |
| [SheetJS Community Edition](https://sheetjs.com) 0.20.3 | Apache 2.0 | Reading .xlsx files |
| [React](https://react.dev) 19 | MIT | The screens |
| [fast-check](https://fast-check.dev), [Vitest](https://vitest.dev), [Playwright](https://playwright.dev) | MIT, MIT, Apache 2.0 | Tests (development only) |
| Plus Jakarta Sans, IBM Plex Mono ([`public/fonts/`](public/fonts)) | SIL Open Font License 1.1 | Type |

Every runtime package and its license is listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Sources and disclaimers

- One test case is built from a public commission plan filed with the U.S. Securities and Exchange
  Commission: Exhibit 10.7, "2008 Sales Commission Plan", to the Form 10-Q that Captaris, Inc.
  filed on 2008-05-09 (period ending 2008-03-31, accession number 0001193125-08-109389). We read
  it on sec.gov on 2026-11-13:
  https://www.sec.gov/Archives/edgar/data/0000931784/000119312508109389/dex107.htm
- The spreadsheets in this project are invented test material. None is the company's own sheet,
  and nothing here describes how anyone was actually paid. The sheets tested against the plan were
  written by an AI assistant from the plan text.
- How we read the plan, including treating a refund as "reversed" revenue, is our interpretation.
  It is not legal, tax or compensation advice.
- This project is not affiliated with or endorsed by the company that filed the plan or by the SEC.
  The employee the plan names is left out on purpose.
- Coldspot is not affiliated with or endorsed by Amazon Web Services or the Kiro team. Kiro is a
  product of Amazon Web Services.

Details and the arithmetic are in `docs/research.md`, section 3.

## Sister project

<a href="https://github.com/pvnarp/crosscheck">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/crosscheck-wordmark-dark.svg">
    <img src="docs/images/crosscheck-wordmark-light.svg" height="40" alt="Crosscheck">
  </picture>
</a>

[Crosscheck](https://github.com/pvnarp/crosscheck) is a Kiro Crew app built for the same hackathon. It runs a repo's Kiro spec task by task: a Kiro worker builds each task, a script runs the gate, a second model reviews the diff read only, and nothing merges until a person says yes.

## License

GPLv3. See [`LICENSE`](LICENSE). Coldspot uses HyperFormula under its GPLv3 license, so the whole app is GPLv3.

Solo entry by Pavan Aripakula for Kiroween 2026, Frankenstein category.
