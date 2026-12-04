# Requirements Document

## Introduction

Coldspot tests a spreadsheet's real formulas against plain-English rules using thousands of generated inputs. Spec 1 (`.kiro/specs/workbook-import-formula-runner/`) opens a workbook and evaluates it in a worker. Spec 2 (`.kiro/specs/rules-check/`) checks rules against it and reports each rule as Holds, Broken, Can't test or Not_Run. Both are built and both stay as they are, with three small exceptions, each named in spec 2's text with a pointer to this spec: a money flag on rule data (Requirement 11, Linear IAC-627), the start of a Check by the "Run the sample" button (Requirement 5, criterion 2) and the carrying over of Rules on the recheck row (Requirement 12, criterion 8). Spec 2's number display (Plain_Number) is not changed.

This spec is the screens. A judge or a finance user opens the site, runs the sample in one click, and sees which cell breaks and why, without reading documentation. It adds three steps and the screens inside them:

- Step 1, open a sheet: the landing page, the drop zone, the sample list and the four file problems.
- Step 2, say what should hold: rule templates written as sentences with cell slots, and plain-words hints when a rule needs a fix.
- Step 3, see what breaks: the Checking screen, the Overview with a workbook map and a ghost marker on the broken cell, the Findings view, the Finding detail, and All clear.

It also adds the few data fields the screens need: a count of testable formula cells out of all formula cells per sheet (Requirement 9), a Money_Flag on rule templates that shows marked figures as dollars and cents (Requirement 11), and labels for the refund rule's two figures (Requirement 11). It covers the visual system (light design only, self-hosted fonts, a layout for phone widths), the page icons and share image, and the README wording that the app tests a sheet and does not prove it.

The app opens on the Overview after every run. Rules last for the current visit only, as spec 2 Requirement 3, criterion 3 states. Every screen runs under the production Content Security Policy of spec 1 without loosening it, and no file content or cell data leaves the page.

Out of scope for this feature:

- Any change to the formula engine, the importer, the workers, the Probe_Budget, the probe generation, the narrowing, or the status rules of spec 1 and spec 2. The changes to spec 2 are the three of the Introduction: the Money_Flag (Requirement 11), the Run_Sample_Button start (Requirement 5) and the Recheck_Row carry-over (Requirement 12).
- A dark theme.
- Saving rules, results or files to disk, to browser storage or to a server.
- Reading number formats from the workbook (spec 2 Open Point 6, deferred change request CR-D1). Requirement 11 works without it.
- A ghost drawn over a real spreadsheet grid. The ghost of this spec is a marker on a cell tile of the Workbook_Map and beside a cell name.
- Rule kinds beyond the four of spec 2, and any rule written by a model.
- Analytics, error reporting services, cookies and any third-party script, font or image.
- A new dependency. If the design finds one is needed, it is a question for the owner and not a decision of this spec. Fonts are files copied into the repository, and no accessibility checker package is added.

Nothing in this document records a run, a test result or a verification. The figures that name sample sheets (6,701.93, 10,052.89, 9,000.00 and 0.12) come from spec 2 and the owner and have not been reproduced by the Coldspot_App. The count of 189 formula cells on the Tracker sheet of the AI-built commission sheet is copied from `docs/ghost-check-run.md`, which records it from the page's summary heading in a browser run, and no test has asserted it yet. Requirement 9, criterion 14 requires that test.

## Glossary

Terms of spec 1 and spec 2 are used with the meaning given in their glossaries. The ones this spec relies on are listed first.

