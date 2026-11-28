# Ghost check run, 2026-11-28

Kiro checked the hero ghost through the coldspot-ghost-check power's ghost-check skill and the playwright MCP server, branch kiro-premerge-review (IAC-517). The date comes from the timestamps in the Playwright snapshot file names (UTC, 05:03 for the third run; each later section gives its own times). The sample workbooks are invented test material, not real users' sheets. The section "Run with the final skill wording" is the CLI run with the final skill wording, and the earlier sections used the wording before commit 23edc64. The last section compares it with a run in the Kiro IDE.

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

## Run with the final skill wording

A first attempt at this run, on 2026-11-28, stopped because the agent did not load the deferred playwright browser tools, although Kiro's MCP log showed the playwright server connected and its tools listed.

Install: the power was installed from commit 23edc64, which reworded step 1 of the skill (up to 12 more retries, 13 navigations in all, and only `net::ERR_CONNECTION_REFUSED` retried). Claude Code compared the installed copy with the repo before the run and reported that they match. I did not read anything under `powers/`, and I did not check the install myself. No override was in place, as the task description says. The snapshot file names carry UTC times 05:24:22 to 05:24:35 on 2026-11-28.

Tool calls, in order:

1. `load_resource` with id `plugin::coldspot-ghost-check::skill::ghost-check`. It succeeded.
2. `read_file` on `docs/ghost-check-run.md`, and `load_resource` for `browser_click`, `browser_snapshot`, `browser_wait_for` and `browser_navigate`, in one batch. All four loaded.
3. `browser_navigate` to `http://127.0.0.1:4173/`. Result: `await page.goto('http://127.0.0.1:4173/');`, "Page URL: http://127.0.0.1:4173/", "Page Title: Coldspot". It loaded on the first try.
4. `browser_wait_for`: not called, because the first navigation succeeded.
5. `browser_snapshot`. It showed the six sample buttons and "There are no rules to check."
6. `browser_click` on "AI-built commission sheet". Result: `await page.getByRole('button', { name: 'AI-built commission sheet' }).click();`.
7. `browser_snapshot` with depth 4. The summary heading was `commission-ai-built.xlsx` ("Tracker: 189 formula cells") and a "Check rules" button was present.
8. `browser_click` on "Check rules". Result: `await page.getByRole('button', { name: 'Check rules' }).click();`.
9. `browser_snapshot` of the Rules region with depth 8. The rule already showed "Broken".
10. `browser_click` on "Correct commission sheet" using the ref from step 5. Error: `MCP tool error: ### Error` then `Error: Ref e22 not found in the current page snapshot. Try capturing new snapshot.` The last snapshot had covered only the Rules region. This is not a retry case in the skill, and it was not a navigation.
11. `browser_snapshot` with depth 3, to refresh the refs.
12. `browser_click` on "Correct commission sheet". Result: `await page.getByRole('button', { name: 'Correct commission sheet' }).click();`.
13. `browser_snapshot` with depth 4. The summary heading was `commission-correct.xlsx` ("Tracker: 188 formula cells").
14. `browser_click` on "Check rules". Result: `await page.getByRole('button', { name: 'Check rules' }).click();`.
15. `browser_snapshot` of the rules list with depth 5. It showed the held result.

Result for the AI-built commission sheet, as the page showed it:

- Rule: "Tracker!M21 should stay the same when Tracker!B20 refunds an amount and Tracker!B21 rebooks the same amount, with Tracker!B19 as the base."
- Status: "Broken"
- Pay cell: "Tracker!M21"
- Breaking_Input lines: "Tracker!B19 set to 10,000,000.00", "Tracker!B20 set to -5,000,000.00", "Tracker!B21 set to 5,000,000.00"
- Two values: "6,701.925706" and "10,052.888559". The snapshot shows them as two bare paragraphs with no label. I read them as expected then actual, in the skill's order. The page text does not confirm the labels.
- Note shown: "This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks."

Result for the correct commission sheet, as the page showed it:

- Rule: the same sentence as above, in the form labelled "Rule 2".
- Status: "Holds"
- Text: "Holds. Coldspot tried 78 scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried."
- No pay cell line, breaking input or values were shown.

Comparison with the third run:

- Status Broken on the AI-built sheet: matches.
- Pay cell "Tracker!M21": matches.
- Tracker!B19 "10,000,000.00": matches. Tracker!B20 "-5,000,000.00": matches. Tracker!B21 "5,000,000.00": matches.
- First value "6,701.925706": matches.
- Second value "10,052.888559": matches.
- Correct sheet status "Holds": matches.
- Correct sheet scenarios "78": matches.
- Summary headings and formula counts (189 and 188): match.

Against the skill's worked example, with the page's six decimals rounded to the cent only for this comparison, 6,701.93 and 10,052.89 match. The page showed six decimals and the quotes above are unrounded.

Retry step: not used. The first navigation loaded the page, so no `browser_wait_for` call was made and the new wording of step 1 (12 more retries, 13 navigations, only `net::ERR_CONNECTION_REFUSED`) was not exercised. This run does not show that the retry step works.

Unclear in the final wording: nothing in step 1 was unclear to me. The "up to 12 more times (13 navigations in all)" count now settles the earlier ambiguity, but I did not need it. Two small gaps remain in other steps. Step 2 does not say that refs go stale when a snapshot covers only part of the page, which caused the one failed click (call 10). Step 4 lists "expected and actual values", but the page shows the two values with no labels, so the order is an assumption.

Limits: one run, one browser. I did not observe the browser type, the server or the build. The smallest breaking input is the smallest found among the scenarios tried, not a proof. A Holds result covers the 78 scenarios tried and nothing else. The samples are invented test material, not real users' sheets. I did not open the saved snapshot files or check cells in the workbook itself.

## Kiro IDE run, compared with the CLI

Claude Code wrote this section from the owner's log on IAC-517 (2026-11-28). The owner checked the same hero ghost in the Kiro IDE on main 7921937, in a second checkout, in Supervised mode, with the coldspot agent.

| | Kiro CLI (section above) | Kiro IDE |
|---|---|---|
| Commit | 7c2f148, power from 23edc64 | main 7921937 |
| Mode | headless (`--no-interactive`); the launch command trusted the four browser tools with `--trust-tools` | Supervised |
| Playwright server | connected; a first attempt stopped before loading the browser tools, and the rerun loaded the four it uses | connected, 25 tools listed |
| Power | skill loaded and used | installed, skill loaded and used |
| Tracker!M21 | Broken | Broken |
| Breaking input | B19 10,000,000.00, B20 -5,000,000.00, B21 5,000,000.00 | the same |
| Correct sheet | Holds, 78 scenarios | not in the log |
| Values | 6,701.925706 and 10,052.888559 on the page | expected 6,701.93, actual 10,052.89 |
| Cost | not recorded | 1.28 credits, 1m 9s |

The values agree at the cent. The IDE figure of 25 tools is the server's full list; the log does not say whether the IDE agent was limited to the four browser tools the CLI agent uses.

One setup difference: Compose names the `mcp_npm` volume after the checkout folder (the project name), so the second checkout's volume did not hold the fetched package. In this IDE run the playwright server did not connect until `docker compose run --rm mcp-fetch` ran once there, and until then the IDE log only said "Connection closed". The CLI runs used the main checkout, whose volume was already fetched.
