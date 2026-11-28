# Ghost check run, 2026-11-28

Kiro checked the hero ghost through the coldspot-ghost-check power's ghost-check skill and the playwright MCP server, branch kiro-mcp-power (IAC-517). The date comes from the timestamps in the Playwright snapshot file names (UTC, 04:14 to 04:15). The sample workbooks are invented test material, not real users' sheets.

This is a second run. The power was installed again from commit 7520660 before this run, and that copy has the retry step in step 1 (wait 5 seconds and navigate again, up to 12 times). The previous run used the copy installed before the retry step was added. In this run the first navigation loaded the page, so the retry step was not needed and `browser_wait_for` was not called. The playwright server now runs in the compose service `mcp`, which has no network, and this agent has only four browser tools: navigate, snapshot, click and wait_for.

## AI-built commission sheet

Sample button "AI-built commission sheet". Workbook summary heading: `commission-ai-built.xlsx` ("Tracker: 189 formula cells"). Before the check the rule showed "Not checked yet". After "Check rules" the page showed one rule.

- Rule name: "Tracker!M21 should stay the same when Tracker!B20 refunds an amount and Tracker!B21 rebooks the same amount, with Tracker!B19 as the base."
- Status: "Broken"
- Pay cell: "Tracker!M21"
- Breaking_Input lines:
  - "Tracker!B19 set to 10,000,000.00"
  - "Tracker!B20 set to -5,000,000.00"
  - "Tracker!B21 set to 5,000,000.00"
- Expected: "6,701.925706"
- Actual: "10,052.888559"
- Closing note on the page: "This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks."

The snapshot lists the two values as two bare paragraphs after the input lines, with no "expected" or "actual" label in its text. I read the first as expected and the second as actual, which is the order the skill gives. The snapshot alone does not confirm the labels.

## Correct commission sheet

Sample button "Correct commission sheet". Workbook summary heading: `commission-correct.xlsx` ("Tracker: 188 formula cells"). After "Check rules" the page showed one rule, labelled "Rule 2" in its form.

- Rule name: "Tracker!M21 should stay the same when Tracker!B20 refunds an amount and Tracker!B21 rebooks the same amount, with Tracker!B19 as the base."
- Status: "Holds"
- Pay cell: no separate pay cell line was shown for a held rule. The rule name names Tracker!M21.
- Breaking_Input lines: none shown.
- Expected and actual values: none shown.
- Page text: "Holds. Coldspot tried 78 scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried."

## Comparison with the skill's worked example

The skill expects Broken on Tracker!M21, with month 1 at 10,000,000, month 2 at -5,000,000, month 3 at 5,000,000, expected 6,701.93 and actual 10,052.89 to the cent, and Holds on the correct sheet. Only for this comparison, I rounded the page's six-decimal values to the cent: 6,701.925706 becomes 6,701.93 and 10,052.888559 becomes 10,052.89. The page itself shows six decimals and I did not round anything in the quotes above.

- Cell: Tracker!M21 matches.
- Inputs: Tracker!B19, B20 and B21 show 10,000,000.00, -5,000,000.00 and 5,000,000.00. They match the skill's three amounts. The page labels them by cell (B19, B20, B21), not as months 1, 2 and 3.
- Expected: 6,701.93 after rounding. Matches.
- Actual: 10,052.89 after rounding. Matches.
- Correct sheet: Holds. Matches.

No difference was found in the figures. The differences in form are the month wording versus the cell labels, and the missing expected and actual labels noted above.

## Tools called, in order

1. `load_resource` with id `plugin::coldspot-ghost-check::skill::ghost-check`. It succeeded.
2. `read_file` on `docs/ghost-check-run.md`, to see the sections to keep. I read nothing under `powers/`.
3. `load_resource` for the playwright tools `browser_navigate`, `browser_snapshot`, `browser_click` and `browser_wait_for`, in one batch.
4. `tool_call` `browser_navigate` to `http://127.0.0.1:4173/`. The page loaded on the first try.
5. `tool_call` `browser_snapshot`. It showed the six sample buttons and "There are no rules to check."
6. `tool_call` `browser_click` on "AI-built commission sheet".
7. `tool_call` `browser_snapshot`. The summary showed `commission-ai-built.xlsx` and the rule read "Not checked yet".
8. `tool_call` `browser_click` on "Check rules".
9. `tool_call` `browser_snapshot` of the Rules region. The rule already showed Broken, so `browser_wait_for` was never called.
10. `tool_call` `browser_snapshot` with depth 3, to refresh the refs.
11. `tool_call` `browser_click` on "Correct commission sheet".
12. `tool_call` `browser_snapshot` with depth 4. The summary showed `commission-correct.xlsx`.
13. `tool_call` `browser_click` on "Check rules".
14. `tool_call` `browser_snapshot` of the Rules region with depth 4. It showed Holds with the 78-scenario text quoted above.

## How the skill reached my context

The tool call was `load_resource` with `{"id": "plugin::coldspot-ghost-check::skill::ghost-check"}`. The session catalogue lists that ID under the plugin "coldspot-ghost-check" ("Checks a Coldspot ghost in the browser..."). The result began "**Skill: ghost-check**" and returned the skill's front matter and body: the purpose, the five steps (step 1 includes the retry instruction), the worked hero example and the Differences section. I followed that text. This is Kiro's own resource loading for a plugin skill. I did not call any separate power activation tool, and none was listed.

## Limits

- One run, one browser. I did not observe the browser type, the server or the build myself. The skill says the playwright server runs in the compose service `mcp` against the production build on port 4173.
- The smallest breaking input is the smallest found among the scenarios tried, not a proof.
- A Holds result covers the 78 scenarios tried and nothing else.
- `browser_navigate` and `browser_click` returned their snapshots as file paths, not inline. I read the page through separate `browser_snapshot` calls. I did not open those saved files.
- Snapshots after the "Check rules" clicks covered the Rules region only, so the workbook summary was not re-read at those moments.
- The first sample's rule is "Rule 1" and the second sample's is "Rule 2" in the form. I did not compare the two further.
- I did not check the pay cell or input cells in the workbook itself, only what the panel showed.
- The retry step was not exercised, because the page loaded on the first navigation. This run does not show that the retry step works.
