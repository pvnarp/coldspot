# Ghost check run, 2026-11-28

Kiro checked the hero ghost through the coldspot-ghost-check power's ghost-check skill and the playwright MCP server, branch kiro-premerge-review (IAC-517). The date comes from the timestamps in the Playwright snapshot file names (UTC, 05:03). The sample workbooks are invented test material, not real users' sheets.

This is a third run. It happened on branch kiro-premerge-review at commit 29998a8, which has the same power and skill as main 022c868 (PR #74 merged). The power was installed from commit e205374, whose power folder is identical to 29998a8's (Claude Code compared the installed copy with the repo before the run). The previous run (commit 7520660) used an earlier wording of step 1 of the skill. In this run the first navigation loaded the page, so the retry step (wait 5 seconds and navigate again, up to 12 times) was not used and `browser_wait_for` was not called. The playwright server runs in the compose service `mcp`, which has no network, and this agent has only four browser tools: navigate, snapshot, click and wait_for.

## AI-built commission sheet

Sample button "AI-built commission sheet". Workbook summary heading: `commission-ai-built.xlsx` ("Tracker: 189 formula cells"). Before the check the page showed "There are no rules to check." in the Rules region. After the sample loaded, the Rules region had a "Check rules" button and one rule, "Rule 1". After "Check rules" the page showed one rule result.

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
3. `tool_call` `browser_navigate` to `http://127.0.0.1:4173/`, sent in the same response as the read in step 2 and before the tool was loaded. Kiro refused it with "Tool ... has not been loaded yet". It did not reach the browser, so it is not a navigation failure and not a use of the retry step.
4. `load_resource` for `browser_navigate`, `browser_wait_for`, `browser_snapshot` and `browser_click`, in one batch. All four loaded.
5. `tool_call` `browser_navigate` to `http://127.0.0.1:4173/`. The page loaded on the first try (title "Coldspot").
6. `tool_call` `browser_snapshot`. It showed the six sample buttons and "There are no rules to check."
7. `tool_call` `browser_click` on "AI-built commission sheet".
8. `tool_call` `browser_snapshot` with depth 4. The summary showed `commission-ai-built.xlsx` and a "Check rules" button.
9. `tool_call` `browser_click` on "Check rules".
10. `tool_call` `browser_snapshot` of the Rules region with depth 6. The rule already showed Broken, so `browser_wait_for` was never called.
11. `tool_call` `browser_click` on "Correct commission sheet" with the ref from step 6. It returned the error "Ref e22 not found in the current page snapshot. Try capturing new snapshot." because the last snapshot covered only the Rules region.
12. `tool_call` `browser_snapshot` with depth 3, to refresh the refs.
13. `tool_call` `browser_click` on "Correct commission sheet". It succeeded.
14. `tool_call` `browser_snapshot` with depth 4. The summary showed `commission-correct.xlsx`.
15. `tool_call` `browser_click` on "Check rules".
16. `tool_call` `browser_snapshot` of the Rules region with depth 4. It showed Holds with the 78-scenario text quoted above.

## How the skill reached my context

The tool call was `load_resource` with `{"id": "plugin::coldspot-ghost-check::skill::ghost-check"}`. The session catalogue lists that ID under the plugin "coldspot-ghost-check" ("Checks a Coldspot ghost in the browser..."). The result began "**Skill: ghost-check**" and returned the skill's front matter and body: the purpose, the five steps (step 1 includes the retry instruction and the instruction to report a tool error as shown without retrying), the worked hero example and the Differences section. I followed that text. This is Kiro's own resource loading for a plugin skill. I did not call any separate power activation tool, and none was listed.

## Limits

- One run, one browser. I did not observe the browser type, the server or the build myself. The skill says the playwright server runs in the compose service `mcp` against the production build on port 4173.
- I did not check which commit the installed power came from. Claude Code corrected the install line above after the run: the task description named 29998a8, but the power was installed from e205374, with the same power folder. The skill text I received is what I followed.
- The smallest breaking input is the smallest found among the scenarios tried, not a proof.
- A Holds result covers the 78 scenarios tried and nothing else.
- `browser_navigate` and `browser_click` returned their snapshots as file paths, not inline. I read the page through separate `browser_snapshot` calls. I did not open those saved files.
- Snapshots after the "Check rules" clicks covered the Rules region only, so the workbook summary was not re-read at those moments.
- The first sample's rule is "Rule 1" and the second sample's is "Rule 2" in the form. I did not compare the two further.
- I did not check the pay cell or input cells in the workbook itself, only what the panel showed.
- The retry step was not exercised, because the page loaded on the first navigation. This run does not show that the retry step works.
- One click failed on a stale ref (tool call 11). I did not retry it blindly: I took a fresh snapshot, then clicked again.

## Delayed start run

Why the build was delayed: this run tested the skill's retry step, which the earlier run did not use. For this run only, Claude Code added an uncommitted `compose.override.yaml` that makes the `mcp` service wait 25 seconds before the app build, so the app was not up at the first navigation. This was a temporary override, not the committed setup. Claude Code removes it after the run. I did not see the override file and did not read anything under `powers/`. I know about the delay from the task description only.

Skill loading: `load_resource` with id `plugin::coldspot-ghost-check::skill::ghost-check`. It succeeded. Then I loaded `browser_click`, `browser_snapshot`, `browser_navigate` and `browser_wait_for` and made the first navigation right after, with no wait.

Navigate attempts and waits, in order (the tool gave no clock time; the snapshot file names carry UTC times, 05:05:12 to 05:05:28 on 2026-11-28):

1. `browser_navigate` to `http://127.0.0.1:4173/`. Error: `MCP tool error: ### Error` then `Error: browserBackend.callTool: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4173/`.
2. `browser_wait_for` with time 5. Result: "Waited for 5 seconds".
3. `browser_navigate`. Same error, `net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4173/`.
4. `browser_wait_for` with time 5. Result: "Waited for 5 seconds".
5. `browser_navigate`. Same error, `net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4173/`.
6. `browser_wait_for` with time 5. Result: "Waited for 5 seconds".
7. `browser_navigate`. Result: `await page.goto('http://127.0.0.1:4173/');` with "Page URL: http://127.0.0.1:4173/" and "Page Title: Coldspot". It succeeded.

That is four navigate attempts (three refused, the fourth loaded) and three `browser_wait_for` calls of 5 seconds each, 15 seconds of waiting in total. The snapshot file names in the wait results were stamped 05-05-12, 05-05-19 and 05-05-26, and the successful navigation 05-05-28.

Result for the AI-built commission sheet, as the page showed it after pressing "AI-built commission sheet" and then "Check rules". The summary heading was `commission-ai-built.xlsx` with "Tracker: 189 formula cells".

- Rule: "Tracker!M21 should stay the same when Tracker!B20 refunds an amount and Tracker!B21 rebooks the same amount, with Tracker!B19 as the base."
- Status: "Broken"
- Pay cell: "Tracker!M21"
- Inputs: "Tracker!B19 set to 10,000,000.00", "Tracker!B20 set to -5,000,000.00", "Tracker!B21 set to 5,000,000.00"
- Two values: "6,701.925706" and "10,052.888559". The snapshot shows them as two bare paragraphs with no label. I read them as expected then actual, in the skill's order.
- Note shown: "This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks."

The first snapshot after pressing "Check rules" already showed the result, so I did not wait for a running state.

Did I follow the retry instruction as written: yes. Step 1 says to call `browser_wait_for` with a time of 5 seconds and navigate again, up to 12 times, and to report the last error if it still fails. I waited 5 seconds after each refused navigation and navigated again, and the fourth attempt succeeded, well under the limit of 12. I did not stop early and did not add waits beyond the instruction.

What was unclear in the instruction:
- "Up to 12 times" can mean 12 retries after the first attempt (13 navigations) or 12 navigations in total. This run did not need to decide.
- The skill says the first navigation "can fail". It does not say whether a failed navigation tool error counts as a "browser tool error" that the same step says to report without retrying. I read the `net::ERR_CONNECTION_REFUSED` case as covered by the retry rule, since the step names it. A different error would have been reported and not retried.
- The tool gave no wall clock time, so I could not confirm the delay was about 25 seconds. The 15 seconds of waiting plus call overhead is shorter than that, so the server probably came up for a reason other than the wait alone, or the delay began earlier than my first call. I did not look into it.

Limits:
- One run, one browser (Chromium through the playwright MCP server, which I did not observe directly).
- A deliberate delay of about 25 seconds from a temporary override that I did not see. The measured evidence is only the three refused navigations, the 5-second waits and the snapshot file name times.
- This run covers the refused-connection retry path only, for the AI-built sample. It did not repeat the correct commission sample.
- The smallest breaking input is the smallest found among the scenarios tried, not a proof.
- The two values were read by position, not by label.
