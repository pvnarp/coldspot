# Requirements Document

## Introduction

Coldspot tests a spreadsheet's real formulas against plain-English rules using thousands of generated inputs. This feature is the foundation for that work. It lets a user open an Excel workbook (dropped in as a file, or chosen from the sample workbooks bundled with the app), loads every sheet into a formula engine that evaluates the real formulas in a Web Worker, and exposes one call that later features use: set new values on chosen input cells, recompute, and return the values of chosen output cells.

The feature also states plainly where Coldspot cannot give a trustworthy answer. A formula the engine cannot evaluate gets a "cannot test" mark that names the function in plain words, and that cell is never treated as passing. An approximate-match lookup over a range that is not sorted the way that lookup needs gets a warning, because HyperFormula, LibreOffice and Excel can disagree there. Macros, pivot tables and links to other files are out of scope, and the user is told when a file has them.

Out of scope for this feature: rule authoring, input generation, and the ghost display. The only user-facing output here is the set of marks, warnings and notices listed in these requirements. Cell values stay in the browser.

The sample workbooks are invented test material. They are not real users' sheets.

## Glossary

- **Coldspot_App**: The browser application that hosts this feature.
- **Importer**: The part of Coldspot_App that reads a file with SheetJS and produces a Workbook_Model.
- **Workbook_Model**: Plain, serializable data describing every sheet of a workbook: sheet names, cell addresses, constant values, and formula text.
- **Formula_Engine**: The part of Coldspot_App that wraps HyperFormula, loads a Workbook_Model, evaluates formulas, and offers the Scenario_Run call. The Formula_Engine runs inside the Engine_Worker.
- **Engine_Worker**: The Web Worker in which the Formula_Engine runs.
- **Scenario_Run**: The single call of the Formula_Engine that takes a list of Input_Assignments and a list of Output_Cells, recomputes the workbook, and returns the value of each Output_Cell together with the Run_Duration.
- **Input_Assignment**: A triple of sheet name, cell address, and a new value (number, text, boolean, or empty) for a cell that holds a constant in the loaded workbook.
- **Output_Cell**: A sheet name and cell address whose value a Scenario_Run returns.
- **Cell_Result**: The value reported for one Output_Cell. A Cell_Result is one of: a value (number, text, boolean, or empty), an error value with its code (for example #REF!), or a cannot-test result.
- **Run_Duration**: The measured time of one Scenario_Run, as a non-negative number of milliseconds. The Formula_Engine measures it inside the Engine_Worker from the moment it starts applying the Input_Assignments to the moment every Cell_Result is ready.
- **Workbook_Data**: The cell values, formula text, file content, and file name of a workbook the user supplies, and any text copied or derived from them.
- **Cannot_Test_Mark**: A finding attached to a cell whose formula the Formula_Engine cannot evaluate. The mark names the unsupported function in plain words.
- **Lookup_Warning**: A finding attached to a cell whose formula uses an approximate lookup, as defined in Requirement 11, over a range that is not sorted in the order Requirement 11 states for that lookup.
- **Out_Of_Scope_Notice**: A message that names a macro, pivot table, or link to another file found in a loaded file.
- **Name_Conflict_Finding**: A finding that states the loaded workbook defines the name TRUE or FALSE and that Coldspot_App uses its own boolean meaning of that name instead.
- **Finding**: A Cannot_Test_Mark, a Lookup_Warning, an error-value finding, a circular-reference finding, a Name_Conflict_Finding, or an Out_Of_Scope_Notice, with the sheet name and cell address where one applies. The Partial_Load_Message is not a Finding.
- **Partial_Load_Message**: The message that a workbook was loaded only in part and that names each sheet that did not load. It describes the file that failed to load fully, not the workbook kept on screen.
- **Findings_Panel**: The part of Coldspot_App that lists every Finding for the loaded workbook.
- **Sample_Workbook**: An .xlsx file bundled in the repository and listed in Coldspot_App, built from invented data.
- **Supported_File**: A file whose name ends in .xlsx or .xlsm and whose content is an Office Open XML workbook of at most 10 MB.
- **Content_Security_Policy**: The browser-enforced policy that Coldspot_App ships, which tells the browser to block outgoing network connections except loading the app's own bundled files and Sample_Workbooks from its own origin.
- **Gate**: The script `local-ci/gate.sh`, including its `check_app` function.
- **Dev_Container**: The `dev` service in `compose.yaml`, which runs every node, npm and test command.

## Requirements

### Requirement 1: Open a workbook from a file

**User Story:** As a spreadsheet owner, I want to drop an Excel file into Coldspot, so that my real formulas are loaded for testing.

#### Acceptance Criteria

1. WHEN the user drops a Supported_File onto Coldspot_App, THE Importer SHALL read the file and produce a Workbook_Model.
2. WHEN the user chooses a Supported_File through a file picker, THE Importer SHALL read the file and produce a Workbook_Model.
3. WHEN the Importer produces a Workbook_Model, THE Formula_Engine SHALL load every sheet of the Workbook_Model, including hidden sheets.
4. WHEN the Formula_Engine confirms that every sheet of the Workbook_Model, including hidden sheets, is loaded, THE Coldspot_App SHALL show the workbook's file name, its sheet names, and the count of formula cells on each sheet.
5. WHEN the user opens a second workbook and the Formula_Engine confirms that every sheet of the new Workbook_Model is loaded, THE Coldspot_App SHALL discard the previously loaded workbook and its Findings and show the new workbook.
6. IF the Formula_Engine finishes loading a Workbook_Model without the Engine_Worker failing and reports that one or more sheets did not load, THEN THE Coldspot_App SHALL treat the new workbook as not loaded, SHALL withhold the file name, sheet names and formula cell counts described in criterion 4, SHALL keep the previously loaded workbook and its Findings unchanged, and SHALL show the Partial_Load_Message in the Findings_Panel as described in Requirement 14, criterion 6.

### Requirement 2: Open a sample workbook

**User Story:** As a first-time visitor, I want to open a sample workbook with one click, so that I can try Coldspot without my own file.

#### Acceptance Criteria

1. THE Coldspot_App SHALL list at least one Sample_Workbook.
2. THE Coldspot_App SHALL label each listed Sample_Workbook as invented test material.
3. WHEN the user selects a Sample_Workbook, THE Importer SHALL read the bundled file and produce a Workbook_Model without a network request that carries cell values.
4. WHEN the user selects a Sample_Workbook, THE Formula_Engine SHALL load the Workbook_Model with the same behavior as for a user-supplied file.

### Requirement 3: Reject files that cannot be read

**User Story:** As a user, I want a clear message when my file cannot be opened, so that I know what to fix.

#### Acceptance Criteria

1. IF the user supplies a file whose name does not end in .xlsx or .xlsm, THEN THE Importer SHALL reject the file and show a message that names the accepted file types and the type received.
2. IF the user supplies a file whose content is not an Office Open XML workbook, THEN THE Importer SHALL reject the file and show a message that the content is not an Excel workbook, regardless of the file name.
3. IF the user supplies a file that is corrupt or truncated, THEN THE Importer SHALL reject the file and show a message that the file could not be read.
4. IF the user supplies a password-protected file, THEN THE Importer SHALL reject the file and show a message that password-protected files are not supported.
5. IF the user supplies a file larger than 10 MB, THEN THE Importer SHALL reject the file and show a message that states the file size and the 10 MB limit.
6. IF the user supplies a workbook that has no sheets or whose sheets hold no cells, THEN THE Importer SHALL reject the workbook and show a message that the workbook is empty.
7. IF the user supplies more than one file in one drop, THEN THE Importer SHALL reject the drop and show a message that one workbook can be opened at a time.
8. IF the Importer rejects a file, or a load ends as a partial load under Requirement 1, criterion 6, while a workbook is loaded, THEN THE Coldspot_App SHALL keep that workbook and its Findings unchanged.
9. IF the Importer rejects a file, or a load ends as a partial load under Requirement 1, criterion 6, while no workbook is loaded, THEN THE Coldspot_App SHALL show its empty state, with no workbook details and no Findings, because there is no prior workbook to keep, and SHALL show the Partial_Load_Message in the case of a partial load.

### Requirement 4: Preserve the workbook's formulas

**User Story:** As a spreadsheet owner, I want Coldspot to test my actual formulas, so that results describe my sheet and not a copy.

#### Acceptance Criteria

1. THE Workbook_Model SHALL hold, for each non-empty cell, the sheet name, the cell address, and either the constant value or the formula text.
2. THE Workbook_Model SHALL hold the formula text of each formula cell exactly as the file stores the formula, without evaluating or rewriting the formula.
3. THE Workbook_Model SHALL consist only of plain data that survives a structured clone.
4. FOR ALL valid Workbook_Models, serializing the Workbook_Model for transfer to the Engine_Worker and deserializing the result SHALL produce a Workbook_Model equal to the original (round-trip property).
5. FOR ALL cells in a loaded workbook, THE Formula_Engine SHALL report the same formula text that the Workbook_Model holds for the cell (invariant).

### Requirement 5: Evaluate in a Web Worker and keep values in the browser

**User Story:** As a user with a sensitive sheet, I want evaluation to stay in my browser, so that my numbers are never sent elsewhere.

#### Acceptance Criteria

1. THE Formula_Engine SHALL evaluate every formula inside the Engine_Worker.
2. WHILE the Engine_Worker is loading or evaluating a workbook, THE Coldspot_App SHALL keep the page responsive to user input.
3. WHILE a workbook is loaded or evaluated, THE Coldspot_App SHALL send no cell value, formula text, or file content to any server, log, or analytics call.
4. THE Formula_Engine SHALL configure HyperFormula with the license key 'gpl-v3'.
5. WHEN the Formula_Engine finishes loading a workbook, THE Formula_Engine SHALL hold a computed value for every formula cell that the Formula_Engine can evaluate.
6. THE Coldspot_App SHALL be verified against criterion 3 by code review and automated tests, and a violation of criterion 3 SHALL be treated as a defect, with no runtime enforcement, blocking or alerting.

### Requirement 6: Define TRUE and FALSE on load

**User Story:** As a user whose formulas contain a bare TRUE or FALSE, I want those formulas to evaluate as booleans, so that they are not reported as unknown names.

#### Acceptance Criteria

1. WHEN the Formula_Engine loads a workbook, THE Formula_Engine SHALL define the names TRUE and FALSE so that a bare TRUE evaluates to the boolean true and a bare FALSE evaluates to the boolean false.
2. WHEN a formula contains a bare TRUE or FALSE, THE Formula_Engine SHALL evaluate the formula to a result that is not a #NAME? error.
3. IF the loaded workbook already defines a name TRUE or FALSE, THEN THE Formula_Engine SHALL complete loading, SHALL apply its built-in boolean definition of that name in place of the workbook's definition once loading completes, and SHALL report the conflict as a Name_Conflict_Finding.

### Requirement 7: Run a scenario

**User Story:** As a later Coldspot feature, I want one call that sets inputs, recomputes, and returns outputs, so that I can test thousands of scenarios.

#### Acceptance Criteria

1. WHEN a Scenario_Run receives a list of Input_Assignments and a list of Output_Cells, THE Formula_Engine SHALL set each Input_Assignment value on its cell, recompute every formula that depends on a changed cell, and return one Cell_Result for each Output_Cell in the order the Output_Cells were listed.
2. WHEN a Scenario_Run completes, THE Formula_Engine SHALL restore every changed cell to the value it held when the workbook was loaded.
3. FOR ALL Scenario_Runs, running the same Input_Assignments and Output_Cells twice in a row SHALL return equal Cell_Results (idempotence), with the Run_Duration left out of the comparison.
4. FOR ALL Scenario_Runs, the Cell_Results SHALL equal the Cell_Results of loading the workbook again and running the same Input_Assignments and Output_Cells (model-based property, with a fresh load as the reference), with the Run_Duration left out of the comparison.
5. WHEN a Scenario_Run receives an empty list of Input_Assignments, THE Formula_Engine SHALL return the Cell_Results the workbook produced at load.
6. WHEN a Scenario_Run lists the same Output_Cell more than once, THE Formula_Engine SHALL return one Cell_Result for each listing.
7. WHEN a Scenario_Run lists a cell as both an Input_Assignment and an Output_Cell, THE Formula_Engine SHALL return the assigned value as that cell's Cell_Result.
8. WHEN a Scenario_Run completes, THE Formula_Engine SHALL return the Run_Duration together with the Cell_Results.

### Requirement 8: Reject invalid scenario requests

**User Story:** As a later Coldspot feature, I want a clear error when a request names a cell that cannot be used, so that I can fix the request.

#### Acceptance Criteria

1. IF an Input_Assignment or an Output_Cell of a Scenario_Run names a sheet that the loaded workbook does not contain, THEN THE Formula_Engine SHALL reject that Input_Assignment or Output_Cell and the request that carries it with an error that names the sheet.
2. IF an Input_Assignment or an Output_Cell of a Scenario_Run names a cell address that is not a valid address, THEN THE Formula_Engine SHALL reject that Input_Assignment or Output_Cell and the request that carries it with an error that names the address.
3. IF an Input_Assignment targets a cell that holds a formula, THEN THE Formula_Engine SHALL reject that Input_Assignment and the request that carries it with an error that names the sheet and cell address, whether or not a Scenario_Run is in progress or has been started.
4. IF an Input_Assignment carries a value that is not a number, text, boolean, or empty, THEN THE Formula_Engine SHALL reject that Input_Assignment and the request that carries it with an error that names the cell.
5. IF a Scenario_Run is called before a workbook is loaded, THEN THE Formula_Engine SHALL reject the call with an error that no workbook is loaded.
6. IF the Formula_Engine rejects a Scenario_Run, THEN THE Formula_Engine SHALL leave every cell at the value it held before the call.

### Requirement 9: Mark formulas that cannot be tested

**User Story:** As a user, I want to see which formulas Coldspot cannot calculate, so that I do not trust a pass that never happened.

#### Acceptance Criteria

1. IF a formula uses a function that the Formula_Engine cannot evaluate, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell.
2. THE Cannot_Test_Mark SHALL state the function name and a plain-words reason, in the form "This cell uses FUNCTION, which Coldspot cannot calculate, so it cannot be tested."
3. IF a formula depends on a cell that carries a Cannot_Test_Mark, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to the dependent cell that names the upstream cell.
4. WHEN a Scenario_Run lists an Output_Cell that carries a Cannot_Test_Mark, THE Formula_Engine SHALL return a cannot-test Cell_Result for that Output_Cell.
5. THE Formula_Engine SHALL return a cannot-test Cell_Result as a result distinct from every value and every error value, so that a caller cannot read a cannot-test Cell_Result as a pass.
6. WHEN a formula contains two or more unsupported functions, THE Formula_Engine SHALL name every unsupported function in the Cannot_Test_Mark.

### Requirement 10: Report error values and circular references

**User Story:** As a user, I want broken cells reported by what is wrong, so that I can tell a broken sheet from a rule that fails.

#### Acceptance Criteria

1. WHEN a formula evaluates to an error value other than a result of an unsupported function, THE Formula_Engine SHALL report the cell with its error code, including #REF!, #DIV/0!, #VALUE!, #N/A, and #NUM!.
2. WHEN a Scenario_Run lists an Output_Cell whose value is an error value, THE Formula_Engine SHALL return an error Cell_Result that carries the error code.
3. IF a group of formulas refers to itself in a cycle, THEN THE Formula_Engine SHALL report a circular-reference Finding that names every cell in the cycle.
4. WHEN a Scenario_Run lists an Output_Cell that lies in or depends on a circular reference, THE Formula_Engine SHALL return an error Cell_Result that identifies the circular reference.
5. WHEN a loaded workbook has error values or circular references, THE Formula_Engine SHALL complete loading and make every other formula cell available to Scenario_Runs.

### Requirement 11: Warn about lookups that engines can disagree on

**User Story:** As a user, I want a warning on lookups that may differ between Excel and Coldspot, so that I know when a result might not match my spreadsheet.

#### Acceptance Criteria

1. IF a formula calls VLOOKUP, HLOOKUP, LOOKUP, MATCH, or XLOOKUP as an approximate lookup under criteria 2, 3, 4 and 10, and the values of the lookup range are not sorted in the order that criteria 12 and 13 state for that call, THEN THE Formula_Engine SHALL attach a Lookup_Warning to that cell.
2. THE Formula_Engine SHALL treat a VLOOKUP or HLOOKUP call as an approximate lookup WHEN the call has no fourth argument, or has a fourth argument whose value is neither FALSE nor 0.
3. THE Formula_Engine SHALL treat a MATCH call as an approximate lookup WHEN the call has no third argument, or has a third argument whose value is a number greater than 0, a number less than 0, the boolean TRUE, or a text or error value, and SHALL treat a MATCH call as an exact lookup only WHEN the value of its third argument is the number 0 or the boolean FALSE, where the Formula_Engine counts TRUE as 1 and FALSE as 0 in the same way as Excel, and counts a third argument that is a reference to an empty cell, or that is present but empty, as the number 0 under criterion 11.
4. THE Formula_Engine SHALL treat every LOOKUP call as an approximate lookup.
5. THE Lookup_Warning SHALL name the function and state in plain words that HyperFormula, LibreOffice and Excel can return different results for this lookup.
6. WHEN a lookup is not an approximate lookup under criteria 2, 3, 4 and 10, THE Formula_Engine SHALL attach no Lookup_Warning to the cell.
7. WHEN the range of an approximate lookup is sorted in the order that criteria 12 and 13 state for that call, THE Formula_Engine SHALL attach no Lookup_Warning to the cell.
8. WHEN a Scenario_Run completes, THE Formula_Engine SHALL leave the Lookup_Warnings for the loaded workbook unchanged.
9. WHERE the lookup range of an approximate lookup is computed by a formula, THE Formula_Engine SHALL judge the sort order on the values the workbook produced at load.
10. THE Formula_Engine SHALL treat an XLOOKUP call as an approximate lookup WHEN the value of its match_mode argument is -1 or 1, or the value of its search_mode argument is 2 or -2.
11. WHERE an argument named in criteria 2, 3 or 10 is a cell reference, a formula, or present but empty, THE Formula_Engine SHALL use the value the workbook produced at load for an argument that is a cell reference or a formula, and SHALL count a reference to an empty cell, and an argument that is present but empty, as the number 0 in the same way as Excel, so that the third argument of a MATCH call and the fourth argument of a VLOOKUP or HLOOKUP call are each judged as exact when that argument is a reference to an empty cell or is present but empty, while an omitted argument is neither and keeps the treatment stated in criteria 2 and 3. An argument is present but empty WHEN its comma is written and no value, reference, or formula stands between that comma and the next comma or the closing bracket, as in MATCH(x,r,) and VLOOKUP(x,t,2,). An argument is omitted WHEN its comma is not written.
12. THE Formula_Engine SHALL require the lookup range to be sorted in ascending order for a VLOOKUP, HLOOKUP, or LOOKUP call, for a MATCH call with no third argument, a third argument whose value is a number greater than 0, a third argument whose value is the boolean TRUE, or a third argument whose value is a text or error value, and for an XLOOKUP call whose search_mode is 2; and in descending order for a MATCH call with a third argument whose value is a number less than 0 and for an XLOOKUP call whose search_mode is -2.
13. WHEN an XLOOKUP call has a match_mode of -1 or 1 and a search_mode that is 1, -1, or omitted, THE Formula_Engine SHALL attach no Lookup_Warning to the cell, because this call has no sort requirement.
14. THE Formula_Engine SHALL judge a range as sorted ascending WHEN, skipping empty cells, no value is less than the value before it, where every number is less than every text, every text is less than every boolean, numbers compare numerically, text compares without regard to letter case, and FALSE is less than TRUE.
15. THE Formula_Engine SHALL judge a range as sorted descending WHEN, skipping empty cells, no value is greater than the value before it under the comparison in criterion 14.
16. IF a lookup range holds an error value, THEN THE Formula_Engine SHALL judge the range as not sorted in either order.
17. THE Formula_Engine SHALL take the lookup range of a call as the first column of the table for VLOOKUP, the first row of the table for HLOOKUP, the lookup_vector for the vector form of LOOKUP, the first row of the array for the array form of LOOKUP when the array has more columns than rows and otherwise its first column, the lookup_array for MATCH, and the lookup_array for XLOOKUP.

### Requirement 12: Name out-of-scope features

**User Story:** As a user, I want to be told when my file has features Coldspot does not handle, so that I do not assume they were tested.

#### Acceptance Criteria

1. IF a loaded file contains a macro, THEN THE Importer SHALL produce an Out_Of_Scope_Notice that states the file has macros and that Coldspot does not run macros.
2. IF a loaded file contains a pivot table, THEN THE Importer SHALL produce an Out_Of_Scope_Notice that names the sheet and states that Coldspot does not test pivot tables.
3. IF a loaded file contains a link to another file, THEN THE Importer SHALL produce an Out_Of_Scope_Notice that states that Coldspot does not follow links to other files.
4. IF a formula refers to another file, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to the cell that names the linked file in plain words.
5. WHEN a file has one or more out-of-scope features, THE Importer SHALL still produce a Workbook_Model for the remaining content.
6. WHEN a file has no macros, pivot tables, or links to other files, THE Importer SHALL produce no Out_Of_Scope_Notice.

### Requirement 13: Recover from Engine_Worker failure

**User Story:** As a user, I want a clear message if the calculation engine stops, so that I am not left waiting on a frozen screen.

#### Acceptance Criteria

1. IF the Engine_Worker raises an error or terminates while loading a workbook, THEN THE Coldspot_App SHALL discard every loaded workbook and its Findings, and SHALL show a message that names the failure, states that the engine stopped, and asks the user to open the file again.
2. IF the Engine_Worker raises an error or terminates during a Scenario_Run, THEN THE Formula_Engine SHALL reject that Scenario_Run and every Scenario_Run that is waiting for a result.
3. IF the Engine_Worker does not answer a load or Scenario_Run within 10 seconds, THEN THE Coldspot_App SHALL treat the call as a worker failure.
4. WHEN the user opens a file after a worker failure, THE Coldspot_App SHALL start a new Engine_Worker and load the file into it, with no workbook or Finding carried over from before the failure.
5. IF the Engine_Worker cannot be created because the browser does not support Web Workers, THEN THE Coldspot_App SHALL show a message that names the missing browser capability.
6. IF the Engine_Worker fails during a Scenario_Run, or does not answer within the time in criterion 3, THEN THE Coldspot_App SHALL discard every loaded workbook and its Findings, and SHALL show a message that names the failure and asks the user to open the file again.

### Requirement 14: Show marks, warnings and notices

**User Story:** As a user, I want one place that lists everything Coldspot cannot test or is unsure about, so that I can read it before I trust any result.

#### Acceptance Criteria

1. WHEN a workbook finishes loading with every sheet loaded, THE Findings_Panel SHALL list every Finding for that workbook and no Finding of any other workbook.
2. THE Findings_Panel SHALL show, for each Finding that applies to a cell, the sheet name, the cell address, the formula text, and the plain-words message.
3. THE Findings_Panel SHALL group Findings by kind: cannot test, lookup warning, error value, circular reference, name conflict (a Name_Conflict_Finding), and out of scope.
4. WHEN a workbook has no Findings, THE Findings_Panel SHALL show a message that no Findings were found and that this does not mean any rule has been tested.
5. THE Findings_Panel SHALL show no Finding as passing.
6. WHEN a load ends as a partial load under Requirement 1, criterion 6, THE Findings_Panel SHALL show the Partial_Load_Message as its own entry, labelled as being about the file that failed to load fully, above every Finding of a kept workbook, SHALL add no Finding from the failed load, and SHALL keep the entry until the user opens another file.

### Requirement 15: Project setup and gate wiring

**User Story:** As the project owner, I want the app's checks wired into the project gate in the same change that adds app code, so that nothing lands on main untested.

#### Acceptance Criteria

1. THE Coldspot_App SHALL install, build, typecheck, lint and test through commands that run in the Dev_Container.
2. THE Coldspot_App SHALL list exact versions, without version ranges, for every dependency in `package.json`.
3. THE Coldspot_App SHALL declare the license `GPL-3.0-only` in `package.json`.
4. WHEN `package.json` or `src/` is present in the committed head, THE Gate SHALL run the typecheck, lint and test commands of the Coldspot_App in `check_app`.
5. IF any typecheck, lint or test command run by `check_app` fails, THEN THE Gate SHALL exit with code 1.
6. WHEN every command run by `check_app` passes, THE Gate SHALL report the app check as passed.

### Requirement 16: Keep workbook data in the browser

**User Story:** As a user with a sensitive sheet, I want a firm guarantee that nothing from my file leaves my browser or appears in a log, so that I can open private workbooks.

#### Acceptance Criteria

1. THE Coldspot_App SHALL keep Workbook_Data in the browser page and the Engine_Worker, so that no Workbook_Data reaches any other machine.
2. THE Coldspot_App SHALL send no network request whose URL, headers, or body contains Workbook_Data, including requests made for analytics or error reporting.
3. WHEN the user selects a Sample_Workbook, THE Coldspot_App SHALL request the bundled file from its own origin with a fixed path that carries no Workbook_Data from a user-supplied file.
4. THE Coldspot_App SHALL write no Workbook_Data to the console or to any log, including output from the libraries that the Importer and the Formula_Engine use.
5. IF an error occurs in the Importer, the Formula_Engine, or the Engine_Worker, THEN THE Coldspot_App SHALL write to the console only an error category and an error code, with no Workbook_Data.
6. WHEN the Coldspot_App shows an error message or Finding text to the user, THE Coldspot_App SHALL keep that text on the page and out of every network request, console write, and log.
7. FOR ALL workbooks whose file name, cell values, and formulas contain unique marker strings, loading the workbook and running a Scenario_Run SHALL produce no network request, console write, or log entry that contains a marker string (property).
8. THE Coldspot_App SHALL be verified against criteria 1 to 7 of this requirement by code review and automated tests, and a violation of any of them SHALL be treated as a defect, with no runtime enforcement, blocking or alerting.
9. THE Coldspot_App SHALL ship a Content_Security_Policy that the browser enforces and that blocks outgoing network connections from the page, except the loading of the app's own bundled files and Sample_Workbooks from its own origin.
10. THE Coldspot_App SHALL apply the Content_Security_Policy to the Engine_Worker as well as to the page.
11. THE Coldspot_App SHALL be verified by automated tests that observe network requests while a workbook is loaded and while Scenario_Runs execute, and that find no network request leaving the page or the Engine_Worker other than the loads of the app's own bundled files and Sample_Workbooks that the Content_Security_Policy allows.