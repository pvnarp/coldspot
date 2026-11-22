# Requirements Document

## Introduction

Coldspot tests a spreadsheet's real formulas against plain-English rules using thousands of generated inputs. This feature is the foundation for that work. It lets a user open a workbook (dropped in as an .xlsx or .xlsm file, or chosen from the sample workbooks bundled with the app), loads every sheet into a formula engine that evaluates the real formulas in a Web Worker, and exposes one call that later features use: set new values on chosen input cells, recompute, and return the values of chosen output cells.

The feature also states plainly where Coldspot cannot give a trustworthy answer. A formula the engine cannot evaluate gets a "cannot test" mark that names the function in plain words, and that cell is never treated as passing. An approximate-match lookup over a range that is not sorted the way that lookup needs gets a warning, because the result of that lookup depends on the order of the data, so a person should check it. Macros, pivot tables and links to other files are out of scope, and the user is told when a file has them.

Out of scope for this feature: rule authoring, input generation, and the ghost display. The only user-facing output here is the set of marks, warnings and notices listed in these requirements. Cell values stay in the browser.

The sample workbooks are invented test material. They are not real users' sheets.

## Glossary

- **Coldspot_App**: The browser application that hosts this feature.
- **Importer**: The part of Coldspot_App that reads a file with SheetJS and produces a Workbook_Model.
- **Workbook_Model**: Plain, serializable data describing every sheet of a workbook: sheet names, cell addresses, constant values, and formula text.
- **Formula_Engine**: The part of Coldspot_App that wraps HyperFormula, loads a Workbook_Model, evaluates formulas, and offers the Scenario_Run call. The Formula_Engine runs inside the Engine_Worker.
- **Engine_Worker**: The Web Worker in which the Formula_Engine runs.
- **Scenario_Run**: The single call of the Formula_Engine that takes a list of Input_Assignments and a list of Output_Cells, recomputes the workbook, and returns the value of each Output_Cell together with the Run_Duration.
- **Input_Assignment**: A triple of sheet name, cell address, and a new value (number, text, boolean, or empty) for a cell that holds a constant in the loaded workbook. A number value is finite, which means it is not NaN, Infinity, or -Infinity. A Scenario_Run carries at most one Input_Assignment for each cell. An empty value is allowed and clears a cell that holds a constant.
- **Empty_Cell**: A cell for which the loaded workbook holds no constant value and no formula. A cell that holds a text value of zero length holds a value and is not an Empty_Cell. A cell inside the range of an array formula holds a formula and is not an Empty_Cell.
- **Scenario_Rejection**: The single error with which the Formula_Engine rejects a Scenario_Run. A Scenario_Rejection lists every invalid item of the request, Input_Assignments first in the order listed and then Output_Cells in the order listed. Each entry names the sheet, cell address, or cell at fault, except that the entry for an item whose sheet value is not text names the sheet by the 1-based position of the item in the request and states the type of the value, as Requirement 8, criterion 1 states, and each entry carries every named reason of every check that the item fails. An item that fails more than one check appears once, with all its reasons listed in the order of the criteria 8.1 to 8.9 that define the checks: unknown sheet (8.1), invalid address (8.2), formula cell (8.3), invalid value (8.4), duplicate assignment (8.7), empty cell (8.8), non-finite number (8.9). Some checks cannot fail together on one item, for example unknown sheet and formula cell, and an entry lists only the reasons that apply. The reasons are: unknown sheet, invalid address, formula cell, invalid value, duplicate assignment, empty cell, non-finite number, and no workbook loaded. The reason no workbook loaded applies to the whole request, so a Scenario_Rejection with that reason has no entry for an item.
- **Output_Cell**: A sheet name and cell address whose value a Scenario_Run returns.
- **Cell_Result**: The value reported for one Output_Cell. A Cell_Result is one of: a value (number, text, boolean, or empty), an error value with its code (for example #REF!), or a cannot-test result that lists the reason of every Cannot_Test_Mark on the cell.
- **Run_Duration**: The measured time of one Scenario_Run, as a non-negative number of milliseconds. The Formula_Engine measures it inside the Engine_Worker from the moment it starts applying the Input_Assignments to the moment every Cell_Result is ready.
- **Workbook_Data**: The cell values, formula text, file content, and file name of a workbook the user supplies, and any text copied or derived from them.
- **Cannot_Test_Mark**: A finding attached to a cell that the Formula_Engine cannot evaluate or cannot test reliably. A cell carries one Cannot_Test_Mark for each reason that applies to it, so a cell can carry several marks, and each mark states exactly one reason in plain words. The reasons, in the order in which the marks of one cell are listed, are: a formula that cannot be read; an array formula; an unsupported function (named), used directly in the formula; an unsupported function (named) reached through a defined name (named); a link to another file (named); an unusable defined name (named), which is a defined name whose definition the Formula_Engine does not load, as Requirement 9, criterion 10 states; a defined name whose chain of names is a Circular_Chain (named), which is not an unusable defined name, is never a name that the Formula_Engine refuses, takes the place right after the unusable defined names, and sits beside every other mark that the Name_Walk finds for the cell; an unusable name (named) reached through a defined name (named); a volatile function (named), used directly in the formula; a volatile function (named) reached through a defined name (named); a MATCH call with an empty-text match type, which the Formula_Engine cannot calculate; a VLOOKUP or HLOOKUP over a table that is one cell, over a table that contains an INDEX or OFFSET call, over a defined name that ends in one cell, or over a defined name that reaches a definition containing an INDEX or OFFSET call, which the Formula_Engine cannot calculate; and a dependency on a marked cell (named).
- **Name_Walk**: The walk that the Formula_Engine makes from a defined name that a formula uses: it follows the definition of that name, then the definitions of the defined names that each definition uses, visiting each definition once, whatever the definition contains, including a call to INDEX or OFFSET. When a Name_Walk reaches a defined name that the Formula_Engine refuses under Requirement 9, criterion 10 (a refused name), the Name_Walk ends that branch at the refused name and never reports the refused name as circular. The path of a Name_Walk at any step is the chain of definitions followed from the used name to the definition now being followed. The Formula_Engine resolves each name used inside a definition by its own scope rules. A defined name that lies on a Circular_Chain, or whose Name_Walk leads into one, gets the circular mark of Requirement 9, criterion 15 in place of the unusable-name mark of Requirement 9, criterion 14, and is not an unusable name. The cell also keeps every other mark that the Name_Walk finds in the definitions it visited: a refused name (Requirement 9, criteria 10 and 14), an unsupported function (Requirement 9, criterion 13), and a volatile function (Requirement 9, criterion 11).
- **Circular_Chain**: A Name_Walk in which a definition uses a defined name that is already on the path of the Name_Walk. A walk that reaches a defined name that it has already finished with, by a different path, has reached a shared name, and a shared name does not make a Circular_Chain. A Name_Walk from a used name that leads into a cycle is a Circular_Chain, whether or not the used name is itself part of the cycle. A circular name gets the circular mark of Requirement 9, criterion 15 in place of the unusable-name mark of Requirement 9, criterion 14, and no circular name counts as an unusable name under Requirement 9, criterion 14, when the circular name is reached through a definition. The cell keeps every other mark that the Name_Walk finds in the definitions it visited, as the Name_Walk entry states. A refused name is never part of a Circular_Chain and never gets the circular mark of Requirement 9, criterion 15, whether a formula uses it directly or reaches it through a definition, because a refused name never loads and the Formula_Engine cannot see it as circular.
- **Lookup_Warning**: A finding attached to a cell whose formula uses an approximate lookup, as defined in Requirement 11, over a range that is not sorted in the order Requirement 11 states for that lookup.
- **Out_Of_Scope_Notice**: A message that names a macro, pivot table, or link to another file found in a loaded file.
- **Name_Conflict_Finding**: A finding that states the loaded workbook defines the name TRUE or FALSE and that Coldspot_App uses its own boolean meaning of that name instead.
- **Finding**: A Cannot_Test_Mark, a Lookup_Warning, an error-value finding, a circular-reference finding, a Name_Conflict_Finding, or an Out_Of_Scope_Notice, with the sheet name and cell address where one applies. The Partial_Load_Message is not a Finding.
- **Partial_Load_Message**: The message that a workbook was loaded only in part and that names each sheet that did not load. It describes the file that failed to load fully, not the workbook kept on screen.
- **Findings_Panel**: The part of Coldspot_App that lists every Finding for the loaded workbook.
- **Sample_Workbook**: An .xlsx file bundled in the repository and listed in Coldspot_App, built from invented data.
- **Supported_File**: A file whose name ends in .xlsx or .xlsm and whose content is an Office Open XML workbook of at most 10 MiB (10 485 760 bytes).
- **Content_Security_Policy**: The browser-enforced policy that Coldspot_App ships, which tells the browser to block outgoing network connections except loading the app's own bundled files and Sample_Workbooks from its own origin.
- **Gate**: The script `local-ci/gate.sh`, including its `check_app` function.
- **Dev_Container**: The `dev` service in `compose.yaml`, which runs every node, npm and test command.

## Requirements

### Requirement 1: Open a workbook from a file

**User Story:** As a spreadsheet owner, I want to drop a workbook file into Coldspot, so that my real formulas are loaded for testing.

#### Acceptance Criteria

1. WHEN the user drops a Supported_File onto Coldspot_App, THE Importer SHALL read the file and produce a Workbook_Model.
2. WHEN the user chooses a Supported_File through a file picker, THE Importer SHALL read the file and produce a Workbook_Model.
3. WHEN the Importer produces a Workbook_Model, THE Formula_Engine SHALL load every sheet of the Workbook_Model, including hidden sheets.
4. WHEN the Formula_Engine confirms that every sheet of the Workbook_Model, including hidden sheets, is loaded, THE Coldspot_App SHALL show the workbook's file name, its sheet names, and the count of formulas on each sheet, where an array formula counts as one formula however many cells its range covers.
5. WHEN the user opens a second workbook and the Formula_Engine confirms that every sheet of the new Workbook_Model is loaded, THE Coldspot_App SHALL discard the previously loaded workbook and its Findings and show the new workbook.
6. IF the Formula_Engine finishes loading a Workbook_Model without the Engine_Worker failing and reports that one or more sheets did not load, THEN THE Coldspot_App SHALL treat the new workbook as not loaded, SHALL withhold the file name, sheet names and formula counts described in criterion 4, SHALL keep the previously loaded workbook and its Findings unchanged, and SHALL show the Partial_Load_Message in the Findings_Panel as described in Requirement 14, criterion 6.

### Requirement 2: Open a sample workbook

**User Story:** As a first-time visitor, I want to open a sample workbook with one click, so that I can try Coldspot without my own file.

#### Acceptance Criteria

1. THE Coldspot_App SHALL list at least one Sample_Workbook.
2. THE Coldspot_App SHALL label each listed Sample_Workbook as invented test material.
3. WHEN the user selects a Sample_Workbook, THE Importer SHALL read the bundled file and produce a Workbook_Model without a network request that carries cell values.
4. WHEN the user selects a Sample_Workbook, THE Formula_Engine SHALL load the Workbook_Model with the same behavior as for a user-supplied file.
5. IF the bundled file of the selected Sample_Workbook is not found (a non-success response for the bundled file), THEN THE Coldspot_App SHALL treat the selection as a failed fetch under Requirement 3, criterion 15, so that Requirement 3, criteria 15 to 17 apply and the error message names the step "fetching the sample".

### Requirement 3: Reject files that cannot be read

**User Story:** As a user, I want a clear message when my file cannot be opened, so that I know what to fix.

#### Acceptance Criteria

1. IF the user supplies a file whose name does not end in .xlsx or .xlsm, THEN THE Importer SHALL reject the file and show a message that names the accepted file types and the type received.
2. IF the user supplies a file whose content is not an Office Open XML workbook, THEN THE Importer SHALL reject the file and show a message that the content is not a supported workbook, regardless of the file name.
3. IF the user supplies a file that is corrupt or truncated, THEN THE Importer SHALL reject the file and show a message that the file could not be read.
4. IF the user supplies a password-protected file, THEN THE Importer SHALL reject the file and show a message that password-protected files are not supported.
5. IF the user supplies a file larger than 10 MiB (10 485 760 bytes), THEN THE Importer SHALL reject the file and show a message that states the file size and the limit of 10 MiB, which is 10 485 760 bytes.
6. IF the user supplies a workbook that has no sheets or whose sheets hold no cells, THEN THE Importer SHALL reject the workbook and show a message that the workbook is empty.
7. IF the user supplies more than one file in one drop, THEN THE Importer SHALL reject the drop and show a message that one workbook can be opened at a time.
8. IF the Importer rejects a file, or a load ends as a partial load under Requirement 1, criterion 6, while a workbook is loaded, THEN THE Coldspot_App SHALL keep that workbook and its Findings unchanged.
9. IF the Importer rejects a file, or a load ends as a partial load under Requirement 1, criterion 6, while no workbook is loaded, THEN THE Coldspot_App SHALL show its empty state, with no workbook details and no Findings, because there is no prior workbook to keep, and SHALL show the Partial_Load_Message in the case of a partial load.
10. IF reading and parsing a file, from the moment the Importer has the bytes of the file in hand to the moment the Importer produces a Workbook_Model, takes longer than 30 seconds, THEN THE Importer SHALL cancel the import, SHALL reject the file as with any other rejection in this requirement, so that criteria 8 and 9 apply, and SHALL show a message that the file took too long to read. The 30 seconds do not include the fetch of a bundled Sample_Workbook or the load of the Workbook_Model by the Formula_Engine.
11. IF reading a file that the user dropped or chose into its bytes takes longer than 15 seconds, measured from the moment the read starts to the moment the bytes are in hand, THEN THE Coldspot_App SHALL stop waiting for the read, SHALL discard any result that arrives later, SHALL start no import, SHALL keep a loaded workbook and its Findings unchanged, and SHALL show an error message that names the step "reading the file" and states that the user can open the file again.
12. IF fetching a bundled Sample_Workbook into its bytes takes longer than 15 seconds, measured from the moment the fetch starts to the moment the bytes are in hand, THEN THE Coldspot_App SHALL stop the fetch, SHALL ignore any bytes that arrive later, and SHALL show an error message that names the step "fetching the sample" and states that the user can select the sample again.
13. IF a read stops under criterion 11 or a fetch stops under criterion 12, THEN THE Coldspot_App SHALL treat it as a rejection, so that criteria 8 and 9 apply, and SHALL start no import and no load of a Workbook_Model for it.
14. WHEN the user opens the same file or selects the same Sample_Workbook again after a read stopped under criterion 11 or a fetch stopped under criterion 12, THE Coldspot_App SHALL start a new read or fetch from the beginning, with no bytes, partial result, timer, or error message carried over from the stopped one, and the 30 seconds of criterion 10 SHALL start at the moment the new bytes are in hand.
15. IF fetching a bundled Sample_Workbook fails because of a network error or because the response is not a success, including a bundled sample file that is not found (a non-success response for the bundled file, which is a failed fetch), other than a stop under criterion 12, THEN THE Coldspot_App SHALL stop the fetch, SHALL discard any bytes that arrive later, and SHALL show an error message that names the step "fetching the sample" and states that the user can select the sample again.
16. IF a fetch fails under criterion 15, THEN THE Coldspot_App SHALL treat it as a rejection, so that criteria 8 and 9 apply, and SHALL start no import and no load of a Workbook_Model for it.
17. WHEN the user selects the same Sample_Workbook again after a fetch failed under criterion 15, THE Coldspot_App SHALL start a new fetch from the beginning, with no bytes, partial result, timer, or error message carried over from the failed one, and the 30 seconds of criterion 10 SHALL start at the moment the new bytes are in hand.

### Requirement 4: Preserve the workbook's formulas

**User Story:** As a spreadsheet owner, I want Coldspot to test my actual formulas, so that results describe my sheet and not a copy.

#### Acceptance Criteria

1. THE Workbook_Model SHALL hold, for each non-empty cell, the sheet name, the cell address, and either the constant value or the formula text.
2. THE Workbook_Model SHALL hold the formula text of each formula cell as the file stores the formula after XML decoding, with each line break normalized to a single line feed character, without evaluating or otherwise rewriting the formula.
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

1. IF an Input_Assignment or an Output_Cell of a Scenario_Run names a sheet that the loaded workbook does not contain, where the Formula_Engine compares the sheet name with the sheets of the workbook in the same way as criterion 7 states, using its own case-insensitive comparison of sheet names, THEN THE Formula_Engine SHALL reject the Scenario_Run and SHALL list that Input_Assignment or Output_Cell in the Scenario_Rejection with the reason unknown sheet, naming the sheet. This criterion alone reports an item whose address is valid and whose sheet is not in the workbook, so that item gets no invalid address reason. A sheet value that is not text names no sheet of the workbook, so an item whose sheet value is not text fails this criterion and carries the reason unknown sheet. THE Formula_Engine SHALL name the sheet in the entry of such an item by the 1-based position of the item in the request, counted over the Input_Assignments first and then the Output_Cells, in the order in which the Scenario_Rejection lists them, the same position that criterion 7 uses for an Input_Assignment, and SHALL state the type of the value, in the form "sheet N is a TYPE" (with "an" in place of "a" before a type name that starts with a vowel), for example "sheet 3 is a number".
2. IF an Input_Assignment or an Output_Cell of a Scenario_Run names a cell address that is not a valid address, THEN THE Formula_Engine SHALL reject the Scenario_Run and SHALL list that Input_Assignment or Output_Cell in the Scenario_Rejection with the reason invalid address, naming the address. A valid address is exactly one cell in A1 form, with or without dollar signs and in either letter case, from column A to column XFD and from row 1 to row 1048576, where the row number has no leading zero. A range, R1C1 notation, a whole row, a whole column, and a row number with a leading zero, such as A01, are not valid addresses. THE Formula_Engine SHALL judge the address text alone, so that whether the sheet is in the workbook is judged by criterion 1 only, and an item with a valid address on a sheet that the workbook does not contain gets the reason unknown sheet and no reason invalid address. An item on a sheet that the workbook does not contain, with an address that is not valid, carries both the reason unknown sheet and the reason invalid address, listed in the order of criteria 1 to 9.
3. IF an Input_Assignment targets a cell that holds a formula, THEN THE Formula_Engine SHALL reject the Scenario_Run and SHALL list that Input_Assignment in the Scenario_Rejection with the reason formula cell, naming the sheet and cell address, whether or not a Scenario_Run is in progress or has been started.
4. IF an Input_Assignment carries a value whose type is not number, text, boolean, or empty, THEN THE Formula_Engine SHALL reject the Scenario_Run and SHALL list that Input_Assignment in the Scenario_Rejection with the reason invalid value, naming the cell. A number that is NaN, Infinity, or -Infinity has the type number and is reported under criterion 9 only.
5. IF a Scenario_Run is called before a workbook is loaded, THEN THE Formula_Engine SHALL reject the call with a Scenario_Rejection that has the reason no workbook loaded.
6. IF the Formula_Engine rejects a Scenario_Run, THEN THE Formula_Engine SHALL apply no Input_Assignment of the request and SHALL leave every cell at the value it held before the call.
7. IF a Scenario_Run carries two or more Input_Assignments whose normalized forms are equal, where the normalized form of an Input_Assignment with a valid address and a sheet value that is text is its sheet name, compared with the sheet name of another Input_Assignment by the Formula_Engine's own case-insensitive comparison of sheet names, together with its address in upper case with the dollar signs removed, THEN THE Formula_Engine SHALL reject the Scenario_Run and SHALL list in the Scenario_Rejection, with the reason duplicate assignment, every Input_Assignment for that cell after the first, one entry for each, where each entry names the sheet and cell address as written in that Input_Assignment and states the position of that Input_Assignment and the position of the first Input_Assignment for the cell in the list of Input_Assignments, where positions are counted from 1 so that the first Input_Assignment of the list has position 1, before any Input_Assignment of the request is applied. Two Input_Assignments whose normalized forms are equal are duplicates whether or not the sheet is in the workbook, so two Input_Assignments to the same cell on a sheet that the workbook does not contain are duplicates. An Input_Assignment whose address is not valid, or whose sheet value is not text, has no normalized form, so THE Formula_Engine SHALL leave it out of the comparison for duplicates, and it is neither a first nor a duplicate Input_Assignment. An Input_Assignment that also fails another check appears in the same entry, as criterion 10 states.
8. IF an Input_Assignment targets an Empty_Cell, THEN THE Formula_Engine SHALL reject the Scenario_Run and SHALL list that Input_Assignment in the Scenario_Rejection with the reason empty cell, naming the sheet and cell address, before any Input_Assignment of the request is applied.
9. IF an Input_Assignment carries a number that is NaN, Infinity, or -Infinity, THEN THE Formula_Engine SHALL reject the Scenario_Run and SHALL list that Input_Assignment in the Scenario_Rejection with the reason non-finite number, naming the sheet and cell address and stating that the number is not finite, before any Input_Assignment of the request is applied.
10. IF a Scenario_Run carries two or more invalid items, or one invalid item that fails two or more checks, THEN THE Formula_Engine SHALL check every Input_Assignment and every Output_Cell of the request against every check that applies to it and SHALL reject the Scenario_Run once, with one Scenario_Rejection that lists every invalid item once, with every reason of every check that the item fails, in the order of criteria 1 to 9 of this requirement, Input_Assignments first in the order listed and then Output_Cells in the order listed.

### Requirement 9: Mark formulas that cannot be tested

**User Story:** As a user, I want to see which formulas Coldspot cannot calculate, so that I do not trust a pass that never happened.

#### Acceptance Criteria

1. IF a formula uses a function that the Formula_Engine cannot evaluate, including LOOKUP, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell. Criteria 3 and 7 to 15 of this requirement, Requirement 11, criterion 18, and Requirement 12, criterion 4 state further reasons for a Cannot_Test_Mark.
2. THE Formula_Engine SHALL attach to a cell one Cannot_Test_Mark for each reason that applies to the cell, so that a cell with several reasons carries several marks, and SHALL state exactly one plain-words reason in each Cannot_Test_Mark. THE Formula_Engine SHALL list the marks of one cell in this order of reasons wherever the marks are listed: a formula that cannot be read (criterion 7), an array formula (criterion 8), an unsupported function used directly (criterion 1), an unsupported function reached through a defined name (criterion 13), a link to another file (Requirement 12, criterion 4), an unusable defined name, which is a defined name whose definition the Formula_Engine does not load (criterion 10), a defined name whose chain of names is a Circular_Chain, which is not an unusable defined name (criterion 15), an unusable name reached through a defined name (criterion 14), a volatile function used directly (criterion 9), a volatile function reached through a defined name (criterion 11), an empty-text match type (Requirement 11, criterion 18), a VLOOKUP or HLOOKUP over a table that criterion 12 marks, and a dependency on a marked cell (criterion 3). WHEN one reason gives a cell several marks, because the formula uses several defined names or refers to several linked files, THE Formula_Engine SHALL list those marks sorted A to Z by the defined name or the file name that each mark names, without regard to letter case. The Cannot_Test_Mark for a formula that uses an unsupported function SHALL state the function name and a plain-words reason, in the form "This cell uses FUNCTION, which Coldspot cannot calculate, so it cannot be tested." Every other Cannot_Test_Mark SHALL state its one plain-words reason in the form given in the criterion that attaches it. A cell can carry the mark of criterion 7 and the mark of criterion 12 together, for example when the Formula_Engine cannot read a VLOOKUP formula whose table argument is A1:INDEX(A1:A5,3), so that the cell carries both marks and lists them in the order given above.
3. IF a formula depends on a cell that carries a Cannot_Test_Mark, THEN THE Formula_Engine SHALL attach to the dependent cell a Cannot_Test_Mark with the reason "This cell depends on UPSTREAM, which cannot be tested, so it cannot be tested either.", with the sheet name and address of one such upstream cell in place of UPSTREAM. THE Formula_Engine SHALL attach this mark in addition to every other Cannot_Test_Mark of the dependent cell, including when the dependent cell carries a Cannot_Test_Mark for a reason of its own.
4. WHEN a Scenario_Run lists an Output_Cell that carries a Cannot_Test_Mark, THE Formula_Engine SHALL return a cannot-test Cell_Result for that Output_Cell that lists the reason of every Cannot_Test_Mark of the cell, in the order given in criterion 2.
5. THE Formula_Engine SHALL return a cannot-test Cell_Result as a result distinct from every value and every error value, so that a caller cannot read a cannot-test Cell_Result as a pass.
6. WHEN a formula contains two or more unsupported functions, THE Formula_Engine SHALL name every unsupported function in the Cannot_Test_Mark, once each, sorted A to Z.
7. IF the Formula_Engine cannot parse the text of a formula, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell with the reason "This cell has a formula that Coldspot cannot read, so it cannot be tested."
8. IF a cell holds an array formula or lies inside the range of an array formula, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell with the reason "This cell is part of an array formula, which Coldspot does not test, so it cannot be tested."
9. IF a formula calls RAND, RANDBETWEEN, NOW, or TODAY, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell with the reason "This cell uses NOW, which gives a different result each time, so it cannot be tested.", naming every such function in the formula, once each, in place of NOW, because a function that gives a different result each time cannot meet Requirement 7, criterion 3. WHEN the formula calls two or more such functions, THE Formula_Engine SHALL sort the names A to Z and name them as "A and B" or, for three or more, "A, B and C", and SHALL write "which give a different result each time" in place of "which gives a different result each time". RAND, RANDBETWEEN, NOW, and TODAY are the only volatile functions under this criterion, and a call to OFFSET is not one of them because OFFSET gives the same result for the same inputs.
10. IF a formula uses a defined name whose definition the Formula_Engine does not load, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell for each such name, with the reason "This cell uses the name NAME, which Coldspot cannot load, so it cannot be tested.", with the name in place of NAME. A definition is not loaded when the Formula_Engine refuses it (for example because the name is not a valid name, because another name differs from it only in letter case, or because the definition is a relative reference), or when its definition text reads back from the Formula_Engine as an error. A loaded name whose value is an error stays loaded, so this criterion does not apply to it. A definition that refers to a sheet that the workbook does not contain reads back as its own text, so it is loaded and its value is #REF!. A workbook definition of TRUE or FALSE that Requirement 6, criterion 3 replaces is not a definition that the Formula_Engine fails to load under this criterion. A name that the Formula_Engine does not load under this criterion is a refused name. A refused name never loads, so the Formula_Engine cannot see it as circular, and a refused name that is also written in a cycle of names gets the mark of this criterion only and never the circular mark of criterion 15, whether the formula uses it directly or reaches it through a definition. A cell that reaches a refused name through a definition gets the mark of criterion 14, and the Name_Walk ends that branch at the refused name.
11. IF a formula uses a defined name whose definition calls RAND, RANDBETWEEN, NOW, or TODAY, directly or through a chain of other defined names that the definition uses, as the Name_Walk from that name visits them, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell for each such defined name that the formula uses, with the reason "This cell uses the name NAME, whose definition uses NOW, which gives a different result each time, so it cannot be tested.", with the defined name that the formula uses in place of NAME and every such function that the definition reaches in place of NOW, named once each, sorted A to Z, and worded as criterion 9 states for two or more functions. Criteria 13 and 14 apply the same Name_Walk to unsupported functions and to unusable names, and criterion 17 states how names inside a definition resolve.
12. IF a formula calls VLOOKUP or HLOOKUP and the table argument of the call is a reference or a range of exactly one cell, with or without dollar signs and on any sheet of the workbook, or a defined name that refers to exactly one cell, or a defined name whose definition is another defined name, through any number of defined names as the Name_Walk from the name in the table argument follows them, where the final definition refers to exactly one cell, or a defined name, used as the table argument or anywhere inside it, whose definition contains a call to INDEX or a call to OFFSET, or whose definition uses other defined names, as the Name_Walk follows them, that end in a definition containing such a call, whatever size of result the call returns, or contains a call to INDEX or a call to OFFSET anywhere in the table argument (as the whole argument, inside a range expression such as A1:INDEX(A1:A5,3) or INDEX(A:A,1):INDEX(A:A,5), or nested inside another function), whatever size of result the call to INDEX or OFFSET returns, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell with the reason "Coldspot's formula engine can't calculate this lookup, so this cell is not tested.", whatever the other arguments of the call are. A chain of defined names that is a Circular_Chain is not marked under this criterion, whether the chain would end in one cell or in a definition that contains a call to INDEX or OFFSET, because criterion 15 covers it. A refused name is not followed under this criterion, because criterion 10 covers it. THE Formula_Engine SHALL judge the table argument on the formula text, and the table argument that is a defined name on the definition text that the Name_Walk reaches, so that a formula that the Formula_Engine cannot read, such as a VLOOKUP over A1:INDEX(A1:A5,3), carries both the mark of this criterion and the mark of criterion 7.
13. IF a formula uses a defined name whose definition calls an unsupported function, directly or through a chain of other defined names that the definition uses, as the Name_Walk from that name visits them, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell for each such defined name that the formula uses, with the reason "This cell uses the name NAME, whose definition uses FUNCTION, which Coldspot cannot calculate, so it cannot be tested.", with the defined name that the formula uses in place of NAME and every unsupported function that the definition reaches in place of FUNCTION, named once each, sorted A to Z, as "A and B" or, for three or more, "A, B and C".
14. IF a formula uses a defined name whose definition uses an unusable name, which is a refused name, a name that criterion 10 attaches a Cannot_Test_Mark for, so that a refused name is never on a Circular_Chain and never leads into one, because the Name_Walk ends its branch at the refused name, and a refused name reached through a definition gets the mark of this criterion and never the mark of criterion 15, while a circular name reached through a definition is never named as UNUSABLE under this criterion and gets the mark of criterion 15 in place of the mark of this criterion, and this criterion still attaches its mark for every refused name that the Name_Walk reaches, including when the defined name that the formula uses is circular, directly or through a chain of other defined names that the definition uses, as the Name_Walk from that name visits them, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell for each such defined name that the formula uses, with the reason "This cell uses the name NAME, whose definition uses the name UNUSABLE, which Coldspot cannot load, so it cannot be tested.", with the defined name that the formula uses in place of NAME and every unusable name that the definition reaches in place of UNUSABLE, named once each, sorted A to Z, as "A and B" or, for three or more, "A, B and C".
15. IF a formula uses a defined name whose Name_Walk is a Circular_Chain, which means that a definition visited by the walk uses a defined name that is already on the path of the walk, including when the used name leads into a cycle without being part of it, and excluding a shared name that the walk reaches again by a different path, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell for each such defined name that the formula uses, with the reason "This cell uses the name NAME, whose chain of names is circular, so it cannot be tested.", with the defined name that the formula uses in place of NAME. THE Formula_Engine SHALL attach this mark in place of the unusable-name mark of criterion 14, so that criterion 14 names no circular name as UNUSABLE and a circular name is not an unusable name, and SHALL also attach to the cell every other mark that the Name_Walk finds in the definitions it visited, which are the mark of criterion 10 or 14 for a refused name, the mark of criterion 13 for an unsupported function, and the mark of criterion 11 for a volatile function. A refused name under criterion 10 never gets this mark, because a refused name never loads and the Formula_Engine cannot see it as circular, so a name that is both refused and written in a cycle of names gets the mark of criterion 10 only, where a formula uses it directly, and the Name_Walk ends at the refused name and reports no Circular_Chain through it.
16. WHEN a Name_Walk is a Circular_Chain, THE Formula_Engine SHALL end that branch of the walk at the defined name that is already on the path, SHALL continue the walk through every definition that it has not yet visited, and SHALL apply criteria 11, 13 and 14 to every definition that the walk visited, visiting each definition once, where criterion 14 names no circular name as UNUSABLE, so that a circular name gets the mark of criterion 15 in place of the unusable-name mark and the cell keeps every mark that criteria 10, 11, 13 and 14 attach for the other definitions that the walk visited. WHEN a Name_Walk reaches a refused name, THE Formula_Engine SHALL end that branch of the walk at the refused name, SHALL continue the walk through every definition that it has not yet visited, and SHALL never report the refused name as circular.
17. WHEN a Name_Walk follows a defined name that a definition uses, THE Formula_Engine SHALL resolve that name by the Formula_Engine's own scope rules.

### Requirement 10: Report error values and circular references

**User Story:** As a user, I want broken cells reported by what is wrong, so that I can tell a broken sheet from a rule that fails.

#### Acceptance Criteria

1. WHEN a formula evaluates to an error value in a cell that carries no Cannot_Test_Mark, THE Formula_Engine SHALL report the cell with its error code, including #REF!, #DIV/0!, #VALUE!, #N/A, and #NUM!.
2. WHEN a Scenario_Run lists an Output_Cell that carries no Cannot_Test_Mark and whose value is an error value, THE Formula_Engine SHALL return an error Cell_Result that carries the error code.
3. IF a group of formulas refers to itself in a cycle, THEN THE Formula_Engine SHALL report a circular-reference Finding that names every cell in the cycle.
4. WHEN a Scenario_Run lists an Output_Cell that carries no Cannot_Test_Mark and lies in or depends on a circular reference, THE Formula_Engine SHALL return an error Cell_Result that identifies the circular reference.
5. WHEN a loaded workbook has error values or circular references, THE Formula_Engine SHALL complete loading and make every other formula cell available to Scenario_Runs.
6. IF a cell carries a Cannot_Test_Mark, THEN THE Formula_Engine SHALL report no error-value Finding for that cell, whatever value the Formula_Engine computes for the cell, including the #VALUE! that HyperFormula returns for a VLOOKUP or HLOOKUP over a table that Requirement 9, criterion 12 marks.

### Requirement 11: Warn about lookups whose result depends on the order of the data

**User Story:** As a user, I want a warning on lookups whose result depends on how the data is sorted, so that I know when a result needs a person to check it.

#### Acceptance Criteria

1. IF a formula calls VLOOKUP, HLOOKUP, LOOKUP, MATCH, or XLOOKUP as an approximate lookup under criteria 2, 3, 4 and 10, and the values of the lookup range are not sorted in the order that criteria 12 and 13 state for that call, THEN THE Formula_Engine SHALL attach a Lookup_Warning to that cell, whether or not the cell also carries a Cannot_Test_Mark.
2. THE Formula_Engine SHALL treat a VLOOKUP or HLOOKUP call as an approximate lookup WHEN the call has no fourth argument, or has a fourth argument whose value is neither FALSE nor 0.
3. THE Formula_Engine SHALL treat a MATCH call as an approximate lookup WHEN the call has no third argument, or has a third argument whose value is a number greater than 0, a number less than 0, the boolean TRUE, or a text or error value, and SHALL treat a MATCH call as an exact lookup only WHEN the value of its third argument is the number 0 or the boolean FALSE, where the Formula_Engine counts TRUE as 1 and FALSE as 0, and counts a third argument that is a reference to an empty cell, or that is present but empty, as the number 0 under criterion 11. A third argument whose value is the empty string is a text value, so it is approximate under this criterion, and criterion 18 also applies to it.
4. THE Formula_Engine SHALL treat every LOOKUP call as an approximate lookup. Because the Formula_Engine cannot evaluate LOOKUP, a cell with a LOOKUP call carries a Cannot_Test_Mark under Requirement 9, criterion 1, and also carries a Lookup_Warning under criterion 1 WHEN its lookup range is not sorted in ascending order, so that both Findings appear for the same cell.
5. THE Lookup_Warning SHALL name the function and state in plain words that the result of this lookup depends on the order of the data, so a person should check it.
6. WHEN a lookup is not an approximate lookup under criteria 2, 3, 4 and 10, THE Formula_Engine SHALL attach no Lookup_Warning to the cell.
7. WHEN the range of an approximate lookup is sorted in the order that criteria 12 and 13 state for that call, THE Formula_Engine SHALL attach no Lookup_Warning to the cell.
8. WHEN a Scenario_Run completes, THE Formula_Engine SHALL leave the Lookup_Warnings for the loaded workbook unchanged.
9. WHERE the lookup range of an approximate lookup is computed by a formula, THE Formula_Engine SHALL judge the sort order on the values the workbook produced at load.
10. THE Formula_Engine SHALL treat an XLOOKUP call as an approximate lookup WHEN the value of its match_mode argument is -1 or 1, or the value of its search_mode argument is 2 or -2.
11. WHERE an argument named in criteria 2, 3 or 10 is a cell reference, a formula, or present but empty, THE Formula_Engine SHALL use the value the workbook produced at load for an argument that is a cell reference or a formula, and SHALL count a reference to an empty cell, and an argument that is present but empty, as the number 0, so that the third argument of a MATCH call and the fourth argument of a VLOOKUP or HLOOKUP call are each judged as exact when that argument is a reference to an empty cell or is present but empty, while an omitted argument is neither and keeps the treatment stated in criteria 2 and 3. An argument is present but empty WHEN its comma is written and no value, reference, or formula stands between that comma and the next comma or the closing bracket, as in MATCH(x,r,) and VLOOKUP(x,t,2,). An argument is omitted WHEN its comma is not written.
12. THE Formula_Engine SHALL require the lookup range to be sorted in ascending order for a VLOOKUP, HLOOKUP, or LOOKUP call, for a MATCH call with no third argument, a third argument whose value is a number greater than 0, a third argument whose value is the boolean TRUE, or a third argument whose value is a text or error value, and for an XLOOKUP call whose search_mode is 2; and in descending order for a MATCH call with a third argument whose value is a number less than 0 and for an XLOOKUP call whose search_mode is -2.
13. WHEN an XLOOKUP call has a match_mode of -1 or 1 and a search_mode that is 1, -1, or omitted, THE Formula_Engine SHALL attach no Lookup_Warning to the cell, because this call has no sort requirement.
14. THE Formula_Engine SHALL judge a range as sorted ascending WHEN, skipping empty cells, no value is less than the value before it, where every number is less than every text, every text is less than every boolean, numbers compare numerically, text compares without regard to letter case, and FALSE is less than TRUE.
15. THE Formula_Engine SHALL judge a range as sorted descending WHEN, skipping empty cells, no value is greater than the value before it under the comparison in criterion 14.
16. IF a lookup range holds an error value, THEN THE Formula_Engine SHALL judge the range as not sorted in either order.
17. THE Formula_Engine SHALL take the lookup range of a call as the first column of the table for VLOOKUP, the first row of the table for HLOOKUP, the lookup_vector for the vector form of LOOKUP, the first row of the array for the array form of LOOKUP when the array has more columns than rows and otherwise its first column, the lookup_array for MATCH, and the lookup_array for XLOOKUP.
18. IF the third argument of a MATCH call evaluates, in the values the workbook produced at load, to the empty string (a text value of zero length, which is not an empty cell and is not an argument that is present but empty), THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to that cell with the reason "Coldspot's formula engine can't calculate this lookup's empty-text match type, so this cell is not tested.", in addition to the Lookup_Warning that criterion 1 requires WHEN the lookup range is not sorted in ascending order.

### Requirement 12: Name out-of-scope features

**User Story:** As a user, I want to be told when my file has features Coldspot does not handle, so that I do not assume they were tested.

#### Acceptance Criteria

1. IF a loaded file contains a macro, THEN THE Importer SHALL produce an Out_Of_Scope_Notice that states the file has macros and that Coldspot does not run macros.
2. IF a loaded file contains a pivot table, THEN THE Importer SHALL produce an Out_Of_Scope_Notice that names the sheet and states that Coldspot does not test pivot tables.
3. IF a loaded file contains a link to another file, THEN THE Importer SHALL produce an Out_Of_Scope_Notice that states that Coldspot does not follow links to other files.
4. IF a formula refers to another file, THEN THE Formula_Engine SHALL attach a Cannot_Test_Mark to the cell that names the linked file in plain words, with one mark for each linked file when the formula refers to several, as Requirement 9, criterion 2 orders them.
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