# Ghost check run, 2026-11-27

Kiro checked the hero ghost through the coldspot-ghost-check power and the playwright MCP server on 2026-11-27, branch kiro-mcp-power (IAC-517). The sample workbooks are invented test material, not real users' sheets.

## AI-built commission sheet

Sample button "AI-built commission sheet". Workbook summary heading: `commission-ai-built.xlsx` ("Tracker: 189 formula cells"). After "Check rules" the page showed one rule.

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

Sample button "Correct commission sheet". Workbook summary heading: `commission-correct.xlsx` ("Tracker: 188 formula cells"). After "Check rules" the page showed one rule.

- Rule name: "Tracker!M21 should stay the same when Tracker!B20 refunds an amount and Tracker!B21 rebooks the same amount, with Tracker!B19 as the base."
- Status: "Holds"
- Pay cell: no separate pay cell line was shown for a held rule. The rule name names Tracker!M21.
- Breaking_Input lines: none shown.
- Expected and actual values: none shown.
- Page text: "Holds. Coldspot tried 78 scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried."

## Comparison with the skill's worked example

The skill expects Broken on Tracker!M21, with month 1 at 10,000,000, month 2 at -5,000,000, month 3 at 5,000,000, expected 6,701.93 and actual 10,052.89 to the cent, and Holds on the correct sheet. For this comparison only, I rounded the page's six-decimal values to the cent: 6,701.925706 becomes 6,701.93 and 10,052.888559 becomes 10,052.89.

- Cell: Tracker!M21 matches.
- Inputs: Tracker!B19, B20 and B21 show 10,000,000.00, -5,000,000.00 and 5,000,000.00. They match the skill's three amounts. The page labels them by cell (B19, B20, B21), not as months 1, 2 and 3.
- Expected: 6,701.93 after rounding. Matches.
- Actual: 10,052.89 after rounding. Matches.
- Correct sheet: Holds. Matches.

No difference was found in the figures. The one difference in form is the month wording versus the cell labels, and the missing expected and actual labels noted above.

## Tools called, in order

1. `load_resource` with `skill::ghost-check`. It failed: that ID is not in the catalogue.
2. `execute_bash` to list the power folder. A hook blocked it before it ran.
3. `read_file` on `powers/coldspot-ghost-check/POWER.md`. It failed: the file does not exist.
4. `read_file` on `powers/coldspot-ghost-check/skills/ghost-check/SKILL.md`. It succeeded.
5. `load_resource` for the playwright tools `browser_snapshot`, `browser_wait_for`, `browser_click` and `browser_navigate`.
6. `browser_navigate` to `http://127.0.0.1:4173/`.
7. `browser_snapshot`.
8. `browser_click` on "AI-built commission sheet".
9. `browser_snapshot`.
10. `browser_click` on "Check rules".
11. `browser_snapshot`. The rule already showed Broken, so `browser_wait_for` was not called.
12. `browser_click` on "Correct commission sheet".
13. `browser_snapshot`.
14. `browser_click` on "Check rules".
15. `browser_snapshot` of the Rules region only.

Was the power's skill loaded into my context? Its text is in my context, because I read `SKILL.md` with `read_file` (step 4) and followed its steps. I cannot tell that the power was activated through Kiro's power mechanism: loading it by ID failed, because the catalogue in this session lists no power or ghost-check entry. I did not call any power activation tool.

## Limits

- One run, one browser: Chromium headless shell in the dev container, against the production build served by `e2e/server.ts`. I did not observe the browser type or the server myself. They come from the task statement and the skill.
- The smallest breaking input is the smallest found among the scenarios tried, not a proof.
- A Holds result covers the 78 scenarios tried and nothing else.
- `browser_navigate` and `browser_click` returned their snapshots as file paths, not inline. I read the page through separate `browser_snapshot` calls. After the second "Check rules" click I took a snapshot of the Rules region only, so the workbook summary was not re-read at that point.
- The second sample's rule is numbered "Rule 2" in the form, and the first sample's is "Rule 1". I did not compare the two further.
