# Product

**Coldspot** tests a spreadsheet's real formulas against plain-English rules using thousands of generated inputs. It shows each broken rule as a "ghost" on the cell, with the smallest input that breaks it. Tagline: "AI writes the sheet, Coldspot proves it."

- Solo entry by Pavan Aripakula (pvnarp) for Kiroween 2026, Frankenstein category.
- Status: Vite, React and TypeScript scaffold only, no engine or import code yet. Build window 2026-11-19 to 2026-11-28; hard cutoff 2026-12-04, 2:00 PM PT.
- Hero demo: an AI-made commission sheet that overpays after a refund and rebooking. Backup: a planted "more sales, less pay" sheet.
- Audience: teams that are staying in Excel, not moving off spreadsheets.
- Sample sheets are invented test material. Never present them as real users' sheets. One test case is based on a public SEC filing; keep the disclaimers in `README.md`.
- Open source under GPLv3.

Read `docs/rules.md` (contest rules, compliance checklist) and `docs/decisions.md` (owner decisions) before substantial work. Full agent rules are in `AGENTS.md`.