- **Coldspot_App**: The browser application of spec 1.
- **Workbook_Model**: Plain, serializable data describing every sheet of a loaded workbook, as in spec 1. The page holds it on the loaded workbook (spec 2 design, CR-1).
- **Engine_Worker**: The Web Worker in which the Formula_Engine runs, as in spec 1.
- **Sample_Workbook**: An .xlsx file bundled in the repository and listed in the Coldspot_App, built from invented data, as in spec 1. Each has a manifest id.
- **Workbook_Data**: The cell values, formula text, file content and file name of a workbook the user supplies, and any text copied or derived from them, as in spec 1. For this spec, sheet names, cell addresses, rule parameters, expected values, actual values, Breaking_Inputs, tile contents of the Workbook_Map and Copy_Text are Workbook_Data.
- **Cannot_Test_Mark**: A finding attached to a cell that the Formula_Engine cannot evaluate or cannot test reliably, as in spec 1 Requirement 9. A cell can carry several.
- **Finding**: A Cannot_Test_Mark, Lookup_Warning, error-value finding, circular-reference finding, Name_Conflict_Finding or Out_Of_Scope_Notice, as in spec 1.
- **Findings_Panel**: The part of the Coldspot_App that lists every Finding for the loaded workbook, as in spec 1 Requirement 14. It is not the Results_View of this spec.
- **Out_Of_Scope_Notice**: A message that names a macro, pivot table or link to another file found in a loaded file, as in spec 1 Requirement 12.
- **Import_Rejection**: One of the rejections of spec 1 Requirement 3, for example too large or wrong extension.
- **Engine_Failure**: A failure of the Engine_Worker as in spec 1 Requirement 13.
- **Rule**, **Rule_Binding**, **Rule_Sentence**, **Rule_Status**, **Rule_Result**, **Check**, **Bundled_Rule**, **Breaking_Input**, **Breaking_Pair**, **Probe_Range**, **Scenarios_Tried**, **Not_Narrowed_Note**, **Cell_Label**, **Cell_Number_Format**, **Plain_Number**, **Display_Number**, **Watched_Cell**, **Total_Cell**, **Input_Cell**, **Sort_Block**, **Base_Cell**, **Refund_Cell**, **Rebooking_Cell**, **Unchanged_Rule**, **Direction_Rule**, **Bounds_Rule**, **Totals_Rule**, **Resort_Pattern**, **Offsetting_Pair_Pattern**, **Reference**: As in spec 2.
- **Rules_Panel**: The part of the Coldspot_App that lists Rules, starts a Check and shows Rule_Results, as in spec 2. In this spec, the Step 2 screens, the Checking screen, the Overview, the Results_View, the Finding_Detail and the All_Clear_State together take over its work, and every requirement of spec 2 that names the Rules_Panel applies to those screens (Requirement 1, criterion 8).
- **Ghost**: The mark that Coldspot puts on a cell where a Rule breaks. In this spec it is a Ghost_Marker.
- **Ghost_Marker**: A small inline SVG shape with an accessible text name, drawn on the Map_Tile of a cell where a Rule is Broken and beside the Cell_Label of that cell in the Finding_Detail. It is never the only sign of a break: a text label always accompanies it.
- **Screen**: One of the states of the Coldspot_App that Requirements 2 to 14 name: Landing, Loading, File_Problem, Say_Screen, Fix_Screen, Checking_Screen, Overview, Results_View, Finding_Detail and All_Clear_State.
- **Step**: One of three groups of Screens: Step 1 (Landing, Loading, File_Problem), Step 2 (Say_Screen, Fix_Screen) and Step 3 (Checking_Screen, Overview, Results_View, Finding_Detail, All_Clear_State).
- **Step_Track**: The row in the Top_Band that names the three Steps and marks the current one.
- **Top_Band**: The strip across the top of every Screen. It holds the mark, the name Coldspot, the Step_Track and, on the Landing, the Run_Sample_Button.
- **Heat_Button**: The one button of a Screen that carries the strongest colour of the design and names that Screen's main action. A Screen has at most one.
- **Run_Sample_Button**: The Heat_Button of the Landing, labelled "Run the sample".
- **Hero_Sample**: The Sample_Workbook with the manifest id `commission-ai-built`.
- **Guided_Run**: The one action started by the Run_Sample_Button: fetch and load the Hero_Sample, then start a Check of its Bundled_Rules, then show the Overview.
- **Landing**: The Screen shown while no workbook is loaded and no load is running.
- **Loading**: The Screen state while a file or a sample is being read, imported and loaded.
- **File_Problem**: A Screen state of Step 1 that tells the user what is wrong with a file. The four named problems are Too_Large, Wrong_Type, Macros_Warning and No_Formulas.
- **Too_Large**, **Wrong_Type**: The File_Problems for the Import_Rejections `too_large` and for `bad_extension` or `not_workbook` of spec 1.
- **Macros_Warning**: The notice shown when a loaded file carries the macros Out_Of_Scope_Notice. The file still loads.
- **No_Formulas**: The File_Problem for a loaded workbook whose sheets together hold no Formula_Cell.
- **Drop_Zone**: The area of the Landing where the user drops a file or chooses one with a file picker.
- **Say_Screen**: The Step 2 Screen "Say what should hold" that offers Rule_Templates.
- **Fix_Screen**: The Step 2 Screen "Rule needs a fix" that shows Fix_Hints.
- **Rule_Template**: A card that shows one kind or pattern of Rule as its Rule_Sentence with Cell_Slots.
- **Money_Flag**: A boolean field of the data of a Rule_Template and of the Rule built from it (the optional field `money` of spec 2's `RuleSpec`, where absent means false). When true, it marks the result figures of that Rule as money (Requirement 11).
- **Money_Number**: A number written as "$" followed by the absolute value rounded to the nearest value at two decimals with ties away from zero, grouped in thousands with commas, with a period before the decimals and exactly two decimals, and with a hyphen-minus before the "$" when the rounded value is not zero. For example 6701.925706 reads $6,701.93 and -5000000 reads -$5,000,000.00.
- **Cell_Slot**: An input inside a Rule_Template's sentence where the user names a cell, a range, a number or a Probe_Range part.
- **Fix_Hint**: A plain-words sentence that says what is wrong with a Rule_Binding, plus a Suggested_Fix.
- **Suggested_Fix**: A plain-words sentence that says what to change.
- **Checking_Screen**: The Step 3 Screen shown while a Check runs.
- **Overview**: The Step 3 Screen that shows the Workbook_Map, the Map_Key, the Testable_Count, the Rules with their Verdict_Chips and the View_Switch. It is the Screen the Coldspot_App shows after every Check.
- **Results_View**: The Step 3 Screen titled "Findings" that lists Rule_Results by group. It is a view of Rule_Results and is separate from the Findings_Panel. The user-facing title "Findings" follows the product's wording. In this document, the word Finding without a prefix still means the spec 1 Finding.
- **Result_Group**: One of the groups of the Results_View: Broken, Holds, Can't test and Needs a fix.
- **Finding_Detail**: The Step 3 Screen for one Broken Rule.
- **All_Clear_State**: The state of the Overview when every Rule of the Check has the status Holds (Requirement 14).
- **View_Switch**: The control on the Overview and the Results_View that moves between those two Screens.
- **Verdict_Chip**: The small label that shows a Rule_Status: Broken, Holds, Can't test, Needs a fix (for Not_Run) or Not checked yet.
- **Workbook_Map**: A picture of the sheets of the loaded workbook made of Map_Tiles.
- **Map_Tile**: The mark for one cell, or one block of cells, of a sheet on the Workbook_Map.
- **Map_Key**: The legend that names each Map_Tile class.
- **Compare_Row**: The two-sided row of the Finding_Detail that shows the expected side and the actual side of a Rule_Result.
- **Off_By**: The size of the gap between the actual value and the expected value, defined in Requirement 13, criterion 4.
- **Tried_Strip**: The expandable strip of the Finding_Detail that states what was tried.
- **Copy_Text**: The text that the "Copy the breaking input" button puts on the clipboard.
- **Toast**: A short message that appears after an action, with the ARIA role status.
- **Recheck_Row**: The drop row of the Results_View where the user drops a revised file to check again.
- **Formula_Cell**: A formula as spec 1 Requirement 1, criterion 4 counts it: one cell with a formula, or one array formula however many cells its range covers. In the Workbook_Model it is a cell with a `formula` field, and an array formula is its anchor cell only.
- **Testable_Formula_Cell**: A Formula_Cell that carries no Cannot_Test_Mark. Defined fully in Requirement 9.
- **Testable_Count**: For one sheet, the number of Testable_Formula_Cells together with the number of Formula_Cells of that sheet. For the workbook, the sums over all sheets.
- **Reduced_Motion**: The browser setting `prefers-reduced-motion: reduce`.
- **Phone_Width**: A viewport that is 640 CSS pixels wide or narrower.
- **Design_Token**: A named colour, size or spacing value defined once in a stylesheet file and used by name.
- **Tint**: A pale background colour from the set of Design_Tokens that sets one card apart from the page.
- **Site_Config**: The one module that holds the values the owner fills in later: the address of the video and the address of the writeup.
- **Judge_Link**: A link on the Landing to the video or the writeup, whose address comes from the Site_Config.
- **Footer_Credit**: The plain-text line at the foot of every Screen.
- **Why_Line**: The one fixed-template sentence that states why a Rule is Broken, in plain words, built from the Rule_Result (Requirement 13, criterion 2).
- **Precise_Text**: A number written as the shortest decimal text of the number, grouped in thousands with commas, with a hyphen-minus when negative, and with no rounding. For example 0.004 reads 0.004 and 10052.888559 reads 10,052.888559.
- **Browser_Guided_Test**: A test of this feature that needs a real browser and is therefore not part of the Gate run.
- **Gate**: The project gate script `local-ci/gate.sh` and its `check_app` check, as in spec 1.

## Requirements

### Requirement 1: Page frame, Step_Track and Footer_Credit

**User Story:** As a first-time visitor, I want to see where I am in three steps on every screen, so that I never wonder what comes next.

#### Acceptance Criteria

1. THE Coldspot_App SHALL show the Top_Band on every Screen, holding the mark as inline SVG, the name "Coldspot" as text, and the Step_Track.
2. THE Step_Track SHALL name the three Steps in this order and with these words: "1 Open a sheet", "2 Say what should hold", "3 See what breaks".
3. THE Step_Track SHALL mark the current Step with `aria-current="step"` and with text, and SHALL mark each Step that the user has completed with the text "done", so that no state depends on colour alone.
4. WHILE no workbook is loaded, THE Step_Track SHALL show Steps 2 and 3 as unavailable and SHALL offer no way to open them.
5. WHILE a workbook with at least one Formula_Cell is loaded, THE Step_Track SHALL make Step 2 available, and WHILE a Check is running or a Check has given Rule_Results for the loaded workbook, THE Step_Track SHALL make Step 3 available.
6. WHEN the user chooses an available Step in the Step_Track, THE Coldspot_App SHALL show the Landing for Step 1, the Say_Screen for Step 2, and the Checking_Screen while a Check runs or else the Overview for Step 3, and SHALL change no Rule, no Rule_Result and no loaded workbook by that choice.
7. THE Coldspot_App SHALL show the Footer_Credit as plain text on every Screen: "Coldspot is open source under GPLv3. Built by Pavan Aripakula for Kiroween 2026 with Kiro. Sample sheets are invented test material." The Footer_Credit holds no link, no image and no script.
8. THE Screens of Step 2 and Step 3 SHALL together show everything that spec 2 gives the Rules_Panel, so that spec 2 Requirements 3, 6 and 12 to 16 hold for them, and THE Coldspot_App SHALL keep the Findings_Panel of spec 1 available as Requirement 12, criterion 9 states.
9. THE Coldspot_App SHALL use a light colour scheme only: it SHALL declare `color-scheme: light` and SHALL hold no style rule that depends on `prefers-color-scheme: dark`.
10. WHEN the Coldspot_App starts, THE Coldspot_App SHALL show the Landing.
11. IF an Engine_Failure occurs, THEN THE Coldspot_App SHALL show the Landing with the message of spec 1 Requirement 13 as a File_Problem, with no workbook and no Rule_Result, as spec 1 criterion 13.6 and spec 2 criterion 15.4 state.
12. FOR ALL combinations of workbook state, rules state and the user's navigation choices, THE Coldspot_App SHALL show exactly one Screen, and WHEN the same combination is given twice THE Coldspot_App SHALL show the same Screen (property, the Screen is a total function of the state).

### Requirement 2: Landing content

**User Story:** As a judge or a finance user, I want the first screen to say what Coldspot is for and let me start in one click, so that I do not need documentation.

#### Acceptance Criteria

1. WHILE the Landing is shown, THE Coldspot_App SHALL show these parts in this order: the Top_Band with the Run_Sample_Button, the headline, the line that says who the app is for, the "What a check finds" card, the Drop_Zone, the "Other sample sheets" disclosure, the Judge_Links, the privacy line, and the Footer_Credit.
2. THE headline SHALL read "Your spreadsheet can look right and still pay the wrong amount."
3. THE line that says who the app is for SHALL read "For finance and operations teams who get spreadsheets from an AI assistant or a colleague and keep working in Excel."
4. THE "What a check finds" card SHALL list these four lines, one for each kind of Rule, and then the line "Coldspot shows the cell and the smallest breaking input it found.", and then the line "Coldspot tests the scenarios it tries. A rule that holds is not a proof.": "A refund and the same rebooking change what a sheet pays.", "More sales lead to less pay.", "A total is not the sum of its rows.", "A result leaves the range it should stay in."
5. THE Run_Sample_Button SHALL be labelled "Run the sample" and SHALL sit in the Top_Band, and WHEN the user presses it, THE Coldspot_App SHALL start the Guided_Run of Requirement 5.
6. THE "Other sample sheets" disclosure SHALL start collapsed, SHALL expose its state with `aria-expanded`, SHALL be operable by keyboard, and SHALL list every Sample_Workbook of the manifest except the Hero_Sample, each with its label and its description, which labels it as invented test material (spec 1 Requirement 2, criterion 2).
7. WHERE the Site_Config holds an address for the video, THE Landing SHALL show a Judge_Link "Watch the video", and WHERE the Site_Config holds an address for the writeup, THE Landing SHALL show a Judge_Link "Read the writeup".
8. IF a Site_Config address is empty or is not an address that starts with `https://`, THEN THE Landing SHALL show no Judge_Link for it and no placeholder text for it.
9. THE Judge_Link SHALL open its address in a new browsing context with `rel="noopener noreferrer"`, and THE Coldspot_App SHALL send no request to that address except when the user follows the link.
10. THE privacy line SHALL read "Your file is read in this browser. Its contents are not sent anywhere."
11. THE Landing SHALL hold no text that tells the user a sheet is correct, safe or proven.

### Requirement 3: Drop_Zone states

**User Story:** As a user with my own sheet, I want the drop area to show me what it expects and what it is doing, so that I know my file was taken.

#### Acceptance Criteria

1. WHILE the Drop_Zone is empty, THE Drop_Zone SHALL show the text "Drop an .xlsx or .xlsm file here, or choose one", a visible button "Choose a file" that opens the file picker and works by keyboard, and the text "Up to 10 MiB. One file at a time."
2. WHEN a drag that carries files enters the Drop_Zone, THE Drop_Zone SHALL show its drag-over state, with a changed Tint and the text "Drop to open", and WHEN the drag leaves the Drop_Zone or the drop happens, THE Drop_Zone SHALL return to its empty state. A drag that carries no file SHALL NOT change the state.
3. THE Drop_Zone SHALL keep its drag-over state steady while the drag moves over the child elements of the zone.
4. WHEN the user drops or chooses files, THE Drop_Zone SHALL pass the files on unchanged to the open function of spec 1, and every check of count, extension and size SHALL stay with the service, as spec 1 Requirements 1 and 3 state.
5. WHILE a file or a sample is loading, THE Drop_Zone SHALL be disabled, SHALL show a status text "Reading your sheet" for a file and "Opening the sample" for a sample with the role status, and SHALL accept no second open.
6. WHEN the user drops a file on the page outside the Drop_Zone, THE Coldspot_App SHALL ignore the drop and stay on the current Screen.
7. THE Drop_Zone SHALL change its look through style classes only, and SHALL set no `style` attribute.
8. WHILE Reduced_Motion is set, THE Drop_Zone SHALL change state with no transition or animation.

### Requirement 4: File problems

**User Story:** As a user, I want a clear message and a next step when my file cannot be used, so that I know what to do.

#### Acceptance Criteria

1. WHEN spec 1 rejects a file with the code `too_large`, THE Coldspot_App SHALL show the Too_Large File_Problem: the text of spec 1 criterion 3.5 unchanged (the file size and the limit of 10 MiB), and the Suggested_Fix "Save a smaller copy, or remove sheets you do not need, and open it again."
2. WHEN spec 1 rejects a file with the code `bad_extension` or `not_workbook`, THE Coldspot_App SHALL show the Wrong_Type File_Problem: the text of spec 1 criterion 3.1 or 3.2 unchanged, and the Suggested_Fix "Save the sheet as an .xlsx file and open that file."
3. WHEN a loaded workbook carries the macros Out_Of_Scope_Notice of spec 1 criterion 12.1, THE Coldspot_App SHALL still load the workbook, and SHALL show the Macros_Warning on the Say_Screen and on the Overview: the text of spec 1 criterion 12.1 unchanged and the sentence "Results cover the formulas only."
4. WHEN a workbook finishes loading with every sheet loaded and its sheets together hold no Formula_Cell, THE Coldspot_App SHALL show the No_Formulas File_Problem with the text "This workbook has no formulas, so there is nothing to check. Coldspot tests formulas. Open a sheet that calculates something, or try the sample.", and SHALL make Step 2 unavailable for that workbook. The importer is not changed, and the file stays loaded.
5. WHEN spec 1 rejects a file with any other code (`unreadable`, `password_protected`, `empty`, `multiple_files`, `import_timeout`, `read_timeout`, `fetch_timeout`, `fetch_failed`), THE Coldspot_App SHALL show a File_Problem with the text of spec 1 unchanged and one Suggested_Fix sentence that is fixed for that code.
6. THE File_Problem of criteria 1, 2, 4 and 5 SHALL be shown on the Landing, SHALL carry the ARIA role alert, SHALL state the problem in its first sentence, and SHALL offer one Heat_Button, "Choose another file", that opens the file picker.
7. IF a file is rejected while a workbook is loaded, THEN THE Coldspot_App SHALL show the File_Problem and SHALL keep the loaded workbook, its Rules and its Rule_Results unchanged, as spec 1 criterion 3.8 and spec 2 criterion 3.6 state.
8. WHEN the user starts opening another file or sample, THE Coldspot_App SHALL remove the File_Problem of the earlier attempt.
9. FOR ALL Import_Rejection values and Engine_Failure values, THE File_Problem SHALL show the unchanged text of spec 1 for that value and a non-empty Suggested_Fix, and SHALL hold no file name, no cell value and no file content beyond what spec 1's text itself states (property).

### Requirement 5: Run the sample and open the other samples

**User Story:** As a judge, I want one click to run a full check on a sample, so that I see a broken cell within seconds.

#### Acceptance Criteria

1. WHEN the user presses the Run_Sample_Button, THE Coldspot_App SHALL load the Hero_Sample by the path of spec 1 Requirement 2 and, WHEN it has loaded, SHALL start one Check of its Bundled_Rules with no further action by the user.
2. THE Coldspot_App SHALL treat the press of the Run_Sample_Button as the user starting the Check for spec 2 Requirement 6, criterion 8, and SHALL start no Check for any other reason on a load, an add or a change of a Rule. Spec 2 criterion 6.8 carries a sentence that points to this criterion.
3. WHILE a Guided_Run is in progress, THE Coldspot_App SHALL show the Loading state and then the Checking_Screen, and SHALL disable the Run_Sample_Button.
4. WHEN the Check of a Guided_Run ends, THE Coldspot_App SHALL show the Overview.
5. IF the fetch of the Hero_Sample fails or times out, or the load fails, or an Engine_Failure occurs, THEN THE Coldspot_App SHALL show the matching File_Problem and SHALL start no Check.
6. WHEN the user selects another Sample_Workbook from the disclosure, THE Coldspot_App SHALL load it as spec 1 Requirement 2 states, SHALL add its Bundled_Rules as spec 2 Requirement 5 states, and SHALL show the Say_Screen with those Rules listed and no Check started.
7. WHEN a user-supplied file loads with at least one Formula_Cell, THE Coldspot_App SHALL show the Say_Screen with no Rule, as spec 2 criterion 3.5 states.
8. WHEN any Check ends, whether started by the Run_Sample_Button or by the "Check rules" button, THE Coldspot_App SHALL show the Overview first.
9. WHEN a Guided_Run sends requests, THE Coldspot_App SHALL send only the request for the sample file that spec 1 criterion 16.3 allows.
10. FOR ALL runs of the Hero_Sample, THE Rule_Results of a Guided_Run SHALL equal the Rule_Results of a Check that the user starts by hand on the same loaded sample with the same Rules (property, extends spec 2 criterion 19.1).

### Requirement 6: Step 2, say what should hold

**User Story:** As a finance user, I want to build a rule by filling in a sentence, so that I do not need to know how rules work.

#### Acceptance Criteria

1. WHILE a workbook with at least one Formula_Cell is loaded and the Say_Screen is shown, THE Say_Screen SHALL show the heading "Say what should hold", the list of Rules of the loaded workbook, three Rule_Templates, a button "More kinds of rule", and, WHEN at least one Rule exists and no Check is running, the Heat_Button "Check rules" (spec 2 criteria 6.1 and 6.2).
2. THE Say_Screen SHALL show these three Rule_Templates first, in this order: the Unchanged_Rule with the Offsetting_Pair_Pattern, the Direction_Rule and the Bounds_Rule (Open Question 2).
3. WHEN the user presses "More kinds of rule", THE Say_Screen SHALL show the other two Rule_Templates, the Totals_Rule and the Unchanged_Rule with the Resort_Pattern, and SHALL expose the state of the button with `aria-expanded`.
4. THE Rule_Template of each kind SHALL show the template sentence of spec 2 Requirement 2 (criteria 2 to 6) with one Cell_Slot in the place of each name in braces, and the words around the Cell_Slots SHALL equal the words of the template.
5. THE Cell_Slot for a cell SHALL have an accessible name that states its role (for example "Watched cell", "Refund cell", "Total cell"), SHALL show an example address as its placeholder, and WHERE the loaded workbook has more than one sheet, SHALL come with a choice of the sheets of the workbook. THE Cell_Slot for a list of cells or a Sort_Block SHALL accept a range as spec 2 criterion 4.3 states.
6. THE Say_Screen SHALL show, for each Probe_Range that the Rule_Binding needs, the line "Try values for {cell} from [min] to [max] in steps of [step]." and, for the refund amount of the Offsetting_Pair_Pattern, the line "Try refund amounts from [min] to [max] in steps of [step].", with three required numeric fields each and no default value, as spec 2 criterion 1.8 requires.
7. WHEN every Cell_Slot and number field of a Rule_Template holds text, THE Say_Screen SHALL show below the template the Rule_Sentence that spec 2 builds from that text, in the Cell_Label form.
8. FOR ALL Rule_Templates whose slots hold a binding that passes spec 2 Requirement 4, THE sentence shown under criterion 7 SHALL equal the Rule_Sentence of spec 2 for that binding (property).
9. WHEN the user presses "Add rule" and the binding passes the validation of spec 2 Requirement 4, THE Say_Screen SHALL add the Rule to the Rules of the loaded workbook, SHALL clear the template, and SHALL show the Toast "Rule added".
10. IF the user presses "Add rule" and the binding fails spec 2 Requirement 4, THEN THE Coldspot_App SHALL add no Rule, SHALL keep what the user typed, and SHALL show the Fix_Screen of Requirement 7.
11. THE Say_Screen SHALL list each Rule with its Rule_Sentence, the Verdict_Chip "Not checked yet" (or its Rule_Status after a Check), and the actions "Change" and "Remove", for Bundled_Rules and for added Rules alike (spec 2 criterion 3.2).
12. THE Say_Screen SHALL keep Rules in memory for the visit only and SHALL write no Rule to browser storage, to a cookie, to the address of the page or to any other place outside the page (spec 2 criterion 3.3).
13. WHEN the user presses "Check rules", THE Coldspot_App SHALL start a Check as spec 2 Requirement 6 states and SHALL show the Checking_Screen.
14. THE order in which the keyboard focus moves through a Rule_Template SHALL follow the order of the Cell_Slots in its sentence.

### Requirement 7: Step 2, a rule needs a fix

**User Story:** As a finance user, I want to be told in plain words what is wrong with my rule and what to change, so that I can fix it without help.

#### Acceptance Criteria

1. WHEN a binding fails spec 2 Requirement 4, THE Fix_Screen SHALL show the heading "This rule needs a fix" and, for each rejected item in the order of spec 2 criterion 4.16, one Fix_Hint with its Suggested_Fix, and SHALL keep the form as the user filled it.
2. THE Fix_Hint SHALL name the sheet, cell or text at fault as the user typed it, and SHALL state the problem in plain words with no reason code and none of the words "binding", "Probe_Range" or "Scenario_Rejection".
3. THE Coldspot_App SHALL have, for each of the reasons of spec 2 criteria 4.1 to 4.15 (unknown sheet, invalid address, too many cells, formula cell, empty cell, not a number, not a usable constant, too few rows, duplicate cell, cell used twice, lower above upper, min above max, resolution not positive, negative refund amount, non-finite number, and probe range missing), one fixed Fix_Hint sentence and one fixed Suggested_Fix sentence.
4. THE Fix_Hint for a formula cell SHALL read "{cell} holds a formula, so Coldspot cannot change it." and its Suggested_Fix SHALL read "Pick a cell that holds a typed number, such as an amount or a rate."
5. THE Fix_Hint for an empty cell SHALL read "{cell} is empty." and its Suggested_Fix SHALL read "Pick a cell that holds a number."
6. THE Fix_Hint for a missing Probe_Range SHALL read "Say which values to try for {cell}." and its Suggested_Fix SHALL read "Fill in from, to and step."
7. THE Fix_Hint for an unknown sheet SHALL read "This workbook has no sheet named {sheet}." and its Suggested_Fix SHALL read "Choose a sheet from the list next to the cell."
8. THE Suggested_Fix SHALL name no cell that the Coldspot_App picked for the user.
9. WHEN the Fix_Screen is shown, THE Coldspot_App SHALL move the keyboard focus to the first Cell_Slot or field at fault, SHALL set `aria-invalid="true"` on each slot or field at fault, and SHALL link each Fix_Hint to its slot or field with `aria-describedby`.
10. WHEN the user changes a slot or field after a failed attempt, THE Fix_Screen SHALL check the binding again with spec 2 Requirement 4 and SHALL remove each Fix_Hint whose problem is gone.
11. WHEN a Rule has the status Not_Run after a Check (spec 2 criteria 4.16 and 4.18), THE Results_View SHALL show it in the Result_Group "Needs a fix" with its Fix_Hints, or with the reasons of the Scenario_Rejection in plain words as spec 2 criterion 12.10 states, and with the button "Fix this rule" that opens the Say_Screen with that Rule's parameters in the form.
12. THE Fix_Screen SHALL use the validation of spec 2 and SHALL add no rule of its own about which cells are valid.
13. FOR ALL reasons of criterion 3, THE Fix_Hint and THE Suggested_Fix SHALL be non-empty, and no two reasons SHALL share the same Fix_Hint template (property, the mapping is total and distinct).

### Requirement 8: Step 3, checking

**User Story:** As a user, I want to see that the check is running and how far it is, so that I do not think the page froze.

#### Acceptance Criteria

1. WHILE a Check runs, THE Checking_Screen SHALL show the heading "Checking your rules", the progress text "{finished} of {total} rules" (spec 2 criterion 6.5), the line "Checking: {Rule_Sentence of the running Rule}", and a progress bar made with the HTML `progress` element with a `value` and a `max`.
2. THE Checking_Screen SHALL show the line "Coldspot tries up to {Probe_Budget} scenarios for each rule." with the Probe_Budget written with thousands separators.
3. THE Checking_Screen SHALL show no Heat_Button and no way to stop the Check, as spec 2 criterion 6.10 states.
4. THE Checking_Screen SHALL announce its progress text to assistive technology through a polite live region that changes at most once for each Rule finished.
5. WHILE a Check runs, THE Coldspot_App SHALL show no Rule_Result of an earlier Check (spec 2 criterion 6.4).
6. WHEN a Check ends, THE Coldspot_App SHALL show the Overview.
7. WHILE a Check runs, THE Step_Track SHALL keep Steps 1 and 2 available, and choosing either SHALL NOT stop the Check, and the rules of spec 2 Requirement 15 apply to a Rule changed or a workbook replaced during the Check.
8. WHILE Reduced_Motion is set, THE Checking_Screen SHALL show still frames: the progress text and the `progress` element change with no animation, and no spinner or other moving element is shown.

### Requirement 9: Testable formula cells out of all formula cells

**User Story:** As a finance user, I want to know how many of the sheet's formulas Coldspot can test, so that I know how much of the sheet a rule can reach.

#### Acceptance Criteria

1. THE Coldspot_App SHALL count, for each sheet of the loaded workbook, hidden sheets included, the Formula_Cells of the sheet, as spec 1 criterion 1.4 counts them, where an array formula counts once however many cells its range covers.
2. THE Coldspot_App SHALL count a Formula_Cell as a Testable_Formula_Cell WHEN no Cannot_Test_Mark of spec 1 Requirement 9 is attached to the cell of that formula, whatever the reason of the mark, including a dependency on a marked cell (spec 1 criterion 9.3) and a volatile function (criterion 9.9).
3. THE Coldspot_App SHALL count a Formula_Cell that carries at least one Cannot_Test_Mark as not testable.
4. THE Coldspot_App SHALL count an array formula as one Formula_Cell, its anchor cell, and SHALL count it as not testable, because spec 1 criterion 9.8 marks it.
5. THE Coldspot_App SHALL count a Formula_Cell that carries an error-value Finding, a circular-reference Finding, a Lookup_Warning or a Name_Conflict_Finding and no Cannot_Test_Mark as a Testable_Formula_Cell, because spec 2 criterion 12.4 gives the status Can't test only for a cannot-test result.
6. THE Coldspot_App SHALL count no cell that holds a constant, no Empty_Cell and no cell inside an array range other than its anchor.
7. THE Coldspot_App SHALL form the Testable_Count of the workbook as the sum of the two numbers over all sheets.
8. THE Coldspot_App SHALL derive the Testable_Count from the Workbook_Model and the Findings that the page already holds, SHALL add no message to the Engine_Worker protocol, and SHALL change nothing in spec 1.
9. THE Overview SHALL show the line "{t} of {n} formula cells can be tested" for the workbook and the same line for each sheet with its name, with "formula cell" in place of "formula cells" WHEN n is 1, and the numbers written with thousands separators.
10. WHEN t is below n, THE Overview SHALL show the line "The other {n - t} formula cells carry a Cannot test mark, so no rule can check them." with "formula cell carries" for one cell.
11. THE Overview SHALL show the line "A rule checks the cells it depends on, not every cell that can be tested." beside the Testable_Count.
12. FOR ALL loaded workbooks and Findings, for each sheet the number of Testable_Formula_Cells SHALL be at least 0 and at most the number of Formula_Cells, the number of Testable_Formula_Cells plus the number of Formula_Cells that carry a Cannot_Test_Mark SHALL equal the number of Formula_Cells, and the figures of the workbook SHALL equal the sums over its sheets (property).
13. FOR ALL loaded workbooks and Findings, THE Testable_Count SHALL equal a count made separately over the cells of the Workbook_Model that have a `formula` field and the Findings of the kind cannot test, by sheet and address (property, model-based).
14. A test SHALL load the Hero_Sample and assert the exact number of Formula_Cells of its sheet "Tracker" under criterion 1 (the n of that sheet), with the number written as a literal in the test. `docs/ghost-check-run.md` records 189 from the page's summary heading of a browser run. The task SHALL compare the count that the test finds with 189. IF the two differ, THEN the task SHALL stop, report both numbers, and write neither as a requirement until the owner chooses. This spec states no figure for the Testable_Count t of the Hero_Sample.

### Requirement 10: Step 3, the Overview

**User Story:** As a judge, I want to land on one screen that shows the whole workbook, which rules hold and which cell is broken, so that I understand the result at once.

#### Acceptance Criteria

1. WHEN a Check ends, THE Overview SHALL show these parts in this order: the Top_Band, the Macros_Warning WHEN the workbook has one, the summary line, the View_Switch, the Testable_Count lines of Requirement 9, the Workbook_Map with the Map_Key, the list of Rules, the honesty line, and the Footer_Credit.
2. THE summary line SHALL read "Broken: {b}. Holds: {h}. Can't test: {c}. Needs a fix: {x}." with the counts of the Rule_Statuses Broken, Holds, Can't_Test and Not_Run.
3. THE View_Switch SHALL offer two buttons, "Overview" and "Findings", SHALL mark the current one with `aria-current="true"` and with text, SHALL work by keyboard, and WHEN the user chooses the other one, SHALL show that Screen and change nothing else.
4. THE list of Rules SHALL show for each Rule its Rule_Sentence and its Verdict_Chip, and for a Rule with the status Holds the Verdict_Chip SHALL read "Holds, {N} scenarios tried" with N as the Scenarios_Tried written as spec 2 criterion 14.2 states, so that no Rule is shown as holding without its tried count.
5. THE list of Rules SHALL show for a Broken Rule its Why_Line, its cell as a Cell_Label with the Ghost_Marker, and a link "See the details" to the Finding_Detail. It SHALL show for a Rule with the status Can't test the line "Not checked: {Cell_Label} cannot be tested." and for a Rule with the status Not_Run the link "Fix this rule".
6. THE Workbook_Map SHALL show every sheet of the Workbook_Model in the order of the sheet tabs, hidden sheets included and marked "(hidden)", each with its name and its Testable_Count line.
7. THE Workbook_Map SHALL show one Map_Tile for each non-empty cell of a sheet, placed by the row and column of the cell within the used range of the sheet, and SHALL leave the place of an Empty_Cell blank.
8. THE Map_Key SHALL name these five classes of Map_Tile, in this order, and each class SHALL differ from the others by shape or pattern as well as by colour: "Broken cell", "Rule input", "Can't test formula", "Testable formula", "Typed-in value".
9. THE Coldspot_App SHALL give a cell the first class that applies in the order of criterion 8, where "Broken cell" means the Watched_Cell (the Total_Cell for a Totals_Rule) of a Rule with the status Broken, "Rule input" means a cell named as an Input_Cell, Base_Cell, Refund_Cell, Rebooking_Cell or Sort_Block cell by any Rule, "Can't test formula" means a Formula_Cell that is not testable under Requirement 9, "Testable formula" means a Testable_Formula_Cell, and "Typed-in value" means a cell that holds a constant.
10. THE Coldspot_App SHALL draw the Ghost_Marker on the Map_Tile of each cell of the class "Broken cell", and SHALL list those cells as text under the map as "Broken: {Cell_Label}" so that the break does not depend on the picture.
11. THE Map_Tile of a Broken cell SHALL be a button, operable by keyboard, with the accessible name "Open details for {Cell_Label}", and WHEN pressed SHALL show the Finding_Detail of that Rule.
12. THE Workbook_Map SHALL give each sheet's map one text summary for assistive technology, "{sheet}: {n} formula cells, {t} can be tested, {r} cells used by rules", and SHALL hide the other tiles from assistive technology.
13. IF the used range of a sheet has more than 2,500 cells, THEN THE Workbook_Map SHALL draw that sheet as blocks of cells instead of single cells, SHALL give each block the first class that applies to any cell in it, SHALL draw the Ghost_Marker on the block that holds a Broken cell, and SHALL name that block's range as text.
14. THE Workbook_Map SHALL be built from the Workbook_Model, the Findings and the Rules that the page holds, and SHALL add no message to the Engine_Worker protocol.
15. THE honesty line SHALL read "Holds means Coldspot found no break in the scenarios it tried. It is not a proof."
16. WHEN at least one Rule is Broken, THE Overview SHALL offer the Heat_Button "See why it breaks", which opens the Finding_Detail of the first Broken Rule in the order of the Rules, and WHEN no Rule is Broken and the Overview is not the All_Clear_State, THE Overview SHALL offer the Heat_Button "Open the findings".
17. THE Overview SHALL be the first Screen after every Check (Requirement 5, criterion 8), and WHEN every Rule has the status Holds, the Overview SHALL show the All_Clear_State of Requirement 14.
18. FOR ALL loaded workbooks, Rules and Rule_Results whose sheets are at most 2,500 cells, the cells that carry a Ghost_Marker SHALL be exactly the Watched_Cells or Total_Cells of the Rules with the status Broken, and each non-empty cell SHALL have exactly one Map_Tile with exactly one class (property).
19. FOR ALL loaded workbooks, Rules and Rule_Results, THE count of Map_Tiles of each class on a sheet SHALL equal a count made separately from the Workbook_Model, the Findings and the Rules, for sheets of at most 2,500 cells (property, model-based).

### Requirement 11: Money flag, money display and refund labels

**User Story:** As a finance user, I want the pay figures of a rule to read as dollars and cents and the refund figures to be named for what they are, so that I read the break at once, never see a small rate rounded to nothing, and am never told what a sheet should pay.

#### Acceptance Criteria

1. THE data of each Rule_Template SHALL carry a Money_Flag, and the Rule that the user adds from the template SHALL carry the same value. The Money_Flag SHALL be true for the Rule_Template of the Unchanged_Rule with the Offsetting_Pair_Pattern, and for the Bundled_Rule of that pattern on the AI-built commission sheet. It SHALL be false or absent for the Direction_Rule, the Bounds_Rule and the Resort_Pattern. For the generic Totals_Rule template it SHALL be absent, and a Bundled_Rule SHALL set it true where its cells are money (closed Question 16). This field is one of the data fields that this spec adds, and it is the optional field `money` of spec 2's `RuleSpec` (Linear IAC-627). Spec 2 tasks 1.2, 19.1 and 20.4 in `.kiro/specs/rules-check/tasks.md` are open again for it and no other spec 2 task is.
2. WHERE the Money_Flag of a Rule is true, THE Coldspot_App SHALL write every figure of that Rule as a Money_Number: the expected value, the actual value and the Off_By of its Rule_Result, the values of its Input_Cells in the Breaking_Input and the Compare_Row, and for a Totals_Rule also the sum of its Row_Cells. For the Offsetting_Pair_Pattern these are the figures "pay before the refund", "pay after the refund and rebooking" and "Off by", and the input amounts of the Base_Cell and the refund amount, so that 10,000,000 reads $10,000,000.00.
3. WHERE the Money_Flag of a Rule is false or absent, THE Coldspot_App SHALL write every number of that Rule as spec 2 Requirement 2 states (the Plain_Number, with two to six decimals and trailing zeros beyond the second removed), so that a rate such as 0.00067019 reads 0.00067. Spec 2 Requirement 2, criteria 9 to 11 and the Plain_Number glossary entry stay as they are.
4. THE Coldspot_App SHALL use the Money_Flag for display only: every comparison, every Breaking_Input, every Scenario_Run and every check SHALL use the full-precision number, as spec 2 criterion 2.13 states.
5. THE Coldspot_App SHALL write these figures as follows. With the Money_Flag true: 6701.925706 as $6,701.93, 10052.888559 as $10,052.89, 3350.962853 as $3,350.96, 10000000 as $10,000,000.00, 5000000 as $5,000,000.00, and -5000000 as -$5,000,000.00. With the Money_Flag false: 9000 as 9,000.00, 0.12 as 0.12, 9000.12 as 9,000.12, 8750 as 8,750.00, 300 as 300.00, 9300 as 9,300.00, 8999.88 as 8,999.88, 10000000 as 10,000,000.00, -5000000 as -5,000,000.00, and 0.00067019 as 0.00067. The planted pair therefore still reads 9,000.00 and 0.12.
6. THE Coldspot_App SHALL leave these as they are, whatever the Money_Flag: a number written under a supported Cell_Number_Format (spec 2 criteria 2.15 to 2.17), a text value, a boolean, the word "empty", an error code, and a count such as the Scenarios_Tried (thousands separators, no decimals, spec 2 criterion 14.2). The values of Input_Cells in the Breaking_Input and the Compare_Row are written as Plain_Numbers where the Money_Flag is false or absent, and as Money_Numbers where it is true (criterion 2).
7. WHERE the cell of a figure has a supported Cell_Number_Format, THE Coldspot_App SHALL write the figure in that format and not as a Money_Number, as spec 2 criteria 2.15 to 2.17 state. A Money_Flag therefore changes only the figures that spec 2 would write as a Plain_Number.
8. IF the expected value and the actual value of a Rule_Result are both numbers and are written as the same text under criteria 1 to 7 while they differ in full precision, THEN THE Coldspot_App SHALL write both, and the Off_By, as Precise_Text, with a "$" written after the sign where the Money_Flag of the Rule is true.
9. THE Coldspot_App SHALL write the numbers of the Probe_Range of a Rule, which are parameters and not money, whatever the Money_Flag, as Precise_Text, so that a step of 0.001 is never shown as 0.00.
10. WHERE a Rule_Result belongs to an Unchanged_Rule with the Offsetting_Pair_Pattern, THE Coldspot_App SHALL name the Reference "pay before the refund" and the actual value "pay after the refund and rebooking" wherever the two figures are shown with a name: in the Finding_Detail, the Why_Line and the Results_View.
11. THE Coldspot_App SHALL NOT call either figure of the refund Rule "should pay", "expected pay" or any wording that says what the sheet ought to pay, and no Screen SHALL hold the phrase "should pay" (Open Question 10).
12. WHEN a Check on the Hero_Sample gives the Rule_Result that spec 2 Requirement 18, criterion 7 describes, THE Finding_Detail SHALL show "pay before the refund" as $6,701.93 and "pay after the refund and rebooking" as $10,052.89 (these figures come from the owner and have not been reproduced by the Coldspot_App). The Breaking_Input of that Rule_Result lists the Base_Cell `Tracker!B19` at 10,000,000, the Refund_Cell `Tracker!B20` at -5,000,000 and the Rebooking_Cell `Tracker!B21` at 5,000,000 (spec 2 criterion 18.7 and `src/rules/bundled/sampleFacts.test.ts`, which asserts them), so the Finding_Detail and its Compare_Row SHALL write them as $10,000,000.00, -$5,000,000.00 and $5,000,000.00.
13. FOR ALL finite numbers n, THE Money_Number of n SHALL have exactly two decimals and the "$" prefix, SHALL equal the result of an independent reference that scales the shortest decimal text of n by 100 in `bigint` and divides with half up on the magnitude, and SHALL write the Money_Number of the Money_Number's own value as the same text (property, reference oracle and idempotence).
14. FOR ALL finite numbers n whose magnitude is below 2^40, THE absolute difference between n and the number that the Money_Number text of n reads as SHALL be at most 0.005 plus the spacing of doubles at n (property, bound). The Plain_Number properties of spec 2 (Properties 3 and 4) stay as they are.
15. FOR ALL workbooks, Rules and Probe_Budgets, a Check SHALL give the same statuses, Scenarios_Tried, Breaking_Inputs and Observed values whichever way numbers are written (property, extends spec 2 Property 5).

### Requirement 12: Step 3, the Results_View and the recheck row

**User Story:** As a user, I want one list that groups my rules by outcome, so that I can go straight to what broke, and a way to check again after I fix my sheet.

#### Acceptance Criteria

1. WHEN the user chooses "Findings" in the View_Switch, THE Coldspot_App SHALL show the Results_View with the heading "Findings".
2. THE Results_View SHALL show the Rules in these Result_Groups, in this order, each with its name and its count, and SHALL leave out a Result_Group that holds no Rule: "Broken" (Rule_Status Broken), "Holds" (Holds), "Can't test" (Can't_Test), and "Needs a fix" (Not_Run).
3. FOR EACH Rule in the Result_Group "Broken", THE Results_View SHALL show the Rule_Sentence, the Why_Line, the cell as a Cell_Label with the Ghost_Marker, and a link "See the details" to the Finding_Detail.
4. FOR EACH Rule in the Result_Group "Holds", THE Results_View SHALL show the Rule_Sentence and the sentence of spec 2 criterion 14.1 unchanged: "Holds. Coldspot tried {N} scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried.", with the note for a Lookup_Warning of spec 2 criterion 16.3 beside it WHERE one applies.
5. FOR EACH Rule in the Result_Group "Can't test", THE Results_View SHALL show the Rule_Sentence, the label "Can't test", the statement that the Rule was not checked, and each cell that cannot be tested with the reason of every Cannot_Test_Mark in the order of spec 1 criterion 9.2, as spec 2 criteria 12.7 to 12.9 state.
6. FOR EACH Rule in the Result_Group "Needs a fix", THE Results_View SHALL show what Requirement 7, criterion 11 states.
7. THE Results_View SHALL show the Recheck_Row below the Result_Groups with the text "Fixed the sheet? Drop the new file here to check again with the same rules." and a button "Choose a file", with the same drag-over, loading and keyboard behaviour as the Drop_Zone of Requirement 3.
8. WHEN the user drops or chooses a file on the Recheck_Row and the workbook loads with at least one Formula_Cell, THE Coldspot_App SHALL carry the Rules of this visit, the Bundled_Rules and the Rules the user added, over to the new workbook, SHALL start one Check of them, and SHALL show the Overview. This is an exception that this spec makes to spec 2 criterion 3.4, which discards the Rules of a replaced workbook. Spec 2 criterion 3.4 carries a sentence that points to this criterion.
9. THE Results_View SHALL hold below the Result_Groups a disclosure "Sheet notes", collapsed at the start, that contains the Findings_Panel of spec 1 unchanged and lists every Finding of the loaded workbook, and the Findings_Panel SHALL hold no Rule_Result (spec 2 criterion 16.1). The disclosure stays collapsed on the Results_View.
10. IF a carried Rule no longer passes the validation of spec 2 Requirement 4 against the new workbook, THEN THE Coldspot_App SHALL give it the status Not_Run as spec 2 criteria 4.16 and 4.19 state, and the Rule SHALL appear in the Result_Group "Needs a fix".
11. IF the file dropped on the Recheck_Row is rejected, THEN THE Coldspot_App SHALL keep the loaded workbook, its Rules and its Rule_Results, and SHALL show the File_Problem of Requirement 4 beside the Recheck_Row.
12. IF the file dropped on the Recheck_Row loads with no Formula_Cell, THEN THE Coldspot_App SHALL show the No_Formulas File_Problem of Requirement 4, criterion 4, and SHALL discard the carried Rules with the workbook that they belonged to.
13. WHILE a Recheck loads, THE Recheck_Row SHALL be disabled and SHALL show the status text "Reading your sheet".
14. WHEN at least one Rule is Broken, THE Results_View SHALL offer the Heat_Button "See why it breaks", which opens the Finding_Detail of the first Broken Rule.
15. FOR ALL Rule_Results, EACH Rule SHALL appear in exactly one Result_Group, the group SHALL follow from its Rule_Status as criterion 2 states, and the group counts SHALL sum to the number of Rules (property).
16. FOR ALL Checks, THE list of Findings of the loaded workbook SHALL be equal before and after the Results_View and the Finding_Detail are shown, and no Rule_Result SHALL appear in the Findings_Panel (property, extends spec 2 criterion 16.2).

### Requirement 13: Step 3, the Finding_Detail

**User Story:** As a user, I want to see for one broken rule what I expected, what I got, how far off it is, and the input that did it, so that I can fix the formula or show a colleague.

#### Acceptance Criteria

1. WHEN the user opens the Finding_Detail of a Broken Rule, THE Finding_Detail SHALL show, in this order: the Rule_Sentence as the heading, the line "Broken at {Cell_Label}" with the Ghost_Marker, the Why_Line, the expected, actual and Off_By figures, the Compare_Row, the Breaking_Input as spec 2 criterion 13.3 states, the Not_Narrowed_Note beside it WHERE spec 2 criterion 13.12 requires one, the sentence of spec 2 criterion 13.10, the Tried_Strip, the Heat_Button "Copy the breaking input", and the button "Back to findings".
2. THE Why_Line SHALL be built from one fixed template for each kind of Rule, with the values written as Display_Numbers under spec 2 Requirement 2 and Requirement 11: for the Offsetting_Pair_Pattern "{Watched_Cell} was {before} before the refund and {after} after the refund and rebooking."; for a Breaking_Pair of a Direction_Rule "{Watched_Cell} went down from {output at from} to {output at raised} when {Input_Cell} rose from {from} to {raised}."; for a Direction_Rule broken under spec 2 criterion 10.6 "{Watched_Cell} gave {actual} instead of a number."; for a Bounds_Rule "{Watched_Cell} was {actual}, outside {lower} to {upper}."; for a Totals_Rule "{Total_Cell} was {actual}, but its rows add up to {sum}."; for the Resort_Pattern "{Watched_Cell} changed from {expected} to {actual} when the rows of {Sort_Block} were re-sorted.". WHERE spec 2 criterion 13.8 shows "not calculable because {Cell_Label} gives {value}" for a Totals_Rule, THE Why_Line SHALL read "{Total_Cell} was {actual}, but its rows cannot be added: {Cell_Label} gives {value}."
3. THE Finding_Detail SHALL show the expected value and the actual value of spec 2 Requirement 13 (criteria 4 to 9) under the labels "Expected" and "Actual", except for the Offsetting_Pair_Pattern, where it SHALL use the labels "pay before the refund" and "pay after the refund and rebooking" (Requirement 11, criterion 10).
4. THE Finding_Detail SHALL show "Off by" as a number worked out from the full-precision values and then written under Requirement 11: for an Unchanged_Rule the absolute difference between the actual value and the Reference; for a Direction_Rule broken by a Breaking_Pair the output at the from value minus the actual value; for a Bounds_Rule the distance from the actual value to the nearest bound that it breaks; for a Totals_Rule the absolute difference between the Total_Cell and the sum of the Row_Cells. WHERE a value is not a number or the expected value is "a number" or "not calculable", THE Finding_Detail SHALL show no Off_By line.
5. THE Compare_Row SHALL have two sides, "before" and "after", each listing the Input_Cells with their values as Display_Numbers (Money_Numbers WHERE Requirement 11, criterion 2 applies) and the Watched_Cell's value of that side. The before side SHALL hold, for the Offsetting_Pair_Pattern, the Base_Cell at X and the Refund_Cell and Rebooking_Cell at 0; for a Breaking_Pair, the Input_Cell at the from value; and for every other case, the load value of each Input_Cell of the Breaking_Input. The after side SHALL hold the cells and values of the Breaking_Input.
6. THE Compare_Row SHALL put the two sides side by side at widths above Phone_Width and one above the other at Phone_Width (Requirement 15).
7. THE Coldspot_App SHALL build the Copy_Text as one block of lines for each scenario of the Breaking_Input, in the Rule_Cell_Order, with one line "{Cell_Label} = {value}" for each cell. A number is written as the shortest decimal text of the full-precision number with no grouping, a text value between double quotes with each double quote inside doubled, and a boolean as TRUE or FALSE. A Breaking_Pair gives two blocks, the from scenario and then the raised scenario, separated by one empty line, and every other Breaking_Input gives one block.
8. FOR ALL Breaking_Inputs, parsing the Copy_Text with a parser written for it SHALL give back the same cells and the same values in the same order, and printing the parsed result SHALL give the same text (property, round trip).
9. WHEN the user presses "Copy the breaking input", THE Coldspot_App SHALL write the Copy_Text to the clipboard through the clipboard function of the browser, SHALL do so only on that press, and SHALL show the Toast "Copied the breaking input".
10. IF the clipboard function is missing or refuses the write, THEN THE Coldspot_App SHALL show the Toast "Could not copy. Select the text below and copy it yourself." and SHALL show the Copy_Text in a read-only text field with its text selected.
11. THE Coldspot_App SHALL send the Copy_Text nowhere except the clipboard of the user's own device on that press, and SHALL write it to no other place (Open Question 11).
12. THE Toast SHALL have the ARIA role status, SHALL hold fixed text only and no Workbook_Data, SHALL stay for 6 seconds or until the user dismisses it, SHALL show one message at a time, and WHILE Reduced_Motion is set SHALL appear and disappear with no animation.
13. THE Tried_Strip SHALL start collapsed, SHALL be opened by a button "What was tried" that exposes its state with `aria-expanded`, and WHEN open SHALL show "Coldspot tried {N} scenarios." with the Scenarios_Tried (with "scenario" for 1), one line "{Cell_Label}: from {min} to {max} in steps of {step}" for each Input_Cell and one line "Refund amounts: from {min} to {max} in steps of {step}" for the Offsetting_Pair_Pattern, with every number as Precise_Text, the Not_Narrowed_Note WHERE one applies, and the sentence "Other inputs were not tried."
14. THE sentence of spec 2 criterion 13.10 ("This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks.") SHALL be visible while the Tried_Strip is collapsed.
15. WHEN the user presses "Back to findings", THE Coldspot_App SHALL show the Results_View. WHEN the Finding_Detail opens, THE Coldspot_App SHALL move the keyboard focus to its heading.
16. IF the Rule of an open Finding_Detail is changed or removed, or its workbook is replaced, THEN THE Coldspot_App SHALL show the Results_View instead, as spec 2 criteria 3.9 and 15.1 remove its Rule_Result.
17. WHEN a Check on the Hero_Sample gives the Rule_Result of spec 2 Requirement 18, criterion 7, THE Finding_Detail SHALL show "Off by" as $3,350.96. This is the difference of the owner's unrounded figures 10,052.888559 and 6,701.925706 written to the cent as a Money_Number, worked out here and not reproduced by the Coldspot_App.
18. WHEN a Check on the planted "more sales, less pay" sheet gives the Rule_Result of spec 2 Requirement 18, criterion 11, THE Finding_Detail SHALL show the expected value "not below 9,000.00", the actual value 0.12 and "Off by" as 8,999.88, and the Breaking_Input "raised to 100,001.00 (from 100,000.00)" (the owner's figures, not reproduced by the Coldspot_App).
19. FOR ALL Rule_Results with the status Broken and numeric values, THE Off_By SHALL be at least 0 and SHALL equal an independent computation from the full-precision values (property).

### Requirement 14: Step 3, All clear

**User Story:** As a user whose sheet held up, I want a clear but honest end screen, so that I do not read "no break found" as "proven right".

#### Acceptance Criteria

1. WHEN a Check ends, at least one Rule exists, and every Rule has the status Holds, THE Overview SHALL show the All_Clear_State: the heading "All clear", the sentence "No rule broke in the scenarios Coldspot tried.", and the sentence "{N} scenarios across {R} rules. This is a test of those scenarios, not a proof.", with N the sum of the Scenarios_Tried of the Rules written with thousands separators, and "scenario" and "rule" in the singular for 1.
2. WHERE the Testable_Count has t below n, THE All_Clear_State SHALL show the line "{n - t} formula cells can't be tested, so no rule can check them." with "formula cell" for one cell.
3. THE All_Clear_State SHALL keep the View_Switch, the Testable_Count, the Workbook_Map with no Ghost_Marker, the list of Rules with each Verdict_Chip "Holds, {N} scenarios tried", and the Lookup_Warning notes of spec 2 criterion 16.3.
4. THE All_Clear_State SHALL offer the Heat_Button "Add a rule", which opens the Say_Screen.
5. THE Overview SHALL NOT show the All_Clear_State WHEN a Rule is Broken, Can't test, Not_Run or not checked yet, or WHEN no Rule exists.
6. THE All_Clear_State SHALL hold none of the words "passed", "verified", "proved", "proven", "safe" and "correct".
7. FOR ALL lists of Rule_Statuses, THE Overview SHALL show the All_Clear_State if and only if the list is not empty and every status is Holds (property).
8. WHEN a Check on the correct commission sheet or on the clean copy of the planted sheet gives the statuses of spec 2 criteria 18.9 and 18.13, THE Overview SHALL show the All_Clear_State.

### Requirement 15: Phone layouts for Steps 1 to 3

**User Story:** As a visitor on a phone, I want every screen of the three steps to fit and be easy to tap, so that I can run the sample from my phone.

#### Acceptance Criteria

1. WHILE the viewport is at Phone_Width, THE Coldspot_App SHALL show every Screen of Steps 1 to 3 in one column.
2. WHILE the viewport is at Phone_Width, THE Step_Track SHALL show the three Steps as numbered buttons 1, 2 and 3 with the text "Step {n} of 3: {name}" for the current Step.
3. THE Coldspot_App SHALL fit every Screen of Steps 1 to 3 in viewports from 320 to 640 CSS pixels wide with no horizontal scrolling of the page.
4. WHILE the viewport is 360 CSS pixels wide and 640 CSS pixels high, THE Run_Sample_Button SHALL be visible on the Landing without scrolling.
5. THE Coldspot_App SHALL give each button, each link inside a list and each control of the Step_Track a tap area of at least 44 by 44 CSS pixels at Phone_Width.
6. THE Coldspot_App SHALL set the text size of every text field and select at 16 CSS pixels or more at Phone_Width.
7. WHILE the viewport is at Phone_Width, THE Drop_Zone SHALL show the button "Choose a file" first, with the text "Choose an .xlsx or .xlsm file", and THE Recheck_Row SHALL do the same.
8. WHILE a sheet of the Workbook_Map is wider than the viewport, THE Workbook_Map SHALL scroll inside its own frame, and the frame SHALL be reachable by keyboard and SHALL have an accessible name.
9. WHILE the viewport is at Phone_Width, THE Compare_Row SHALL show its two sides one above the other, THE Result_Groups SHALL show each Rule as a card of its own, and THE Say_Screen SHALL show one Rule_Template at a time with its sentence wrapping over several lines.
10. WHEN the screen is at Phone_Width, THE Coldspot_App SHALL show a picker on the Say_Screen with the three Rule_Template kinds as radio choices, and the button "More kinds of rule" SHALL add the other two Rule_Template kinds to the picker.
11. THE Coldspot_App SHALL set every layout rule for Phone_Width in a stylesheet file with a media query, and SHALL measure no width in code to set a size.

### Requirement 16: Visual system, motion and honest wording

**User Story:** As a visitor, I want a calm, readable, light design that never claims more than the check did, so that I trust what I read.

#### Acceptance Criteria

1. THE Coldspot_App SHALL define each colour, size and space it uses once as a Design_Token in a stylesheet file, and SHALL use the Tokens by name, and SHALL give every class name that a component uses a rule in the stylesheet files.
2. THE Coldspot_App SHALL set each card on a Tint from the Design_Tokens, and SHALL use one Tint for each verdict: one for Broken, one for Holds, one for Can't test, one for Needs a fix, and one neutral Tint for the other cards.
3. THE Coldspot_App SHALL show at most one Heat_Button on each Screen, and SHALL show it on the Landing (Run_Sample_Button), the File_Problem, the Say_Screen ("Check rules" or "Add rule"), the Fix_Screen ("Add rule"), the Overview, the Results_View, the Finding_Detail and the All_Clear_State as these requirements state, and SHALL show none on the Checking_Screen.
4. THE Verdict_Chip SHALL always carry its text label and a shape that is different for each verdict, so that no verdict depends on colour alone.
5. THE Coldspot_App SHALL give body text and chip text a contrast ratio of at least 4.5 to 1 against its own background, and large text and the boundary of each control at least 3 to 1.
6. THE Coldspot_App SHALL show a visible focus ring with a contrast ratio of at least 3 to 1 on every control that the keyboard can reach.
7. THE Coldspot_App SHALL self-host its fonts as `.woff2` files served from its own origin, declared with `@font-face` in a stylesheet file with `font-display: swap` and a fallback list of system fonts, and SHALL request no font from another origin.
8. THE fonts SHALL be Plus Jakarta Sans and IBM Plex Mono, as `.woff2` files that the owner copies from the google/fonts repository into `public/fonts/` before the font task, under the SIL Open Font License 1.1, and the licence text SHALL be committed in `public/fonts/`. THE font task SHALL NOT start while a font file or the licence text is missing from `public/fonts/`, SHALL NOT create a stand-in for a missing file, and SHALL add no font package.
9. WHILE Reduced_Motion is set, THE Coldspot_App SHALL run no animation and no transition, SHALL show the Checking_Screen as still frames with its text and `progress` value updating in place, and, WHEN the Check of a Guided_Run ends, SHALL replace the Checking_Screen by the Overview at once (Open Question 14).
10. WHILE Reduced_Motion is not set, THE Coldspot_App SHALL keep every transition at 200 milliseconds or less and SHALL show no element that flashes more than three times in one second.
11. THE Coldspot_App SHALL write all styles in stylesheet files, and SHALL hold no `style` attribute, no `<style>` element and no code that sets a style on an element.
12. THE mark in the Top_Band, the Ghost_Marker, the Verdict_Chip shapes and every other icon SHALL be inline SVG with no external reference and no `data:` address.
13. THE Coldspot_App SHALL set the document title on each Screen to "Coldspot: {Screen name}" with fixed text and no Workbook_Data.
14. THE Coldspot_App SHALL hold in all Screen text none of the words "proves", "proved", "proven", "verified", "passed", "guaranteed" and "safe", and SHALL use the word "proof" only in a sentence that says a result is not a proof, as the sentences of spec 2 criteria 13.10 and 14.1 and of Requirements 2, 10, 13 and 14 do.
15. FOR ALL Screens and Screen states reachable in a test, the Screen text SHALL satisfy criterion 14, and no Screen SHALL hold the phrase "should pay" (property, a scan of the rendered text).
16. FOR ALL pairs of a Design_Token text colour and its background in the stylesheets, THE contrast ratio SHALL meet criterion 5 (property, a calculation over the token values).

### Requirement 17: Production CSP and data stays in the browser

**User Story:** As a user with a sensitive sheet, I want the screens to run under the strict policy and to keep my file in the browser, so that nothing leaves my machine.

#### Acceptance Criteria

1. THE Coldspot_App SHALL keep the production Content Security Policy of spec 1 as it is in `src/security/csp.ts`, SHALL add no source and no keyword to any directive for these screens, and SHALL leave the tests of `src/security/csp.test.ts` unchanged and passing.
2. WHEN every Screen of Steps 1 to 3 is shown in the production build served by the app's own server, THE page SHALL raise no `securitypolicyviolation` event and no console message about a blocked resource (a Browser_Guided_Test).
3. THE rendered output of every Screen state, the built `index.html` and the built stylesheets SHALL hold no `style` attribute, no `<style>` element, no `data:` address, no `<img>` or font or script from another origin, no inline script and no event-handler attribute.
4. THE source of the new screens SHALL be scanned by a test that fails on a `style` prop, a `style` attribute written as text, a call that sets a style attribute or `cssText`, a `data:` address, and an address of another origin, in the way that `src/security/sourceScan.test.ts` and `src/security/rulesScan.test.ts` scan spec 1 and spec 2 code.
5. THE Coldspot_App SHALL send no request other than a request for its own files: its page, scripts, stylesheets, fonts, icons, workers, and the sample file after a user action, and the tests of spec 1 Requirement 16 (criterion 16.11) SHALL keep passing with the new files.
6. THE Coldspot_App SHALL put no Workbook_Data into any network request, address, cookie, storage, console message or log from the new screens, the Workbook_Map, the Tried_Strip, the Fix_Hints, the Toast, the Recheck_Row and the Copy_Text, and SHALL write to the console only an error category and an error code, as spec 1 criterion 16.5 states.
7. THE one place where Workbook_Data leaves the page is the clipboard of the user's own device after the user presses "Copy the breaking input" (Requirement 13, criteria 9 and 11), and the code that writes to the clipboard SHALL sit in one module that a test names.
8. THE document title and the share metadata of Requirement 18 SHALL hold no Workbook_Data.
9. FOR ALL workbooks and Rules whose file names, sheet names, cell values, Cell_Number_Formats and rule parameters contain unique marker strings, rendering every Screen, opening a Finding_Detail, pressing "Copy the breaking input" with a fake clipboard, and dropping a file on the Recheck_Row SHALL produce no network request, console write, log entry or storage write that contains a marker string, except the text that reaches the fake clipboard and the DOM of the page (property, extends spec 2 Property 31).

### Requirement 18: Page icons and share image

**User Story:** As the owner, I want proper icons and a share card, so that the site looks finished in a tab, on a phone and in a link preview.

#### Acceptance Criteria

1. THE repository SHALL hold these four files in `public/`: `favicon.ico`, `favicon.svg`, `apple-touch-icon.png` (180 by 180 pixels) and the share image `og-image.png` (1200 by 630 pixels). The owner copies the four files in before the asset task.
2. THE asset task SHALL depend on the owner's copy, SHALL NOT start while any of the four files is missing from `public/`, and SHALL NOT create a placeholder or generated stand-in for a missing file.
3. THE `index.html` SHALL carry `<link rel="icon" href="/favicon.ico" sizes="32x32">`, `<link rel="icon" href="/favicon.svg" type="image/svg+xml">` and `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`.
4. THE `index.html` SHALL carry the tags `description`, `og:title`, `og:description`, `og:type` with the value "website", `og:image` with the address `https://coldspot-app.netlify.app/og-image.png`, `og:image:width` 1200, `og:image:height` 630, `og:image:alt`, and `twitter:card` with the value "summary_large_image".
5. THE description and `og:description` SHALL read "Coldspot tests a spreadsheet's formulas against plain-English rules with generated inputs. It tests a sheet. It does not prove it.", and THE `og:title` SHALL read "Coldspot".
6. THE `og:image` address SHALL be written as a constant in one place and SHALL be the only absolute address of the site in `index.html`.
7. THE mark in the Top_Band SHALL be the same drawing as `favicon.svg`, written inline.
8. WHEN the production build runs, THE four files SHALL be copied into `dist/`, and `_headers` SHALL still hold its one rule and its one Content-Security-Policy line (spec 1 design Decision 2).
9. A test SHALL check that each of the four files exists, that the two PNG files have the stated width and height read from their header, that `favicon.ico` starts with the bytes of an icon file header, that `favicon.svg` holds no script element and no external reference, and that the built `index.html` holds the tags of criteria 3 and 4.

### Requirement 19: README wording

**User Story:** As a reader of the repository, I want the README to say that Coldspot tests a sheet and does not prove it, so that the project never claims more than it does.

#### Acceptance Criteria

1. THE README SHALL say in its first paragraph that Coldspot tests a spreadsheet's formulas with generated inputs, shows the smallest breaking input it found, tests a sheet, and does not prove a sheet correct.
2. THE README SHALL NOT hold the sentence "AI writes the sheet, Coldspot proves it." or any other sentence that says Coldspot proves, verifies or guarantees a sheet. The line that holds that sentence today is `README.md` line 3. A search of `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/` and `.kiro/steering/` found no other line that says Coldspot proves a sheet. `AGENTS.md` and the other docs need no change for this. The README task SHALL search again before it ends.
3. THE README SHALL say that a rule that holds means that no break was found in the scenarios tried, and that other inputs were not tried.
4. THE README SHALL say that the ghost is a marker on a map of the workbook and on the name of the broken cell, and is not drawn over the original spreadsheet grid.
5. THE README status row SHALL name the guided screens only after the tasks that build them are done, and SHALL NOT claim a test result that has not run.
6. THE README SHALL hold no em dash and no en dash, as the Gate checks.
7. A test SHALL scan the README for the sentences of criterion 2 and for the dashes.
8. THE steering file `.kiro/steering/product.md` SHALL read the tagline as "AI writes the sheet, Coldspot tests it." and SHALL hold no line that says Coldspot proves, verifies or guarantees a sheet. This edit was made in the same change as this document (Linear IAC-627 follow-up), so that no steering file in the repository carries the old tagline.
9. A test SHALL scan `.kiro/steering/product.md` and the README for the words "proves", "proved" and "proven" used of Coldspot, and the README task SHALL make the README match criterion 8's tagline.

### Requirement 20: Tests and the Gate

**User Story:** As the project owner, I want the new tests wired into the gate and the browser tests kept apart, so that nothing lands untested and no result is claimed that did not run.

#### Acceptance Criteria

1. THE unit, component and property tests of this feature SHALL run as part of the test command that `check_app` runs, and this spec SHALL change nothing in `local-ci/gate.sh`.
2. IF any of these tests fails, THEN THE Gate SHALL exit with code 1, as spec 1 criterion 15.5 states.
3. THE Browser_Guided_Tests SHALL NOT be part of the Gate run, SHALL sit in a folder of their own outside `e2e/` as spec 2's `e2e-rules/` does, and no result of them SHALL be reported until they have run. THE Gate SHALL NOT read or report any result of them.
4. THE Browser_Guided_Tests SHALL cover, in the production build served by the app's own server: the Guided_Run to the Overview, each Screen at 1280 by 800 and at 360 by 640 CSS pixels, no horizontal overflow of the page, zero CSP violations, the drag-over state, each of the four File_Problems with a file made by the test, Reduced_Motion with the media setting emulated, and a path by keyboard alone from the Landing to the Finding_Detail and the copy button.
5. WHEN a test of spec 1 or spec 2 asserts a behaviour that this spec keeps, THE test SHALL stay and pass unchanged. WHEN a test asserts only the old arrangement of the page (for example that `App` renders one `h1` and the `RulesPanel` in one column), THE task that changes it SHALL name that test, SHALL state why it is replaced, and SHALL replace it with a test of the same behaviour on the new Screens, and no test SHALL be deleted or loosened to make it pass.
6. THE properties of this spec (criteria marked "property") SHALL be written as property-based tests with fast-check under Vitest, and each SHALL name the criteria it validates.
7. THE accessibility checks of this spec (names, roles, `aria-*` attributes, focus order, contrast calculation, live regions) SHALL be written with the test tools already in the repository (Vitest, Testing Library as the repository uses it, and Playwright for the Browser_Guided_Tests), and this spec SHALL add no accessibility checker package.

## Open Questions

Each open question gives the default that the criteria above assume. The question numbers keep their earlier values, so the numbers of the open ones are not consecutive.

Open:

None. Every earlier question is closed or accepted below.

Accepted defaults (the owner accepted the default of each):

2. **Which three rule kinds come first on the Say_Screen?** Default: the refund and rebooking rule (Unchanged_Rule, Offsetting_Pair_Pattern), the Direction_Rule and the Bounds_Rule, with the Totals_Rule and the Resort_Pattern behind "More kinds of rule". These match the two demo sheets (Requirement 6, criterion 2).
5. **Is "All clear" its own screen or a state of the Overview?** Default: All clear is the Overview with a different top (Requirement 14).
10. **Do the refund labels apply to every refund rule?** Default: yes, for every Unchanged_Rule with the Offsetting_Pair_Pattern, whatever the watched cell is (Requirement 11, criterion 10), not only on the commission sheets.
11. **Is the clipboard copy a data leak?** Default: no, because it happens only when the user presses the button and writes only to the user's own clipboard (Requirement 17, criterion 7). It is the one named exception to "no cell data leaves the page".
14. **Reduced motion and the sample run.** Default: the Checking_Screen is shown as a still frame and the Overview replaces it at once when the Check ends (Requirement 16, criterion 9). If you meant that the Checking_Screen is skipped entirely, a run that takes several seconds would show no sign of work, so I did not choose that.
Closed by the owner (the answers are in the requirements named):

1. **Money.** Plain_Number keeps two to six decimals (spec 2 unchanged). The refund rule's two pay figures and its Off by, and Totals_Rule figures where the template says so, read as "$" with dollars and cents (Requirement 11).
3. **Heat_Button and View_Switch.** The Heat_Button is the one strongest-coloured button of a Screen. The View_Switch toggles the Overview and the Results_View (Requirement 16, criterion 3, and Requirement 10, criterion 3).
4. **Exceptions to spec 2.** One sentence each is added to spec 2 criteria 6.8 and 3.4 with a pointer to Requirement 5, criterion 2 and Requirement 12, criterion 8.
6. **A file with cells but no formulas.** It loads, the No_Formulas message shows and Step 2 is locked. Spec 1 does not change (Requirement 4, criterion 4).
7. **Assets, site address and fonts.** The file names stand, `og:image` is `https://coldspot-app.netlify.app/og-image.png`, and the owner supplies Plus Jakarta Sans and IBM Plex Mono as `.woff2` files with the SIL Open Font License 1.1 text in `public/fonts/` (Requirements 16 and 18).
8. **Findings_Panel.** It stays in a "Sheet notes" disclosure, collapsed on the Results_View (Requirement 12, criterion 9).
9. **Map size.** The limit of 2,500 cells stands (Requirement 10, criterion 13).
12. **New dependencies.** None. Fonts are files, and no accessibility checker package is added (Requirement 20, criterion 7).
13. **The 189 formula cells.** A test asserts the exact count (Requirement 9, criterion 14).
15. **The tagline.** `.kiro/steering/product.md` now reads "tests it", and the README follows (Requirement 19, criteria 2, 8 and 9).
16. **Which Totals_Rule templates carry the Money_Flag?** The generic Totals_Rule template stays unflagged (Money_Flag absent). Bundled_Rules set the Money_Flag where their cells are money (Requirement 11, criterion 1).
17. **Input amounts next to money figures.** Every figure of a money-flagged Rule shows as money, so the refund rule's input amounts also read with "$" and two decimals, for example $10,000,000.00 and -$5,000,000.00 (Requirement 11, criteria 2, 5 and 6).


## Notes for planning

These notes are for the design and task phases. They are not requirements.

- Ordering: the reopened spec 2 tasks 1.2, 19.1 and 20.4 (`.kiro/specs/rules-check/tasks.md`, the money flag) come first in the plan, before any guided-check-ui screen task. Their groups 1, 19 and 20 are open again until those tasks are done.

- Each requirement group below is meant to be one task of a size that one review can hold. The pure modules (the number display, the Testable_Count, the Copy_Text format and parser, the Why_Line and Off_By builders, the Fix_Hint table, the map classification) have no DOM and can be reviewed alone. The screens come after them.

| Group | Requirements | Kind |
| --- | --- | --- |
| Money_Flag, Money_Number and spec 2 tasks 1.2, 19.1, 20.4 | 11 (criteria 1 to 9, 13 to 15) | Pure code and tests |
| Testable_Count | 9 | Pure code and tests |
| Copy_Text format and parser | 13 (criteria 7 and 8) | Pure code and tests |
| Why_Line, Off_By, refund labels | 11 (10 and 11), 13 (2 to 5, 17 to 19) | Pure view builders |
| Fix_Hint table | 7 (2 to 8, 13) | Pure code and tests |
| Map classification and tiles | 10 (6 to 14, 18, 19) | Pure code and tests |
| Design tokens, stylesheets, fonts | 16, 17 (3 to 6) | Styles and scans; fonts need the owner's files first |
| Top_Band, Step_Track, Screen state, Footer_Credit | 1 | Component |
| Landing, Drop_Zone, Site_Config, Judge_Link | 2, 3 | Component |
| File problems | 4 | Component |
| Guided_Run and samples | 5 | Component and wiring |
| Say_Screen | 6 | Component |
| Fix_Screen | 7 | Component |
| Checking_Screen | 8 | Component |
| Overview and Workbook_Map render | 10 | Component |
| Results_View and Recheck_Row | 12 | Component and wiring |
| Finding_Detail, Toast, Tried_Strip | 13 | Component |
| All clear | 14 | Component |
| Phone layouts | 15 | Styles and browser test |
| Icons and share metadata | 18 | Needs the owner's files first |
| README and steering wording | 19 | Docs and scan |
| Privacy, CSP and browser tests | 17, 20 | Tests |

- The property tests are test tasks that stay in the plan as required sub-tasks, as in specs 1 and 2, and each names the requirement criteria it validates.
- The asset group cannot start until the owner has copied the four files into `public/`, and the font task cannot start until the owner has copied the font files and the licence text into `public/fonts/`.
- The design must find how to place map tiles and the `progress` value without a `style` attribute (SVG presentation attributes, a fixed set of classes, or the `value` and `max` attributes), and must check how the spec 1 no-network tests list the requests that are allowed once fonts and icons are added.
- Spec 1 and spec 2 tests that assert the old page arrangement, for example `src/app/App.test.tsx`, `src/app/RulesPanel.test.tsx` and `src/app/app.round1.test.tsx`, are named in the task that changes them (Requirement 20, criterion 5).
- The browser's back button is not specified here. The design decides whether Screens are tied to history entries. Rules and results stay in memory in either case.

## Drafting assumptions

Each line is an assumption of this draft that the criteria named in it rely on. None was confirmed by the owner.

1. The Hero_Sample is `commission-ai-built`, the sheet of the hero demo in `product.md` (Requirement 5).
2. The fixed texts (the headline, the line for whom the app is, the card lines, the Footer_Credit, the Suggested_Fixes, the Why_Line templates and the Toast texts) are my wording and are open to change. Their limits are Requirement 16, criteria 14 and 15.
3. The smallest supported width is 320 CSS pixels and a text field is 16 pixels at Phone_Width (Requirement 15). The owner accepted Phone_Width of 640, the tap area of 44 by 44, the Toast time of 6 seconds and the map limit of 2,500 cells, so those four are firm and are not drafting assumptions.
4. Rules that fail validation at "Add rule" are not added, so the Fix_Screen shows hints before a Rule exists. Rules can still reach the status Not_Run later, for example after a Recheck (Requirements 6 and 7).
5. A spec 1 Finding that is not a Cannot_Test_Mark does not make a formula cell untestable (Requirement 9, criterion 5).
6. The Overview opens first for a Check started from the Say_Screen too, not only for the Guided_Run (Requirement 5, criterion 8).
7. The page icons are PNG and ICO and SVG files and the share image is a PNG (Requirement 18).
