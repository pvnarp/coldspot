---
name: ghost-check
description: Checks a Coldspot ghost in the browser. Opens a bundled sample workbook, presses "Check rules", and reports each rule's status, pay cell, breaking input and expected and actual values as the page shows them. Use when asked to check a ghost, a broken rule or the rules panel in the browser.
---

# Ghost check

This skill drives Coldspot's production build with the workspace `playwright` MCP server (started by `scripts/mcp-playwright.sh` inside the dev container). It only reads the page. It changes no file. The samples are invented test material, not real users' sheets.

## Steps

1. Open `http://127.0.0.1:4173/` with the browser navigate tool. The browser can reach no other origin. The server starts before the app build finishes, so if the page does not load, the app is still building: call `browser_wait_for` with a time of 5 seconds and navigate again, up to 12 times.
2. Take a page snapshot. Find the sample button of the sample you were asked about and press it. Wait until the workbook summary appears.
3. Press "Check rules". Wait until the rules panel shows a result for each rule (take snapshots until no rule is still running).
4. Read the result from the page snapshot. For each rule, note:
   - the status shown (for example Broken or Holds),
   - the pay cell named in the result,
   - each Breaking_Input line (the input cell and its value),
   - the expected and actual values.
5. Report these as observed. Quote the shown text. State that this is one run in one browser, and that the smallest breaking input is the smallest found among the scenarios tried.

## Worked example: the hero case

Sample: the AI-built commission workbook (`/samples/commission-ai-built.xlsx`). The refund rule should show Broken on `Tracker!M21`:

- month 1 at 10,000,000, month 2 at -5,000,000, month 3 at 5,000,000,
- expected 6,701.93 and actual 10,052.89 to the cent (the panel shows six decimals).

The correct commission sample (`commission-correct`) should show the same rule as Holds.

## Differences

If a figure differs from the ones above, report it as a difference with the text the page showed. Do not correct it, round it to match, or edit any file to make it agree.
