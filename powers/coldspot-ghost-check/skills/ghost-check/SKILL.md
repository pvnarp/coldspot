---
name: ghost-check
description: Checks a Coldspot ghost in the browser. Opens a bundled sample workbook, presses "Check rules", and reports each rule's status, pay cell, breaking input and expected and actual values as the page shows them. Use when asked to check a ghost, a broken rule or the rules panel in the browser.
---

# Ghost check

This skill drives Coldspot's production build with the workspace `playwright` MCP server (the compose service `mcp`, which runs `scripts/mcp-playwright.sh` in a container with no network, so the browser reaches only that container's own loopback). It only reads the page, and you change no file while following it. Starting the server rebuilds `dist/` in the checkout; that is the server's doing, not yours. The samples are invented test material, not real users' sheets.

## Steps

1. Open `http://127.0.0.1:4173/` with the browser navigate tool. The browser runs in a container with no network, and the navigate tool refuses origins other than this one. The server starts before the app build finishes, so the first navigation can fail with `net::ERR_CONNECTION_REFUSED`. That error is the retry case: call `browser_wait_for` with a time of 5 seconds and navigate again, up to 12 more times (13 navigations in all). If it still fails, report the last error as shown and stop. Any other error from a browser tool, or a tool that does not answer, is not retried: report the last tool error as shown and stop. Say the MCP server closed only if the error says the MCP server disconnected or closed. The server closes itself when the app build fails or the test server stops, but give a cause only if an error message names it.
2. Take a page snapshot. Find the sample button of the sample you were asked about and press it. Wait until the workbook summary appears.
3. Press "Check rules". Wait until the rules panel shows a result for each rule (take snapshots until no rule is still running). Some samples come with no rules, so the panel says there are no rules to check and there is no "Check rules" button: report that as shown and stop.
4. Read the result from the page snapshot. For each rule, note:
   - the status shown (for example Broken or Holds),
   - the pay cell named in the result,
   - each Breaking_Input line (the input cell and its value),
   - the expected and actual values.

   A held rule shows no pay cell line, breaking input or values, only its status and the number of scenarios tried: report what is shown, and do not fill in the rest.
5. Report these as observed. Quote the shown text. State that this is one run in one browser, and that the smallest breaking input is the smallest found among the scenarios tried.

## Worked example: the hero case

Sample: the AI-built commission workbook (`/samples/commission-ai-built.xlsx`). The refund rule should show Broken on `Tracker!M21`:

- month 1 at $10,000,000.00, month 2 at -$5,000,000.00, month 3 at $5,000,000.00,
- expected 6,701.93 and actual 10,052.89 to the cent (the panel shows six decimals).

The correct commission sample (`commission-correct`) should show the same rule as Holds.

## Differences

If a figure differs from the ones above, report it as a difference with the text the page showed. Do not correct it, round it to match, or edit any file to make it agree.
