# Research notes

What was learned before the build, and how sure we are of each point. The project's Notion page
holds the full tracker; this file keeps the parts the repo needs. Claude Code did this research
(AGENTS.md rule 1), with three outside reviews run on 2026-11-13.

## 1. Prior art: who already does parts of this

Checked on 2026-11-13. "Read the page" means the source was read; nothing here was run.

| Project | What it does | How we checked |
| --- | --- | --- |
| Ledger (JecHacks 2026, won Most Technical Projects) | Drop in an .xlsx; static audit; compiles the sheet to Python; pytest pinned to cached values; a model proposes invariants. Demo uses a commission sheet and the COVID and Reinhart-Rogoff cases. No generated inputs or shrinking stated. | Read the Devpost page |
| Sheetgeist (Kiroween 2026, Frankenstein) | Spreadsheet version control with Git and SQLite. No formula testing. | Read the Devpost page |
| Cassandra, Model X-Ray (2026 Devpost entries) | Agents find Excel errors and verify each fix by recalculating. No generated inputs against user rules, as far as the pages show. | Reported by one review; not read by us |
| xlsm_devkit (GitHub) | Boundary and random inputs, seeded replay and shrinking, through real Excel on Windows over COM. Needs a VBA module in the workbook. | Reported by two reviews from its TESTING.md; not read by us |
| Shortcut (Excel add-in) | Its 2025-09-08 announcement lists "Edge Case Testing" of formulas it generates. No method or docs. | Reported by three reviews; not read by us |
| SpecGuard-Crew, ChimeraForge (Kiroween 2026) | Advertise property-based testing. | Devpost search taglines, per one review |

What this means:

- "AI audits your spreadsheet" is a common 2026 hackathon pitch. Coldspot must lead with what the
  others do not show: thousands of generated inputs run through the real formulas against rules,
  with the smallest breaking input.
- Do not claim others only do static checks. xlsm_devkit and Shortcut make that false.
- Do not open the video with the COVID or Reinhart-Rogoff cases. Ledger already used both.
- Commission is the hero domain, and Ledger also demoed a commission sheet. The entry needs one
  line for "why not move off spreadsheets": it is for the team that is staying in Excel.

## 2. Outside reviews (2026-11-13)

Three reviews read the same brief independently, with web search. Two were run through the Codex
CLI at its highest reasoning setting, and one through a Claude Code subagent that also reviewed the
other two. All three said refine, not switch, and scored the refined plan about 40 of 50.

Where they agreed:

- Lead with commission sheets, not "everyone with a spreadsheet".
- Never let a false ghost reach the screen. Mark cells the engine cannot match as "cannot test"
  instead of guessing. Cached values in the .xlsx help where present, but sheets written by code
  libraries (how most AI tools write .xlsx) often have none.
- Some rules should need no model at all (for example, re-sorting rows must not change a total),
  so the judge path works without a model call.
- The thumbnail should show two numbers that cannot both be right, readable at gallery size.

Category stays Frankenstein (Notion tracker, "Settled"). One review argued for Costume Contest only
if the UI is strong by Nov 27.

## 3. The hero bug (from the Notion tracker, 2026-11-14 entry)

- An AI assistant built twelve commission sheets from a public commission plan filed with the SEC
  (Captaris FY2008 Commission Plan, Exhibit 10.7). Eleven held up when inputs changed.
- One overpays by 50% when a refunded deal is booked again: \$10M in month 1, a \$5M refund in
  month 2, the same \$5M again in month 3. Net sales are \$10M either way. The sheet pays
  \$10,052.89; the plan pays \$6,701.90.
- The rule it breaks: a refund then the same rebooking leaves pay unchanged. Linear IAC-539 makes
  it a built-in rule that must also pass on a correct sheet.
- Limits. Twelve sheets from one assistant is not a rate, so never imply one. The video keeps out
  the employee the plan names and any model name.

### Source reviewed

| | |
| --- | --- |
| Document | Exhibit 10.7, "2008 Sales Commission Plan" (document type EX-10.7) |
| Filed with | Form 10-Q, Captaris, Inc., CIK 0000931784 |
| Filing date | 2008-05-09 (period of report 2008-03-31) |
| Accession number | 0001193125-08-109389 |
| URL | https://www.sec.gov/Archives/edgar/data/0000931784/000119312508109389/dex107.htm |
| Read on | 2026-11-13, from sec.gov |

The disclaimers in the README apply here too: invented sheets, our reading of the plan, no
affiliation, and the named employee left out.

### Check against the plan text (2026-11-13)

The plan pays a monthly "Commission Rate" of .067019% (the \$75,000
target divided by the \$111,908,134 annual quota) times eligible revenue recognized that month,
with no threshold. Accelerators start only above the annual quota, so they do not apply at \$10M.
On reversed revenue it says: "In the event commission payments are made based on recognition of
Eligible Revenue that is subsequently reversed, the Company will deduct any such payments from
subsequent ... compensation payments".

| Case | Rate .067019% (as printed) | Rate 75,000 / 111,908,134 (unrounded) |
| --- | --- | --- |
| Plan: \$10M, minus \$5M, plus \$5M, refund deducted | \$6,701.90 | \$6,701.93 |
| Refund ignored, so \$15M is paid on | \$10,052.85 | \$10,052.89 |

What this settles and what it does not:

- \$6,701.90 is exactly the plan's pay at the printed rate. The refund clause supports the rule.
- \$10,052.89 is exactly what a sheet pays if it ignores the refund and uses the unrounded rate.
  That fits "the sheet skips negative months", but the sheet itself is not in this repo, so its
  formula is a guess until it is opened.
- The two headline numbers use different roundings of the rate. Side by side on screen, a judge
  who multiplies by 1.5 gets \$10,052.85, not \$10,052.89. Show both numbers from the same sheet
  or the same rate: \$6,701.93 and \$10,052.89, or \$6,701.90 and \$10,052.85. The thumbnail's
  rounded \$6,702 and \$10,053 are right either way.
- Calling a refund "reversed revenue" is our reading. The plan does not use the word refund.

## 4. Devpost listing drafts (2026-11-13)

- Pitch (150 of 200 characters): "An AI-built commission sheet paid 50% too much after one refund.
  Coldspot tries thousands of deals against your plan and finds the one that breaks it."
- Thumbnail: "Same sales. More pay?" over two cards, \$6,702 booked once and \$10,053 refunded then
  rebooked. The file lives in the ignored `local/devpost/` until the numbers are verified.
- If the hero falls back to the planted sheet on Nov 27, both change to "more sales, less pay".

## 5. Open checks

1. Open the failing sheet, confirm why it ignores the refund, and pick one rounding for the video.
   The plan side is checked (section 3).
2. License confirmed as GPLv3 on 2026-11-13 (`docs/decisions.md`).
3. Run the engine on sheets it was not built around and count false ghosts. The reviews named this
   as the one test most likely to change the plan.
