# Coldspot

AI writes the sheet, Coldspot tests it.

Coldspot tests a spreadsheet's formulas with generated inputs. You drop in a workbook and write
rules in plain English, and Coldspot runs its real formulas against thousands of generated inputs
per rule and shows the smallest breaking input it found. It tests a sheet. It does not prove a
sheet correct.

A rule that holds means that no break was found in the scenarios tried. Other inputs were not
tried. A broken rule shows as a ghost, a marker on a map of the workbook and on the name of the
broken cell. The ghost is not drawn over the original spreadsheet grid.

Live site: https://coldspot-app.netlify.app

Solo entry by Pavan Aripakula for Kiroween 2026, Frankenstein category.

| | |
| --- | --- |
| Status | The workbook import and formula runner (groups 1 to 27 of its spec; only its final checkpoint, 28, is open) and most of the rules check are built. The guided screens (Landing, file problem, Say, Fix, Checking, Overview with the workbook map and its ghost markers, Results, Finding detail and All clear) are built; their plan has open items (the Tracker formula-cell count and its checkpoints), and this README states no test result for them. |
| Build window | 2026-11-19 to 2026-11-28 |
| Hard cutoff | 2026-12-04, 2:00 PM PT |
| Built with | Kiro IDE and Kiro CLI |
| Tracking | Linear project "Coldspot (Kiroween 2026)" |

## Setup

After cloning, turn on the repo's git hooks once:

    git config core.hooksPath .githooks

Then install the dependencies from the lockfile, inside the container:

    docker compose run --rm dev npm ci

## Run locally
Node runs only inside OrbStack Docker containers (`compose.yaml`: service `dev`, plus `mcp` and `mcp-fetch` for Kiro's Playwright MCP server). Never run node or npm on the Mac. Prefix every command:
    docker compose run --rm dev <command>
For example `docker compose run --rm dev node -v`. To serve the app, publish the port with `--service-ports` (bound to 127.0.0.1:5173):
    docker compose run --rm --service-ports dev npm run dev -- --host
SheetJS, the .xlsx reader, is installed from the SheetJS CDN tarball
(`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`), not from npm. Its integrity hash is pinned in
`package-lock.json`, which npm checks on every install. Installs and gate runs therefore need
`cdn.sheetjs.com` reachable.

When you load and evaluate a workbook, cell values stay in the browser. The formulas run in a Web
Worker on your machine, and that path sends no cell value to a server, a log or an analytics call.
The source scan also covers the rules panel, and a unit test checks that a marker in an exception
thrown during a rule check stays out of the log and events. The rules check privacy review, its
property test and its browser request test are not built yet.

### Kiro's browser check (optional)
Kiro checks a ghost in the browser through the Playwright MCP server in `.kiro/settings/mcp.json`
and the power in `powers/coldspot-ghost-check`. Kiro starts the server itself, in the `mcp` service,
which has no network. Before the first use, after `npm ci` above:

    docker compose run --rm mcp-fetch
    kiro-cli powers install ./powers/coldspot-ghost-check

Run the fetch again whenever the `mcp_npm` volume is new, and the install again after the power
folder changes, because Kiro installs a copy. Compose names the volume after the checkout folder,
so a second checkout needs its own fetch; in the owner's IDE run the log said only "Connection
closed" until then. `docs/ghost-check-run.md` records Kiro's runs in the CLI and the IDE.

## Sample workbooks

The six workbooks in `public/samples/` are invented test material. They are not real users' sheets,
and `commission-basic.xlsx` and `findings-tour.xlsx` do not use the SEC filing case described
below. `commission-ai-built.xlsx` and `commission-correct.xlsx` are built on the public plan named
in that disclaimer. To regenerate them from
`scripts/make-samples.ts`:

    docker compose run --rm dev node scripts/make-samples.ts

## Check

Run each check inside the container:

    docker compose run --rm dev npm run typecheck
    docker compose run --rm dev npm run lint
    docker compose run --rm dev npm test
    docker compose run --rm dev npm run build

The browser tests (Playwright, Chromium only) build the production bundle and serve it from `dist/`:

    docker compose run --rm dev npm run test:e2e

Run the project gate on a clean, committed tree:

    bash local-ci/gate.sh quick

The guided screens have browser tests in `e2e-guided/` (Chromium only). The gate does not run them:

    docker compose run --rm dev npm run test:e2e-guided

The recipe `.kiro/workflows/verify-before-ship.workflow.json` runs the gate, two property test
files, the demo tests and a review. Its start command is in `local-ci/README.md`.

## Where things live

| Path | What it holds |
| --- | --- |
| `AGENTS.md` | Rules for any agent working in this repo. Read first. |
| `docs/rules.md` | Contest rules distilled, dates and the compliance checklist |
| `docs/decisions.md` | Owner decisions and open questions |
| `docs/research.md` | Prior art, outside reviews, the hero bug and open checks |
| `local-ci/` | The project gate and what it checks |
| `.githooks/` | The commit-msg hook that refuses tool signatures |
| `.kiro/` | Kiro specs, steering, agents, hook definitions and hook scripts. Always committed. |
| `scripts/` | `test-hooks.sh`, the tests for the hook scripts. Run it with `docker compose run --rm dev bash scripts/test-hooks.sh`. |
| `.kiroignore` | Files Kiro must not read: `local/`, env files, keys and build output. |
| `local/` | Ignored. Private notes, recordings and scratch work. |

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

Details and the arithmetic are in `docs/research.md`, section 3.

## License

GPLv3. See `LICENSE`.
