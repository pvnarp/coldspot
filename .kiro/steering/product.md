# Product

**Coldspot** aims to test a spreadsheet's real formulas against plain-English rules, using up to 2,000 generated inputs per rule by default. The aim is to show each broken rule as a "ghost" on the cell, with the smallest input that breaks it (the ghost is not built yet; see Status). Tagline: "AI writes the sheet, Coldspot proves it."

- Solo entry by Pavan Aripakula (pvnarp) for Kiroween 2026, Frankenstein category.
- Status: two specs are largely built on main. Build window 2026-11-19 to 2026-11-28; hard cutoff 2026-12-04, 2:00 PM PT.
  - Spec 1, workbook import and formula runner (`.kiro/specs/workbook-import-formula-runner`): groups 1 to 26 are ticked. They cover the scaffold and gate, Playwright in the dev image, the SheetJS install, the importer and Import_Worker, the HyperFormula engine and Engine_Worker, the clients and workbook service, the Content Security Policy, the React UI, and the browser tests with their checkpoint. Not ticked: group 27 (documentation) and the final checkpoint, 28.
  - Spec 2, the rules check (`.kiro/specs/rules-check`): groups 1 to 17, 21 to 23 and 27 are ticked. Groups 18, 19 and 20 have their build subtasks ticked and their property-test subtasks open. Not ticked: group 24 (privacy and network checks), 25 (the Gate), 28 (browser tests), 29 (documentation) and the checkpoints 26 and 30.
  - The app imports a .xlsx file or one of the invented sample workbooks, runs the formulas in a worker, and lets the user pick one of four rule kinds, fill in its fields and check the rule.
  - The ghost on the cell is planned for a later spec. The current panel shows the cell and the smallest breaking input found within the scenarios tried. The default probe budget is 2,000 per rule.
- Hero demo: an AI-made commission sheet that overpays after a refund and rebooking. Backup: a planted "more sales, less pay" sheet.
- Audience: teams that are staying in Excel, not moving off spreadsheets.
- Sample sheets (`public/samples/`, six workbooks) are invented test material. Never present them as real users' sheets. One test case is based on a public SEC filing; keep the disclaimers in `README.md`.
- Open source under GPLv3.

Read `docs/rules.md` (contest rules, compliance checklist) and `docs/decisions.md` (owner decisions) before substantial work. Full agent rules are in `AGENTS.md`.
