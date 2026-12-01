# Requirements Document

## Introduction

Coldspot tests a spreadsheet's real formulas against plain-English rules using thousands of generated inputs. Spec 1 (`.kiro/specs/workbook-import-formula-runner/`) opens a workbook, evaluates its formulas in the Engine_Worker, marks what cannot be tested, and offers one call, the Scenario_Run, that sets input constants, recomputes and returns output values. This spec builds on that call. It checks a loaded workbook against rules by changing inputs through Scenario_Run only, watching the outputs, and reporting each rule that breaks together with the smallest breaking input that the search found.

A rule is one of four built-in kinds, each a fixed pattern with parameters:

- Unchanged: a change that should not matter leaves an output the same. Two change patterns exist, re-sorting rows and an offsetting pair (a refund and the same rebooking in one period).
- Direction: an output never goes down when an input goes up.
- Bounds: an output stays between two values, inclusive.
- Totals: a total equals the sum of its rows.

The plain-words sentence of each rule is built from a fixed template and the rule's parameters. Every rule runs offline in the browser, with no model call and no network request.

The user binds a rule to the workbook (which input cells it changes, which output cell it watches), or loads the bundled rules of a Sample_Workbook. Coldspot validates the binding in plain words, probes each rule across generated scenarios, and shows one status per rule: Holds, Broken, Can't test or Not_Run. The results appear in their own panel, the Rules_Panel. The Rules_Panel is not the spec 1 Findings_Panel. Spec 1 Findings are unchanged by running rules, and spec 1 criterion 14.5 (the Findings_Panel shows no Finding as passing) is untouched.

A result states what was tried. A rule that holds is a test of the scenarios tried, not a proof. A broken rule shows the smallest breaking input that the search found within the scenarios and range tried, not a proof that nothing smaller breaks.

Each number that the Rules_Panel shows is written in the number format that the workbook stores for its own cell, and as a plain number when the cell has none or when the format cannot be applied. Comparisons never use the written form.

The bundled sample workbooks carry the acceptance facts of this feature: the clean copies pass every rule, the Sample_Mistakes are caught, and each hidden mistake appears only under its probe. All sample workbooks are invented test material and are labelled so, as spec 1 Requirement 2, criterion 2 requires. Two of them, the AI-built commission sheet and the correct commission sheet, follow the public commission plan named in docs/research.md section 3 (the Source_Plan). They are invented test material built on that public plan, not real users' sheets, and each is labelled with the source document and the date it was read. The AI-built commission sheet keeps its formulas exactly as the AI assistant that built it wrote them, with only its input values and file title set. The planted "more sales, less pay" sheet and its clean copy use an invented three-tier table. This spec defines no other plan.

Out of scope for this feature:

- Plain-language rules written by a model.
- Any model call or any network request.
- The on-grid ghost overlay, which is left for a later spec. In this spec, "show the cell" means the sheet name plus the cell address.
- Saving rules to disk, to browser storage or to a server.
- Rule kinds beyond the four above.
- Any change to spec 1. Where this spec needs something that spec 1 does not provide, the need is listed under Open Points.
- Files or reports that record the result of a Browser_Rule_Test, and any change to `local-ci/README.md` or `README.md` for them.

Nothing in this document records a run, a test result or a verification. The figures that name sample sheets come from the owner, are facts of invented test material, and have not been reproduced by the Coldspot_App. They are 6,701.93 (the AI-built sheet's own pay with no refund), 6,701.90 (the plan's pay at its printed rate) and 10,052.89 (the AI-built sheet's pay after the refund and rebooking) for the AI-built commission sheet, and 8,750.00, 300.00, 9,300.00, 9,000.00, 9,000.12 and 0.12 for the planted "more sales, less pay" sheet and its clean copy. They are numeric values, except 6,701.93 and 10,052.89. The AI-built sheet's own formulas give 6,701.925706 and 10,052.888559, so those two figures are those values rounded to the cent and match to the cent only (Requirement 18, criterion 19). How the Rules_Panel writes a value follows the number format of its cell. The source sheets exist, but the bundled copies are not built yet, so their cell addresses are not fixed.

## Glossary

Terms of spec 1 are used with the meaning given in its glossary. The ones this spec relies on are listed first.

- **Coldspot_App**: The browser application of spec 1.
- **Workbook_Model**: Plain, serializable data describing every sheet of a loaded workbook, as in spec 1.
- **Formula_Engine**: The wrapper around the formula engine that loads a Workbook_Model and offers the Scenario_Run, as in spec 1.
- **Engine_Worker**: The Web Worker in which the Formula_Engine runs, as in spec 1.
- **Scenario_Run**: The single call of the Formula_Engine that takes a list of Input_Assignments and a list of Output_Cells, recomputes the workbook and returns one Cell_Result per Output_Cell. It restores every changed cell on completion (spec 1 criterion 7.2), returns equal Cell_Results for the same request twice (7.3), and returns the load-time Cell_Results for an empty list of Input_Assignments (7.5).
- **Input_Assignment**: A triple of sheet name, cell address and new value (number, text, boolean or empty) for a cell that holds a constant in the loaded workbook. A number is finite. A Scenario_Run carries at most one Input_Assignment for each cell.
- **Output_Cell**: A sheet name and cell address whose value a Scenario_Run returns. An Output_Cell that holds a constant returns its value, and a cell listed as both an input and an output returns the assigned value (spec 1 criterion 7.7).
- **Cell_Result**: The value reported for one Output_Cell: a value (number, text, boolean or empty), an error value with its code, or a cannot-test result that lists the reason of every Cannot_Test_Mark of the cell in the order of spec 1 Requirement 9, criterion 2. A cannot-test result is distinct from every value and every error value (spec 1 criterion 9.5).
- **Scenario_Rejection**: The single error with which the Formula_Engine rejects a Scenario_Run, with the reasons of spec 1 criteria 8.1 to 8.10: unknown sheet, invalid address, formula cell, invalid value, duplicate assignment, empty cell, non-finite number, and no workbook loaded.
- **Cannot_Test_Mark**: A finding attached to a cell that the Formula_Engine cannot evaluate or cannot test reliably, as in spec 1. A cell that depends on a marked cell is itself marked (spec 1 criterion 9.3).
- **Lookup_Warning**: A finding attached to a cell whose formula uses an approximate lookup over a range that is not sorted as that lookup needs, as in spec 1.
- **Finding**: A Cannot_Test_Mark, Lookup_Warning, error-value finding, circular-reference finding, Name_Conflict_Finding or Out_Of_Scope_Notice, as in spec 1.
- **Findings_Panel**: The part of the Coldspot_App that lists every Finding for the loaded workbook, as in spec 1.
- **Sample_Workbook**: An .xlsx file bundled in the repository and listed in the Coldspot_App, built from invented data, as in spec 1. Each has a manifest id.
- **Workbook_Data**: The cell values, formula text, file content and file name of a workbook the user supplies, and any text copied or derived from them, as in spec 1. For this spec, rule parameters, cell addresses, Cell_Number_Formats, expected values, actual values and Breaking_Inputs are Workbook_Data.
- **Empty_Cell**: A cell for which the loaded workbook holds no constant value and no formula, as in spec 1.
- **Rule**: A check of one kind (Unchanged_Rule, Direction_Rule, Bounds_Rule or Totals_Rule) together with its Rule_Binding.
- **Unchanged_Rule**: A Rule stating that a change that should not matter leaves the Watched_Cell the same. It has one of two Change_Patterns: the Resort_Pattern or the Offsetting_Pair_Pattern.
- **Resort_Pattern**: The Change_Pattern of an Unchanged_Rule in which the rows of a Sort_Block are permuted.
- **Offsetting_Pair_Pattern**: The Change_Pattern of an Unchanged_Rule in which a refund and the same rebooking occur in one period, bound to a Base_Cell, a Refund_Cell and a Rebooking_Cell.
- **Direction_Rule**: A Rule stating that the Watched_Cell never goes down when one Input_Cell goes up.
- **Bounds_Rule**: A Rule stating that the Watched_Cell stays between a lower value and an upper value, inclusive, while one or more Input_Cells vary.
- **Totals_Rule**: A Rule stating that a Total_Cell equals the sum of its Row_Cells while one or more Input_Cells vary.
- **Rule_Binding**: The set of parameters that ties a Rule to the loaded workbook: its cells, its Probe_Ranges and its bounds.
- **Rule_Cell_Order**: The order of the Input_Cells of a Rule. For a Resort_Pattern it is the cells of the Sort_Block row by row, left to right within a row. For an Offsetting_Pair_Pattern it is Base_Cell, Refund_Cell, Rebooking_Cell. For the other kinds it is the order in which the user listed the cells, with a range expanded row by row, left to right within a row.
- **Cell_Label**: The text that names a cell: the sheet name as written in the Workbook_Model, an exclamation mark, and the cell address in upper case without dollar signs, for example Sheet1!E12. A sheet name that contains a character other than a letter, a digit or an underscore is written between single quotes, with an apostrophe inside the name doubled.
- **Watched_Cell**: The output cell of a Direction_Rule, Bounds_Rule or Unchanged_Rule whose Cell_Result the Rule compares.
- **Total_Cell**: The Watched_Cell of a Totals_Rule.
- **Row_Cell**: A cell of a Totals_Rule whose value is summed. The Total_Cell and the Row_Cells are all watched.
- **Input_Cell**: A cell that a check changes through an Input_Assignment.
- **Sort_Block**: A rectangular range of constants on one sheet, at least two rows tall, whose rows the Resort_Pattern permutes as whole rows.
- **Base_Cell**: The Input_Cell of an Offsetting_Pair_Pattern that holds the base amount of the period.
- **Refund_Cell**: The Input_Cell of an Offsetting_Pair_Pattern that receives the refund as a negative amount.
- **Rebooking_Cell**: The Input_Cell of an Offsetting_Pair_Pattern that receives the rebooking as a positive amount.
- **Probe_Range**: A triple of min, max and resolution for one Input_Cell. Min and max are finite numbers with min not above max, and resolution is a finite number above zero. A Probe_Range is required wherever a Rule_Binding needs one, and no default exists.
- **Resolution_Grid**: For an Input_Cell, the ordered set made of the numbers nearest to the decimal values min + k x resolution for every whole k from 0 while the value is not above max, together with max, the load value of the cell, and zero when min is not above zero and zero is not above max. The load value joins the grid even when it lies outside min to max. For the refund amount R of an Offsetting_Pair_Pattern, the Resolution_Grid is the ordered set made of the same grid points of the refund-amount Probe_Range, together with max and the Load_Derived_Amount when it exists, and no cell's load value ever joins it. The Load_Derived_Amount joins that grid even when it lies outside min to max, and a member equal to 0 is left out, because R is above 0. Two members are adjacent when no other member lies between them. When the resolution is finer than the spacing of doubles at the magnitude of the range (for example min 2^53, max 2^53 + 2, resolution 1), two series points are the same double, and the grid can then hold one value at two neighbouring positions. Two such positions count as adjacent.
- **Load_Derived_Amount**: The refund amount that the load values of the Refund_Cell and the Rebooking_Cell already represent, which is the load value of the Rebooking_Cell when that value is above 0 and the load value of the Refund_Cell equals its negation. It does not exist otherwise.
- **Probe**: One scenario tried for a Rule, made of one Scenario_Run. For the Offsetting_Pair_Pattern a Probe is a changed run, and it needs the run of the Reference_Scenario for its base value X. That Reference run is sent once for each X and reused for every refund amount R at that X.
- **Baseline_Run**: The first Scenario_Run of a Rule's check, with an empty list of Input_Assignments, listing the Rule's watched cells.
- **Reference_Scenario**: The scenario against which an Unchanged_Rule compares. For the Resort_Pattern it is the load values. For the Offsetting_Pair_Pattern it is the scenario with the base value X and a refund and rebooking of 0.
- **Reference**: The Cell_Result of the Watched_Cell in the Reference_Scenario, the value with which an Unchanged_Rule compares the Cell_Result of the Watched_Cell in the changed scenario.
- **Probe_Budget**: The most Scenario_Runs that one Rule's check sends for its Probes and, for the Offsetting_Pair_Pattern, for the runs of the Reference_Scenario that Requirement 7, criterion 9 sends, not counting the Baseline_Run and not counting the Scenario_Runs of the Narrowing_Procedure of Requirements 10 and 11. It is 2,000 for each Rule, and a Rule with fewer distinct scenarios sends fewer (Requirement 7, criterion 2). The Probe_Budget is a fixed value of the Coldspot_App that the user cannot set. The criteria that name a Probe_Budget of 0 apply when a build or a test sets the value to 0.
- **Narrowing_Cap**: The most Scenario_Runs that one Rule's Narrowing_Procedure sends under Requirement 10 or Requirement 11. It equals the Probe_Budget.
- **Narrowing_Procedure**: The steps of Requirements 10 and 11 that reduce a breaking scenario toward its smallest form, within the Narrowing_Cap.
- **Scenarios_Tried**: The number of Scenario_Runs that a Rule's check sent, the Baseline_Run included and the Scenario_Runs of the Narrowing_Procedure not included. It counts Scenario_Runs sent, so a Reference run that is reused for several refund amounts counts once.
- **Equality_Tolerance**: The largest absolute difference at which two numbers count as equal. It is 0.000001.
- **Breaking_Input**: The input cells and values of the scenario that breaks a Rule, as Requirements 10 and 11 define it.
- **Breaking_Pair**: For a Direction_Rule, two members of the Resolution_Grid of the Input_Cell that were run, a lower value and a higher value, with all other cells at their load values, such that the output at the higher value is below the output at the lower value by more than the Equality_Tolerance. A Breaking_Pair whose two values are adjacent members of the Resolution_Grid is the narrowed form that the Narrowing_Procedure of Requirement 10 aims for.
- **Smallness_Order**: The order, defined in Requirement 11, in which the search prefers one breaking scenario to another.
- **Rule_Status**: One of Holds, Broken, Can't_Test (shown as the label "Can't test") and Not_Run.
- **Rule_Result**: The Rule_Status of a Rule after a check together with its Scenarios_Tried and, for a Broken Rule, its Breaking_Input, expected value and actual value, and the Not_Narrowed_Note where Requirement 10, criterion 3 or 11, or Requirement 11, criterion 10 or 11, requires it.
- **Not checked yet**: The state of a Rule that has no Rule_Result and no Rule_Status. A Rule is in this state before the first Check and after it is changed or removed and added again.
- **Not_Narrowed_Note**: The plain-words sentence, shown with a Breaking_Input, that says the Breaking_Input was not narrowed as far as the Narrowing_Procedure goes. It has three exact forms. When the Probe_Budget is 0 it reads "No narrowing was performed." When the Narrowing_Cap runs out before the Narrowing_Procedure finishes it reads "Narrowing stopped before it finished. The limit on narrowing scenarios was used up." For a Direction_Rule whose Breaking_Pair cannot be narrowed to adjacent members of the Resolution_Grid it reads "The pair was not narrowed to neighbouring values." The first form says that no Narrowing_Procedure ran. The second says that the Narrowing_Procedure began and stopped early.
- **Rule_Sentence**: The plain-words sentence of a Rule, built as Requirement 2 states.
- **Check**: One run of every Rule of the loaded workbook, started by the user pressing the "Check rules" button.
- **Rules_Panel**: The part of the Coldspot_App that lists the Rules of the loaded workbook, starts a Check and shows the Rule_Results. It is separate from the Findings_Panel.
- **Cell_Number_Format**: The number format that the workbook stores for a cell, as format code text. A cell with no number format, or with the General format, has none.
- **Plain_Number**: A number written by the rules of Requirement 2, criteria 9 to 11: grouped in thousands, with two to six decimals, and with no prefix and no suffix.
- **Display_Number**: A number written in the Cell_Number_Format of the cell it belongs to, or as a Plain_Number when that cell has none or when the Coldspot_App cannot apply the format. The guided-check-ui spec adds a display-only money flag that writes the figures of a flagged Rule as dollars and cents instead (guided-check-ui Requirement 11, IAC-627).
- **Bundled_Rule**: A Rule shipped inside the Coldspot_App's own bundle and tied to the manifest id of one Sample_Workbook.
- **Expected_Status**: The Rule_Status that a Bundled_Rule carries so that tests can assert it. It is not shown to the user and does not influence any result.
- **Source_Plan**: The public commission plan that the AI-built commission sheet and the correct commission sheet follow, as docs/research.md section 3 names it: Exhibit 10.7, "2008 Sales Commission Plan" (document type EX-10.7), filed on 2008-05-09 with a Form 10-Q (accession number 0001193125-08-109389), and read on 2026-11-13 from sec.gov.
- **Sample_Role**: The role of a Sample_Workbook, either clean or mistaken. A clean Sample_Workbook has no Sample_Mistake. A mistaken Sample_Workbook has one.
- **Sample_Mistake**: An error in the formulas of a mistaken Sample_Workbook, of one of two kinds. A planted Sample_Mistake is placed on purpose, as in the "more sales, less pay" sheet. A found Sample_Mistake is made by the AI assistant that built the sheet, as in the AI-built commission sheet. The cell whose formula holds it is the mistaken cell.
- **Hidden_Mistake**: A Sample_Mistake that leaves every watched cell of its Bundled_Rule at the value of the clean copy when no Input_Assignment is made.
- **Gate**: The project gate script `local-ci/gate.sh` and its `check_app` check, as in spec 1.
- **Browser_Rule_Test**: A test of this feature that needs a real browser to run and is therefore not part of the Gate run.

## Requirements

### Requirement 1: Rule kinds and their parameters

**User Story:** As a spreadsheet owner, I want a small set of rule kinds with clear parameters, so that I can state what must stay true without writing code.

#### Acceptance Criteria

1. THE Coldspot_App SHALL offer exactly four kinds of Rule: Unchanged_Rule, Direction_Rule, Bounds_Rule and Totals_Rule.
2. THE Unchanged_Rule SHALL have exactly two Change_Patterns: the Resort_Pattern and the Offsetting_Pair_Pattern.
3. THE Rule_Binding of an Unchanged_Rule with the Resort_Pattern SHALL consist of one Watched_Cell and one Sort_Block.
4. THE Rule_Binding of an Unchanged_Rule with the Offsetting_Pair_Pattern SHALL consist of one Watched_Cell, one Base_Cell with its Probe_Range, one Refund_Cell, one Rebooking_Cell, and one Probe_Range for the refund amount R, whose min is not below 0.
5. THE Rule_Binding of a Direction_Rule SHALL consist of one Input_Cell with its Probe_Range and one Watched_Cell.
6. THE Rule_Binding of a Bounds_Rule SHALL consist of one Watched_Cell, a lower value, an upper value, and a list of one or more Input_Cells, each with its own Probe_Range.
7. THE Rule_Binding of a Totals_Rule SHALL consist of one Total_Cell, a list of one or more Row_Cells, and a list of one or more Input_Cells, each with its own Probe_Range.
8. THE Coldspot_App SHALL require a Probe_Range wherever a Rule_Binding needs one and SHALL offer no default Probe_Range, so that WHEN a Rule_Binding needs a Probe_Range and the user has not given one, THE Coldspot_App SHALL reject the binding as Requirement 4 states.

### Requirement 2: Rule sentences and number display

**User Story:** As a spreadsheet owner, I want every rule written as a plain sentence with the real cell names and numbers, so that I can read what is being checked.

#### Acceptance Criteria

1. THE Coldspot_App SHALL build each Rule_Sentence from the fixed template of its kind and the Rule_Binding, with no text supplied by a model and no free text from the user.
2. THE Rule_Sentence of an Unchanged_Rule with the Resort_Pattern SHALL read "{Watched_Cell} should stay the same when the rows of {Sort_Block} are re-sorted." where the Sort_Block is written as the Cell_Label of its first corner, a colon, and the address of its second corner without a sheet name, for example Sheet1!A2:C20.
3. THE Rule_Sentence of an Unchanged_Rule with the Offsetting_Pair_Pattern SHALL read "{Watched_Cell} should stay the same when {Refund_Cell} refunds an amount and {Rebooking_Cell} rebooks the same amount, with {Base_Cell} as the base."
4. THE Rule_Sentence of a Direction_Rule SHALL read "{Watched_Cell} should never go down when {Input_Cell} goes up." For example, "Sheet1!E12 should never go down when Sheet1!B2 goes up."
5. THE Rule_Sentence of a Bounds_Rule SHALL read "{Watched_Cell} should stay between {lower} and {upper}, inclusive, when {Input_Cells} change." with the lower and upper values written as Display_Numbers in the Cell_Number_Format of the Watched_Cell.
6. THE Rule_Sentence of a Totals_Rule SHALL read "{Total_Cell} should equal the sum of {Row_Cells} when {Input_Cells} change."
7. WHERE a template names a list of cells, THE Coldspot_App SHALL write each cell as a Cell_Label in the Rule_Cell_Order and join the list as "A", "A and B" or "A, B and C".
8. FOR ALL Rules, the Rule_Sentence SHALL equal the template of the Rule's kind filled with the Rule's parameters, and building the sentence twice from the same Rule SHALL give the same text (property).
9. THE Coldspot_App SHALL write a finite number as a Plain_Number: the absolute value rounded to the nearest value at six decimals with ties away from zero, grouped in thousands with commas, with a period before the decimals, with at least two decimals, and with trailing zeros beyond the second decimal removed.
10. THE Coldspot_App SHALL write a Plain_Number whose rounded value is not zero with a hyphen-minus before the digits, for example -5,000,000.00, and SHALL write a Plain_Number whose rounded value is zero as 0.00 with no sign.
11. THE Coldspot_App SHALL write a Plain_Number with no prefix and no suffix. For example, 10052.89 reads 10,052.89, 2.5 reads 2.50, 0.1234567 reads 0.123457, and 1.2300004 reads 1.23.
12. THE Coldspot_App SHALL write a text value as it is, a boolean as TRUE or FALSE, an empty value as the word "empty", and an error value as its code, and SHALL apply a Cell_Number_Format to numbers only.
13. THE Coldspot_App SHALL compare numbers at full precision and use the Display_Number for display only, so that rounding and formatting for display change no comparison.
14. THE Coldspot_App SHALL take the Cell_Number_Format of a cell from the workbook only, and SHALL treat a cell with no number format, or with the General format, as a cell with none.
15. THE Coldspot_App SHALL write each value of a Breaking_Input as a Display_Number in the Cell_Number_Format of its own Input_Cell.
16. THE Coldspot_App SHALL write the expected value and the actual value of a Rule_Result as Display_Numbers in the Cell_Number_Format of the Watched_Cell, which is the Total_Cell for a Totals_Rule, and SHALL write a sum of Row_Cells in the Cell_Number_Format of the Total_Cell.
17. THE Coldspot_App SHALL write the refund amount R, where it is shown as an amount in its own right and not as the value of a cell, as a Display_Number in the Cell_Number_Format of the Refund_Cell.
18. IF the Coldspot_App cannot apply the Cell_Number_Format of a cell to a number, THEN THE Coldspot_App SHALL write that number as a Plain_Number.

### Requirement 3: Rules for the loaded workbook

**User Story:** As a spreadsheet owner, I want to add, change and remove rules for the workbook I have open, so that I can say what matters for my sheet.

#### Acceptance Criteria

1. WHEN a workbook is loaded, THE Rules_Panel SHALL let the user add a Rule by choosing a kind and supplying the parameters of that kind.
2. THE Rules_Panel SHALL let the user change the parameters of a Rule and remove a Rule, both for rules the user added and for Bundled_Rules.
3. THE Coldspot_App SHALL keep Rules in memory for the loaded workbook only, and SHALL write no Rule to browser storage, to a file, to a server or to any other place outside the page.
4. WHEN a new workbook is loaded and replaces the loaded workbook, THE Coldspot_App SHALL discard every Rule and every Rule_Result of the previous workbook, as spec 1 criterion 1.5 replaces its Findings. The guided-check-ui spec changes this for the recheck row only (guided-check-ui Requirement 12, criterion 8).
5. WHEN a Sample_Workbook is loaded, THE Coldspot_App SHALL start the Rules of that workbook with its Bundled_Rules as Requirement 5 states, and WHEN a user-supplied file is loaded, THE Coldspot_App SHALL start with no Rule.
6. IF an opened file is rejected or loads only in part (spec 1 criteria 3.8, 3.9 and 1.6), THEN THE Coldspot_App SHALL keep the Rules and Rule_Results of the loaded workbook unchanged.
7. IF the Engine_Worker fails or gives no answer in 10 seconds and the Coldspot_App discards the loaded workbook (spec 1 criteria 13.1, 13.3 and 13.6), THEN THE Coldspot_App SHALL discard every Rule and every Rule_Result of that workbook.
8. WHILE no workbook is loaded, THE Rules_Panel SHALL offer no way to add a Rule.
9. WHEN the user changes or removes a Rule after a Rule_Result has been shown for it, THE Rules_Panel SHALL remove that Rule_Result and show the Rule as not checked yet, with no Rule_Status.
10. THE Rules_Panel SHALL list the Rules in the order in which they were added, with the Bundled_Rules of a Sample_Workbook first in their bundled order.
11. WHILE a Rule has no Rule_Result, THE Rules_Panel SHALL show the Rule as not checked yet, with no Rule_Status.

### Requirement 4: Validate a binding before probing

**User Story:** As a spreadsheet owner, I want a plain-words message when a rule does not fit my workbook, so that I can fix it instead of getting a wrong result.

#### Acceptance Criteria

1. IF a Rule_Binding names a sheet that the loaded workbook does not contain, where the sheet names are compared as spec 1 criterion 8.1 compares them, THEN THE Coldspot_App SHALL reject the binding with the reason unknown sheet, naming the sheet.
2. IF a cell of a Rule_Binding is not written as exactly one cell in the A1 form of spec 1 criterion 8.2, THEN THE Coldspot_App SHALL reject the binding with the reason invalid address, naming the address.
3. WHERE a Rule_Binding takes a list of cells (the Input_Cells of a Bounds_Rule, the Row_Cells of a Totals_Rule, the Input_Cells of a Totals_Rule) or a Sort_Block, THE Coldspot_App SHALL accept a rectangular range written as two valid cell addresses on one sheet joined by a colon, with the first corner not below and not to the right of the second, and SHALL expand the range in the Rule_Cell_Order.
4. IF a range is written where no list of cells is accepted, or a range has its first corner below or to the right of its second corner, THEN THE Coldspot_App SHALL reject the binding with the reason invalid address, naming the text.
5. IF a list of cells or a Sort_Block expands to more than 1,000 cells, THEN THE Coldspot_App SHALL reject the binding with the reason too many cells, stating the count and the limit of 1,000.
6. IF an Input_Cell holds a formula in the loaded workbook, THEN THE Coldspot_App SHALL reject the binding with the reason formula cell, naming the cell, and IF an Input_Cell is an Empty_Cell, THEN THE Coldspot_App SHALL reject the binding with the reason empty cell, naming the cell. A cell that a dynamic array formula spills into, with no cell of its own in the Workbook_Model and outside every array formula range, is an Empty_Cell here and is rejected with the reason empty cell, not formula cell.
7. IF an Input_Cell holds a constant that is not a number, in a binding other than a Sort_Block, THEN THE Coldspot_App SHALL reject the binding with the reason not a number, naming the cell and the type of the constant.
8. IF a cell of a Sort_Block holds a formula, is an Empty_Cell, or holds an error constant, THEN THE Coldspot_App SHALL reject the binding with the reason formula cell, empty cell or not a usable constant respectively, naming the cell, and the Sort_Block SHALL accept constants of the types number, text and boolean (Drafting assumption 1). A Sort_Block cell that a dynamic array formula spills into, with no cell of its own in the Workbook_Model and outside every array formula range, is an Empty_Cell here and is rejected with the reason empty cell, not formula cell.
9. IF a Sort_Block has fewer than two rows, THEN THE Coldspot_App SHALL reject the binding with the reason too few rows.
10. IF the same cell appears more than once among the Input_Cells of a Rule_Binding, or more than once among the Row_Cells, THEN THE Coldspot_App SHALL reject the binding with the reason duplicate cell, naming the cell.
11. IF a Watched_Cell, a Total_Cell or a Row_Cell is also an Input_Cell of the same Rule, or the Total_Cell is also a Row_Cell, THEN THE Coldspot_App SHALL reject the binding with the reason cell used twice, naming the cell.
12. IF the lower value of a Bounds_Rule is above its upper value, THEN THE Coldspot_App SHALL reject the binding with the reason lower above upper.
13. IF the min of a Probe_Range is above its max, or its resolution is not above zero, or the min of the refund-amount Probe_Range of an Offsetting_Pair_Pattern is below 0, THEN THE Coldspot_App SHALL reject the binding with the reason min above max, resolution not positive or negative refund amount respectively, naming the cell the Probe_Range belongs to.
14. IF a number of a Rule_Binding (a lower value, an upper value, a min, a max or a resolution) is NaN, Infinity or -Infinity, THEN THE Coldspot_App SHALL reject the binding with the reason non-finite number, as spec 1 criterion 8.9 names it.
15. IF a Rule_Binding needs a Probe_Range and has none, THEN THE Coldspot_App SHALL reject the binding with the reason probe range missing, naming the cell.
16. WHEN a Rule_Binding fails one or more checks, THE Coldspot_App SHALL check the whole binding, list each invalid item once with every reason that applies to it, in the order of the Rule's parameters, and give the Rule the status Not_Run with that list in plain words.
17. WHILE a Rule has a rejected binding, THE Coldspot_App SHALL send no Scenario_Run for that Rule, and the Rule SHALL NOT have the status Holds.
18. IF a Scenario_Run of a Rule's check returns a Scenario_Rejection, including one for the Baseline_Run, THEN THE Coldspot_App SHALL give the Rule the status Not_Run, SHALL show the reasons of the Scenario_Rejection in plain words, and SHALL show no break and no Holds for that Rule. This Not_Run ranks as Requirement 12, criterion 14 states.
19. WHEN a Check reaches a Rule, THE Coldspot_App SHALL validate the binding of that Rule under criteria 1 to 15 as the first step of the check of that Rule, before the Baseline_Run.

### Requirement 5: Bundled rules for the sample workbooks

**User Story:** As a first-time visitor, I want a sample workbook to come with its rules, so that I can see a check work without writing a rule.

#### Acceptance Criteria

1. THE Coldspot_App SHALL ship each Bundled_Rule inside its own bundle, with the manifest id of its Sample_Workbook, the parameters of its kind and its Expected_Status.
2. WHEN a Sample_Workbook has loaded as spec 1 Requirement 2 states, THE Coldspot_App SHALL add the Bundled_Rules whose manifest id equals the id of that Sample_Workbook, in their bundled order, to the Rules of the loaded workbook.
3. WHEN the Coldspot_App loads Bundled_Rules, THE Coldspot_App SHALL send no network request beyond the request that spec 1 criterion 16.3 allows for the Sample_Workbook itself.
4. WHEN the user opens a user-supplied file, THE Coldspot_App SHALL add no Bundled_Rule, including when the file has the same bytes as a Sample_Workbook.
5. THE Coldspot_App SHALL treat a Bundled_Rule exactly like a Rule the user added: the same binding validation, the same Check, the same display, and the same change and remove actions.
6. THE Coldspot_App SHALL NOT use the Expected_Status of a Bundled_Rule to compute or to display any Rule_Result.
7. FOR ALL Bundled_Rules, the binding of the Bundled_Rule against its own Sample_Workbook SHALL pass the validation of Requirement 4.
8. THE Coldspot_App SHALL identify the loaded Sample_Workbook by its manifest id, which the spec 1 summary does not show (Open Point 1).

### Requirement 6: Starting a check

**User Story:** As a spreadsheet owner, I want to start a check when I am ready, so that nothing runs without my asking.

#### Acceptance Criteria

1. WHILE a workbook is loaded, at least one Rule exists and no Check is running, THE Rules_Panel SHALL offer a "Check rules" button.
2. WHILE no Rule exists, THE Rules_Panel SHALL show that there are no rules to check and SHALL offer no "Check rules" button.
3. WHEN the user starts a Check, THE Coldspot_App SHALL check every Rule of the loaded workbook, one after another in the order of the Rules_Panel, and SHALL give each Rule exactly one Rule_Status.
4. WHEN the user starts a Check, THE Rules_Panel SHALL remove every earlier Rule_Result before the first Scenario_Run is sent.
5. WHILE a Check is running, THE Rules_Panel SHALL show that a Check is running, the number of Rules finished and the number of Rules in the Check.
6. WHILE a Check is running, THE Coldspot_App SHALL give control back to the page at least every 100 ms, so that the page stays responsive to user input.
7. WHILE a Check is running, THE Rules_Panel SHALL accept no second start of a Check.
8. THE Coldspot_App SHALL start a Check only when the user presses the "Check rules" button, and SHALL NOT start a Check when a workbook loads, when a Rule is added or when a Rule is changed. The guided-check-ui spec changes this for the "Run the sample" button only (guided-check-ui Requirement 5, criteria 1 and 2).
9. WHEN a Rule's result is Not_Run, Can't_Test or Broken, THE Coldspot_App SHALL go on to check the next Rule, so that the result of one Rule never stops the check of another.
10. THE Coldspot_App SHALL offer no way to stop a Check that is running (Drafting assumption 11).

### Requirement 7: Generate probes

**User Story:** As a spreadsheet owner, I want Coldspot to try many inputs on its own, so that I find breaks I would not think to test.

#### Acceptance Criteria

1. THE Coldspot_App SHALL send for one Rule at most Probe_Budget Scenario_Runs for Probes and, for the Offsetting_Pair_Pattern, for the runs of the Reference_Scenario that criterion 9 sends, not counting the Baseline_Run and not counting the Scenario_Runs of the Narrowing_Procedure of Requirements 10 and 11.
2. WHERE a Rule has fewer distinct scenarios than the Probe_Budget allows, THE Coldspot_App SHALL try every distinct scenario of the Rule once and no more.
3. THE Coldspot_App SHALL NOT send the same Scenario_Run twice in one Check for one Rule.
4. THE Coldspot_App SHALL derive the seed of a Rule's random choices from the kind and the parameters of the Rule only, and SHALL draw every random choice from a pseudo-random sequence that the seed alone determines, so that the same workbook, Rules and Probe_Budget give the same Probes and the same Rule_Results.
5. THE Coldspot_App SHALL try the required Probes of a Rule first, in the order of criteria 6 to 9, and then Probes drawn from the seeded sequence, and WHEN the Probe_Budget is used up before all required Probes are tried, THE Coldspot_App SHALL stop at the budget in that order, and the Scenarios_Tried SHALL state the number actually sent.
6. FOR a Direction_Rule, THE required Probes SHALL be, in this order: the load value of the Input_Cell (covered by the Baseline_Run and not sent again), the min of the Probe_Range, the max of the Probe_Range, and zero WHEN zero lies in the Probe_Range, with all other cells at their load values. The later Probes SHALL be members of the Resolution_Grid.
7. FOR a Bounds_Rule or a Totals_Rule, THE required Probes SHALL be, in this order: the load values (the Baseline_Run); for each Input_Cell in the Rule_Cell_Order, its min, its max and zero WHEN zero lies in its Probe_Range, with all other cells at load values; every Input_Cell at its min; every Input_Cell at its max. The later Probes SHALL give each Input_Cell a member of its own Resolution_Grid, chosen independently.
8. FOR an Unchanged_Rule with the Resort_Pattern, THE required Probes SHALL be, in this order: the load arrangement (the Baseline_Run), the rows of the Sort_Block in reversed order, the rows in ascending order of the first column, the rows in descending order of the first column, where numbers come before text and text before booleans, text is compared without regard to letter case and equal keys keep their load order, and then seeded random permutations of the rows. THE Coldspot_App SHALL skip any arrangement equal to the load arrangement or to one already tried, and WHEN the Sort_Block has fewer distinct arrangements than the Probe_Budget allows, THE Coldspot_App SHALL try all of them.
9. FOR an Unchanged_Rule with the Offsetting_Pair_Pattern, THE required Probes SHALL be the pairs of a base value X and a refund amount R in this order: X taken in turn from the load value of the Base_Cell, the min of its Probe_Range, its max, and zero WHEN zero lies in its Probe_Range, and for each X, R taken in turn from the Load_Derived_Amount WHEN it exists, the min of the refund-amount Probe_Range WHEN that min is above 0, and its max. THE Coldspot_App SHALL send the run of the Reference_Scenario for an X once, immediately before the first changed run at that X, and SHALL reuse its Cell_Result as the Reference for every R at that X, so that criterion 3 holds. A Reference run counts toward the Probe_Budget and toward the Scenarios_Tried when it is sent. The later Probes SHALL give X a member of the Resolution_Grid of the Base_Cell and R a member of the Resolution_Grid of the refund amount. A Probe with R equal to 0 SHALL NOT be sent.
10. FOR ALL Rules, WHEN a check is run twice on the same workbook, the same Rules and the same Probe_Budget, THE two checks SHALL send the same Scenario_Runs in the same order (property).

### Requirement 8: Run probes through Scenario_Run only

**User Story:** As a spreadsheet owner, I want my workbook to be untouched by a check, so that I can trust what I see afterwards.

#### Acceptance Criteria

1. THE Coldspot_App SHALL send the Baseline_Run of a Rule as one Scenario_Run with an empty list of Input_Assignments and the Rule's watched cells as Output_Cells.
2. THE Coldspot_App SHALL send each Probe of a Rule as one Scenario_Run whose Input_Assignments are numbers or, for the Resort_Pattern, the constants moved between rows, with at most one Input_Assignment for each cell. For the Offsetting_Pair_Pattern the Probe is the changed run, and the run of the Reference_Scenario is sent as criterion 5 states.
3. THE Coldspot_App SHALL read and change the workbook through Scenario_Run only, and no other action of a check SHALL touch the workbook.
4. FOR ALL Checks, the Cell_Result of every cell of the loaded workbook, read through a Scenario_Run with an empty list of Input_Assignments, SHALL be equal before and after the Check (property, following spec 1 criterion 7.2).
5. FOR the Offsetting_Pair_Pattern, THE run of the Reference_Scenario for a base value X SHALL assign X to the Base_Cell and 0 to the Refund_Cell and the Rebooking_Cell, and SHALL be sent once within the check of a Rule, the Narrowing_Procedure included, and its Cell_Result SHALL be reused for every refund amount R at that X. THE changed run SHALL assign X to the Base_Cell, -R to the Refund_Cell and +R to the Rebooking_Cell.
6. FOR the Resort_Pattern, THE changed run SHALL assign to each cell of the Sort_Block the load value of the cell that holds the same position in the permuted arrangement, and THE Coldspot_App SHALL leave every formula cell where it is.

### Requirement 9: Compare values

**User Story:** As a spreadsheet owner, I want clear rules for when two results count as the same, so that rounding noise does not raise a false alarm.

#### Acceptance Criteria

1. THE Coldspot_App SHALL treat two numbers as equal WHEN they differ by no more than the Equality_Tolerance, as an absolute difference.
2. THE Coldspot_App SHALL compare two text values or two boolean values exactly, with letter case counted, and SHALL treat values of different types and an empty value against a non-empty value as different, and two empty values as equal.
3. THE Coldspot_App SHALL treat two error values as equal WHEN their codes are equal.
4. IF the Cell_Result of a watched cell is a cannot-test result, THEN THE Coldspot_App SHALL NOT use it as a value in any comparison, and Requirement 12 SHALL apply.
5. FOR a Direction_Rule, WHEN two probed values of the Input_Cell are adjacent in ascending order, THE Coldspot_App SHALL say that the pair of values (lower, higher) is a Breaking_Pair WHEN the output at the higher value is below the output at the lower value by more than the Equality_Tolerance.
6. FOR a Bounds_Rule, THE Coldspot_App SHALL say that a scenario breaks the Rule WHEN the output is below the lower value by more than the Equality_Tolerance or above the upper value by more than the Equality_Tolerance.
7. FOR a Totals_Rule, THE Coldspot_App SHALL compute the sum of the values of the Row_Cells in the order of the Rule, counting an empty value as 0, and SHALL say that a scenario breaks the Rule WHEN the value of the Total_Cell differs from that sum by more than the Equality_Tolerance.
8. FOR an Unchanged_Rule, THE Coldspot_App SHALL say that a scenario breaks the Rule WHEN the output of the changed scenario is not equal, under criteria 1 to 3, to the Reference.
9. IF the value of a watched cell in a scenario of a Direction_Rule, Bounds_Rule or Totals_Rule is an error value, THEN THE Coldspot_App SHALL say that the scenario breaks the Rule and SHALL use the error code as the actual value. An Unchanged_Rule follows criteria 3 and 8 instead, so that an error value in the changed scenario breaks the Rule except WHEN the Reference is an error value with the same code.
10. IF the value of a watched cell in a scenario of a Direction_Rule, Bounds_Rule or Totals_Rule is not a number and not an error value (text, a boolean or empty, where for a Row_Cell an empty value counts as 0 under criterion 7), THEN THE Coldspot_App SHALL say that the scenario breaks the Rule and SHALL use that value as the actual value (Drafting assumption 2).

### Requirement 10: Smallest breaking input for a Direction rule

**User Story:** As a spreadsheet owner, I want the exact input value where an output starts to fall, so that I can find the formula that is wrong.

#### Acceptance Criteria

1. WHEN the probed values of a Direction_Rule contain a Breaking_Pair under Requirement 9, criterion 5, THE Coldspot_App SHALL take, among the Breaking_Pairs of probed values, the Breaking_Pair with the lowest higher value and apply the Narrowing_Procedure of criterion 2 to it.
2. THE Narrowing_Procedure for a Direction_Rule SHALL reduce a Breaking_Pair (a, b) on the Resolution_Grid as follows: choose the member of the Resolution_Grid nearest the middle by position between a and b, run the scenarios that the choice needs, replace b by the middle member WHEN (a, middle) is a Breaking_Pair, otherwise replace a by the middle member WHEN (middle, b) is a Breaking_Pair, and repeat until a and b are adjacent members of the Resolution_Grid. THE Coldspot_App SHALL make no assumption that the output rises and falls only once.
3. IF neither (a, middle) nor (middle, b) is a Breaking_Pair, THEN THE Coldspot_App SHALL stop the Narrowing_Procedure, SHALL report the narrowest Breaking_Pair already known, and SHALL show the Not_Narrowed_Note "The pair was not narrowed to neighbouring values."
4. THE Coldspot_App SHALL report the higher value of the final Breaking_Pair as the raised value, which is the Breaking_Input, and SHALL show the lower value as "from".
5. THE Coldspot_App SHALL send at most Narrowing_Cap Scenario_Runs for the Narrowing_Procedure of a Direction_Rule.
6. IF a Direction_Rule breaks because a probed scenario gives an error value or a value that is not a number under Requirement 9, criteria 9 and 10, THEN THE Coldspot_App SHALL apply the Narrowing_Procedure of Requirement 11 to the break and SHALL show no "from" value.
7. FOR ALL Direction_Rules that are Broken by a Breaking_Pair, the reported raised value and the reported "from" value SHALL be adjacent members of the Resolution_Grid, unless criterion 3 or criterion 11 applies (property).
8. FOR ALL Direction_Rules that are Broken by a Breaking_Pair, WHEN the Coldspot_App re-runs the reported "from" value and the raised value as Scenario_Runs, the output at the raised value SHALL be below the output at the "from" value by more than the Equality_Tolerance (property).
9. WHEN both (a, middle) and (middle, b) are Breaking_Pairs in one step of the Narrowing_Procedure of criterion 2, THE Coldspot_App SHALL keep (a, middle) and discard (middle, b), so that the order stated in criterion 2 decides the choice and the fact that (middle, b) is also a Breaking_Pair has no effect on it.
10. THE Coldspot_App SHALL report as the Breaking_Input the Breaking_Pair that the Narrowing_Procedure of criteria 1, 2 and 9 reaches, which lies inside the Breaking_Pair chosen under criterion 1, and SHALL NOT describe that Breaking_Pair as the lowest Breaking_Pair overall, so that the result says only that the search reached this Breaking_Pair and is not a proof that no Breaking_Pair with a lower raised value exists (see the sentence of Requirement 13, criterion 10). WHERE a sheet has exactly one Breaking_Pair among the adjacent members of the Resolution_Grid, as the planted sample does (Requirement 18, criterion 16), that fact is a property of the sheet that tests assert, and the Narrowing_Procedure SHALL NOT use it.
11. IF the Narrowing_Cap runs out before the Narrowing_Procedure of criterion 2 finishes, THEN THE Coldspot_App SHALL stop the Narrowing_Procedure, SHALL report the narrowest Breaking_Pair already known as the Breaking_Input with its "from" value, and SHALL show the Not_Narrowed_Note "Narrowing stopped before it finished. The limit on narrowing scenarios was used up." This wording differs from the wording for a Probe_Budget of 0, which says that no narrowing was performed (Requirement 11, criterion 10).

### Requirement 11: Smallest breaking input for the other kinds

**User Story:** As a spreadsheet owner, I want the simplest scenario that breaks a rule, so that I can see what matters.

#### Acceptance Criteria

1. WHEN a scenario breaks an Unchanged_Rule, a Bounds_Rule or a Totals_Rule, or a Direction_Rule under Requirement 10, criterion 6, THE Coldspot_App SHALL run the Narrowing_Procedure, which searches for a smaller breaking scenario by trying scenarios nearer the values that criterion 3 names, and SHALL keep a smaller scenario WHEN it still breaks the Rule.
2. THE Coldspot_App SHALL order breaking scenarios by the Smallness_Order: first by fewer cells changed from the values that criterion 3 names, then by a smaller total of the absolute distances of the assigned values from those values, then by the earlier cell in the Rule_Cell_Order, comparing the lists of changed cells in that order at the first position where they differ, and then by the scenario tried first.
3. THE Coldspot_App SHALL take the load values as the values that criteria 1 and 2 measure against, except for the Offsetting_Pair_Pattern, where those values are the values of the Reference_Scenario of the base value X.
4. THE Coldspot_App SHALL count the distance of a text or boolean value from its load value as 0 WHEN the two are equal and as 1 otherwise.
5. FOR the Offsetting_Pair_Pattern, THE Coldspot_App SHALL order breaking scenarios first by the refund amount R, smaller first, then by the absolute distance of the base value X from the load value of the Base_Cell, and then by the scenario tried first, and SHALL report the Base_Cell, the Refund_Cell and the Rebooking_Cell with the values X, -R and +R as the Breaking_Input.
6. THE Coldspot_App SHALL send at most Narrowing_Cap Scenario_Runs for the Narrowing_Procedure of a Rule under this requirement.
7. THE Coldspot_App SHALL state in the result that the Breaking_Input is the smallest that the search found within the scenarios and the range tried, and that this is not a proof that nothing smaller breaks.
8. FOR ALL Rules that are Broken under this requirement, WHEN the Coldspot_App re-runs the reported Breaking_Input as Scenario_Runs, the scenario SHALL break the Rule under Requirement 9 and the reported actual value SHALL equal the re-run value (property).
9. FOR ALL Rules that are Broken under this requirement, no scenario that the search tried and that breaks the Rule SHALL be smaller than the reported Breaking_Input under the Smallness_Order (property).
10. IF the Probe_Budget is 0 and a scenario breaks a Rule, THEN THE Coldspot_App SHALL send no Scenario_Run of the Narrowing_Procedure, SHALL report the first breaking scenario found, unchanged, as the Breaking_Input, and SHALL show the Not_Narrowed_Note "No narrowing was performed."
11. IF the Narrowing_Cap is above 0 and runs out before the search of criterion 1 finishes, THEN THE Coldspot_App SHALL stop the Narrowing_Procedure, SHALL report the smallest breaking scenario found so far under the Smallness_Order as the Breaking_Input, and SHALL show the Not_Narrowed_Note "Narrowing stopped before it finished. The limit on narrowing scenarios was used up." This wording differs from the wording of criterion 10, which says that no narrowing was performed. Criterion 9 does not apply to a Rule reported under this criterion.

### Requirement 12: Statuses and cells that cannot be tested

**User Story:** As a spreadsheet owner, I want a rule that touches a cell Coldspot cannot calculate to say so, so that I never read a missing answer as a pass.

#### Acceptance Criteria

1. THE Coldspot_App SHALL give each Rule, after a Check, exactly one Rule_Status: Holds, Broken, Can't_Test or Not_Run.
2. THE Coldspot_App SHALL give a Rule the status Holds only WHEN the binding passed Requirement 4, the Baseline_Run and every Probe in the Rule's budget ran, no scenario broke the Rule, no Cell_Result of a watched cell was a cannot-test result, and no Scenario_Rejection occurred.
3. WHEN the binding passed Requirement 4, at least one scenario broke a Rule, no Cell_Result of a watched cell was a cannot-test result and no Scenario_Rejection occurred, THE Coldspot_App SHALL give the Rule the status Broken.
4. IF the Baseline_Run returns a cannot-test result for any watched cell of a Rule, including any Row_Cell of a Totals_Rule, THEN THE Coldspot_App SHALL give the Rule the status Can't_Test and SHALL send no Probe for that Rule.
5. IF a later Scenario_Run of a Rule returns a cannot-test result for a watched cell, THEN THE Coldspot_App SHALL give the Rule the status Can't_Test, SHALL stop probing that Rule, and SHALL show no break for that Rule.
6. THE status Can't_Test SHALL take precedence over every other status of the same Rule, except that a Rule with the status Not_Run keeps that status (criteria 12 and 14).
7. THE Rules_Panel SHALL display the status Can't_Test as the label "Can't test".
8. WHEN a Rule has the status Can't_Test, THE Rules_Panel SHALL show each cell that cannot be tested as a Cell_Label, in the order Total_Cell or Watched_Cell first and then the Row_Cells in order, and for each such cell SHALL show the reason of every Cannot_Test_Mark of the cell in the order of spec 1 Requirement 9, criterion 2.
9. WHEN a Rule has the status Can't_Test, THE Rules_Panel SHALL state that the Rule was not checked, and SHALL NOT show the Rule as holding or as passed.
10. WHEN a Rule has the status Not_Run, THE Rules_Panel SHALL show the reasons of Requirement 4, criteria 16 and 18 in plain words and SHALL NOT show the Rule as holding.
11. FOR ALL Rules with the status Holds, THE check SHALL have returned no cannot-test result, no Scenario_Rejection and no break for that Rule (property).
12. IF the binding of a Rule fails Requirement 4, THEN THE Coldspot_App SHALL give the Rule the status Not_Run and no other status, including when a scenario appears to break the Rule.
13. THE Coldspot_App SHALL resolve the status of a Rule by this precedence, highest first: Not_Run (for a binding that failed Requirement 4, and for the cases of criterion 14), Can't_Test, Broken, Holds.
14. WHEN a Rule has the status Not_Run because of a Scenario_Rejection of its Baseline_Run or a Scenario_Rejection of a later Probe, THE Coldspot_App SHALL rank that Not_Run exactly as a Not_Run for a binding that failed Requirement 4, so that the order stays Not_Run, Can't_Test, Broken, Holds and that Not_Run outranks any cannot-test result, break or pass that the same Rule's check had found before the rejection.

### Requirement 13: Results for a broken rule

**User Story:** As a spreadsheet owner, I want to see which cell breaks, with which input, and what I got instead of what I expected, so that I can fix it.

#### Acceptance Criteria

1. WHEN a Rule has the status Broken, THE Rules_Panel SHALL show the Rule_Sentence, the cell that breaks, the Breaking_Input, the expected value and the actual value.
2. THE Rules_Panel SHALL show the cell that breaks as a Cell_Label: the Watched_Cell, or the Total_Cell for a Totals_Rule.
3. THE Rules_Panel SHALL show each input cell of the Breaking_Input as a Cell_Label with its value as a Display_Number, in the Rule_Cell_Order, in the form "{Cell_Label} set to {value}", and for a Direction_Rule broken by a Breaking_Pair in the form "{Cell_Label} raised to {raised value} (from {from value})".
4. FOR an Unchanged_Rule, THE expected value SHALL be the Reference and THE actual value SHALL be the output of the changed scenario.
5. FOR a Direction_Rule broken by a Breaking_Pair, THE expected value SHALL be shown as "not below {output at the from value}" and THE actual value SHALL be the output at the raised value.
6. FOR a Direction_Rule broken under Requirement 10, criterion 6, THE expected value SHALL be shown as "a number".
7. FOR a Bounds_Rule, THE expected value SHALL be shown as "between {lower} and {upper}" and THE actual value SHALL be the output of the breaking scenario.
8. FOR a Totals_Rule, THE expected value SHALL be the sum of the Row_Cells in the breaking scenario and THE actual value SHALL be the value of the Total_Cell, and IF a Row_Cell gives an error value or a value that is not a number, THEN THE expected value SHALL be shown as "not calculable because {Cell_Label} gives {value}", naming the first such Row_Cell in the Rule's order.
9. THE Rules_Panel SHALL write each expected and actual value, and each number inside an expected value sentence of criteria 5 and 7, as a Display_Number under Requirement 2, criterion 16, or as Requirement 2, criterion 12 states for other values.
10. THE Rules_Panel SHALL show, below each Broken Rule, the sentence "This is the smallest breaking input Coldspot found among the scenarios and the range it tried. It is not a proof that nothing smaller breaks."
11. WHEN a break is found in the Baseline_Run itself, THE Rules_Panel SHALL show the load values of the Rule's Input_Cells as the Breaking_Input.
12. WHEN the Rule_Result of a Broken Rule carries the Not_Narrowed_Note, THE Rules_Panel SHALL show the Not_Narrowed_Note beside the Breaking_Input in the exact form that applies: "No narrowing was performed." for a Probe_Budget of 0 (Requirement 11, criterion 10), "Narrowing stopped before it finished. The limit on narrowing scenarios was used up." for a Narrowing_Cap that ran out (Requirement 10, criterion 11 and Requirement 11, criterion 11), and "The pair was not narrowed to neighbouring values." for a Breaking_Pair that the Narrowing_Procedure cannot narrow to adjacent members of the Resolution_Grid (Requirement 10, criterion 3).

### Requirement 14: Results for a rule that holds

**User Story:** As a spreadsheet owner, I want a clean result to say exactly what was tried, so that I do not take it for a proof.

#### Acceptance Criteria

1. WHEN a Rule has the status Holds, THE Rules_Panel SHALL show the Rule_Sentence and the sentence "Holds. Coldspot tried {N} scenarios and found no break of this rule. This is a test of those scenarios, not a proof. Other inputs were not tried."
2. THE Rules_Panel SHALL write N in the sentence of criterion 1 as the Scenarios_Tried, written with thousands separators, and SHALL write "scenario" in place of "scenarios" WHEN N is 1. N counts Scenario_Runs sent, so a Reference run that is reused for several refund amounts counts once.
3. THE Rules_Panel SHALL show no Rule_Result of a Rule that holds as a Finding, and SHALL leave the Findings_Panel unchanged.
4. WHEN every Rule of a Check has the status Holds, THE Rules_Panel SHALL show no Rule with the status Broken, Can't_Test or Not_Run, and SHALL raise no flag.

### Requirement 15: Stale results and failures

**User Story:** As a spreadsheet owner, I want only current results on screen, so that an old answer never looks like the answer for the workbook I have open now.

#### Acceptance Criteria

1. WHEN the loaded workbook is replaced while a Check is running, THE Coldspot_App SHALL end the Check, SHALL send no further Scenario_Run of that Check, and SHALL show no Rule_Result of that Check.
2. WHEN the user changes or removes a Rule while a Check is running, THE Coldspot_App SHALL drop every result of that Rule from that Check and SHALL show the Rule as not checked yet, and the Check SHALL go on with the other Rules.
3. THE Coldspot_App SHALL drop a Scenario_Run result that arrives after the Check it belongs to has ended or after its workbook has been replaced, as spec 1 Requirement 13 drops a late result.
4. IF the Engine_Worker fails or gives no answer in 10 seconds during a Check, THEN THE Coldspot_App SHALL end the Check, SHALL discard the loaded workbook and its Findings as spec 1 criteria 13.1, 13.3 and 13.6 state, SHALL discard every Rule and Rule_Result, and SHALL show the failure message of spec 1.
5. IF a Check ends because of an Engine_Worker failure, THEN THE Rules_Panel SHALL show no partial Rule_Result, and in particular no Rule as holding.
6. IF the user opens a file that is rejected or loads only in part while a Check is running, THEN THE Check SHALL go on unchanged, as spec 1 criteria 3.8 and 1.6 keep the loaded workbook.

### Requirement 16: The Rules_Panel is separate from the Findings_Panel

**User Story:** As a spreadsheet owner, I want Findings and rule results kept apart, so that a Holds result never looks like a Finding that passed.

#### Acceptance Criteria

1. THE Coldspot_App SHALL show Rule_Results only in the Rules_Panel and SHALL NOT show any Rule_Result in the Findings_Panel.
2. FOR ALL Checks, the list of Findings of the loaded workbook SHALL be equal before and after the Check (property).
3. WHERE a watched cell of a Rule carries a Lookup_Warning, THE Rules_Panel SHALL show beside the Rule's status a note that names the cell and states the message of the Lookup_Warning, and the Rule's status SHALL stay as the Check gave it (Open Point 5 and Drafting assumption 12).
4. THE Rules_Panel SHALL read Findings only to show the note of criterion 3 and SHALL change no Finding.

### Requirement 17: Keep rule data in the browser, with no model call

**User Story:** As a user with a sensitive sheet, I want rules and their results to stay in my browser, so that nothing about my workbook is sent elsewhere.

#### Acceptance Criteria

1. THE Coldspot_App SHALL keep Rule parameters, cell addresses, Cell_Number_Formats, expected values, actual values and Breaking_Inputs in the page and the Engine_Worker, as Workbook_Data under spec 1 Requirement 16, criterion 1.
2. THE Coldspot_App SHALL send no network request whose URL, headers or body contains Rule parameters, cell addresses, Cell_Number_Formats, expected values, actual values or Breaking_Inputs.
3. THE Coldspot_App SHALL write none of those values to the console or to any log.
4. IF an error occurs while a Rule is validated or checked, THEN THE Coldspot_App SHALL write to the console only an error category and an error code, as spec 1 criterion 16.5 states.
5. THE Coldspot_App SHALL run every kind of Rule, build every Rule_Sentence and load every Bundled_Rule with no model call and no network request of any kind.
6. FOR ALL workbooks and Rules whose sheet names, Cell_Number_Formats, cell values and parameters contain unique marker strings, validating, checking and showing the Rules SHALL produce no network request, console write or log entry that contains a marker string, and no network request other than the loads that spec 1 criterion 16.11 allows (property).
7. THE Coldspot_App SHALL be verified against criteria 1 to 6 by code review and by the request-observing tests of spec 1 criterion 16.11, and a violation SHALL be treated as a defect.

### Requirement 18: Bundled sample workbooks and their acceptance facts

**User Story:** As a first-time visitor, I want samples where Coldspot catches a real-looking mistake and leaves a correct sheet alone, so that I can see what a check finds.

#### Acceptance Criteria

1. THE Coldspot_App SHALL bundle these Sample_Workbooks for this feature, in addition to the samples of spec 1: an AI-built commission sheet (Sample_Role mistaken), a correct commission sheet built from the Source_Plan (clean), a planted "more sales, less pay" sheet (mistaken), and the clean copy of the planted sheet (clean), and SHALL ship exactly these Bundled_Rules: one Offsetting_Pair_Pattern Unchanged_Rule on the pay cell of the AI-built commission sheet; one Offsetting_Pair_Pattern Unchanged_Rule of the same kind and with the same Probe_Ranges on the pay cell and the cells of the correct commission sheet; one Direction_Rule on the planted sheet; and one Direction_Rule on its clean copy. THE Sample_Workbooks `commission-basic` and `findings-tour` of spec 1, and every other Sample_Workbook, SHALL have no Bundled_Rule.
2. THE Coldspot_App SHALL label each of these Sample_Workbooks as invented test material, as spec 1 Requirement 2, criterion 2 requires, SHALL state for the AI-built commission sheet and the correct commission sheet that each is invented test material built on a public plan and is not a real user's sheet, and SHALL label each of those two with the Source_Plan document description and the date it was read, as `docs/decisions.md` asks in its 2026-11-13 entry on source disclaimers. THE planted "more sales, less pay" sheet and its clean copy SHALL use an invented three-tier table.
3. THE Coldspot_App SHALL give each Bundled_Rule an Expected_Status, so that tests can assert it.
4. WHEN a Check is run on a clean Sample_Workbook with every Bundled_Rule, with no Rule added, changed or removed by the user, every Bundled_Rule SHALL have the status Holds, and the Rules_Panel SHALL show no Broken, Can't_Test or Not_Run result.
5. WHEN a Check is run on a mistaken Sample_Workbook, the Bundled_Rule that targets its Sample_Mistake SHALL have the status Broken.
6. WHEN a Check is run on each Sample_Workbook of criterion 1, the Rule_Status of each Bundled_Rule SHALL equal its Expected_Status (tests assert this, and the Coldspot_App makes no use of the Expected_Status).
7. WHEN a Check is run on the AI-built commission sheet, THE Offsetting_Pair_Pattern Rule on its pay cell SHALL have the status Broken, with a Breaking_Input that lists three input cells holding the numbers 10,000,000, -5,000,000 and 5,000,000, with the expected value 6,701.93 and the actual value 10,052.89, each met to the cent as criterion 19 states, and the cell that breaks SHALL be the pay cell. The expected value is the Reference of Requirement 9, criterion 8: the AI-built sheet's own pay on its pay cell when months 1 to 3 are 10,000,000, 0 and 0 (Open Point 4).
8. FOR the AI-built commission sheet, months 1, 2 and 3 SHALL map in order to the Base_Cell, the Refund_Cell and the Rebooking_Cell. THE bundled sheet SHALL load month 1 at 10,000,000 and months 2 and 3 at 0, and its pay cell SHALL be the year-to-date commission at month 3. THE sheet SHALL pay 6,701.93 for months 10,000,000, 0 and 0, because it uses the unrounded rate, and SHALL pay 10,052.89 for 10,000,000, -5,000,000 and 5,000,000, and the plan SHALL pay 6,701.90 for those three inputs at its printed rate. These figures are facts of the invented sample, given by the owner, and the Coldspot_App has not reproduced them. The figures 6,701.93 and 10,052.89 are met to the cent as criterion 19 states. The figures 10,000,000, -5,000,000, 5,000,000 and 6,701.90 are numeric values.
9. WHEN a Check is run on the correct commission sheet built from the Source_Plan with every Bundled_Rule, with no Rule added, changed or removed by the user, every Bundled_Rule SHALL have the status Holds, with no flag.
10. FOR the planted "more sales, less pay" sheet and its clean copy, rep R07 SHALL have one deal of 97,500. WHEN the deal amount rises from 97,500 to 102,500, R07's sales SHALL rise by 5,000 to 102,500, R07's pay on the planted sheet SHALL fall from 8,750.00 to 300.00, and the clean copy SHALL pay 9,300.00 for the same deal amount (Open Point 4).
11. WHEN a Check is run on the planted "more sales, less pay" sheet with every Bundled_Rule, with no Rule added, changed or removed by the user, the Direction_Rule on R07's pay cell SHALL have the status Broken, with the Breaking_Input of the deal amount 100,001 raised from 100,000, the expected value "not below 9,000.00" (the output at the lower value, 9,000.00) and the actual value 0.12, as the Breaking_Pair that the Narrowing_Procedure reaches under Requirement 10, criterion 10.
12. FOR the planted "more sales, less pay" sheet and its clean copy, both copies SHALL pay 9,000.00 at a deal amount of 100,000, and at a deal amount of 100,001 the clean copy SHALL pay 9,000.12 and the planted copy SHALL pay 0.12. These figures are numeric facts of the invented samples, given by the owner, and the Coldspot_App has not reproduced them.
13. WHEN a Check is run on the clean copy of the planted sheet with every Bundled_Rule, with no Rule added, changed or removed by the user, the Direction_Rule on R07's pay cell SHALL have the status Holds and the Rules_Panel SHALL raise no flag.
14. FOR ALL Hidden_Mistakes of the Sample_Workbooks, WHEN no Input_Assignment is made, the Cell_Results of the watched cells of the mistaken Sample_Workbook SHALL equal those of its clean copy under Requirement 9, criteria 1 to 3, the Coldspot_App SHALL raise no Finding for the mistaken cell, and only the probe of the Bundled_Rule SHALL show the break.
15. THE planted Sample_Mistake of the "more sales, less pay" sheet SHALL be a Hidden_Mistake, and this spec states no requirement on whether the found Sample_Mistake of the AI-built commission sheet (the refund and rebooking mistake) is one, because this spec does not state the load pay of the correct commission sheet.
16. FOR the Direction Bundled_Rule on the planted Sample_Workbook, among all pairs of adjacent members of its Resolution_Grid, exactly one pair of values, 100,000 and 100,001, SHALL be a Breaking_Pair, and the Direction Bundled_Rule on its clean copy, under the same Rule and the same Probe_Range as criterion 18 states, SHALL have no Breaking_Pair among the adjacent members of its Resolution_Grid.
17. THE Input_Cell of the Direction Bundled_Rule on the planted Sample_Workbook SHALL be the deal amount of rep R07, a constant, THE Watched_Cell SHALL be R07's pay cell, and THE Probe_Range of that rule SHALL be in the deal amount and SHALL contain both 100,000 and 100,001 as adjacent members of its Resolution_Grid, with no other member of the grid between them, and its min, max and resolution SHALL be left to design (Open Point 7).
18. WHEN the Coldspot_App checks the clean copy of the planted Sample_Workbook, THE Coldspot_App SHALL use the same Rule (the same kind and the same parameters, including the same cell addresses) and the same Probe_Range (min, max and resolution) as for the planted copy, so that the result of criterion 13 is a like-for-like comparison.
19. THE figures of criteria 7, 8, 10 to 12 and 20 SHALL be read as numeric values, except the pay figures 6,701.93 and 10,052.89 of the AI-built commission sheet, which this criterion reads to the cent, and THE Rules_Panel SHALL write each of them as Requirement 2 states for its cell, so that these criteria fix values and not the text shown. FOR the AI-built commission sheet only, the pay figures 6,701.93 and 10,052.89, as pay, as the expected value and as the actual value, SHALL be met WHEN the value rounded to the cent equals the figure. The text that the Rules_Panel shows follows Requirement 2 and can have more digits than the figure, and this criterion fixes the value to the cent, not the text shown. Every other figure keeps its meaning as a numeric value: the Breaking_Input numbers 10,000,000, -5,000,000 and 5,000,000, the plan's 6,701.90, and the planted sheet figures 8,750.00, 300.00, 9,300.00, 9,000.00, 9,000.12, 0.12, 100,000 and 100,001.
20. THE Offsetting_Pair_Pattern Bundled_Rule on the AI-built commission sheet SHALL have a refund-amount Probe_Range whose min is 5,000,000 and a Base_Cell Probe_Range that contains 10,000,000, with the max and the resolution of both left to design, and under the Smallness_Order of Requirement 11, criterion 5 these Probe_Ranges SHALL give the Breaking_Input of the Base_Cell at 10,000,000, the Refund_Cell at -5,000,000 and the Rebooking_Cell at 5,000,000, where months 1, 2 and 3 map in order to the Base_Cell, the Refund_Cell and the Rebooking_Cell.
21. THE AI-built commission sheet SHALL keep its formulas exactly as the AI assistant that built it wrote them, with only its input values and its file title set.

### Requirement 19: Properties of a check

**User Story:** As the project owner, I want the rule check to be repeatable and honest, so that a result can be trusted and tested.

#### Acceptance Criteria

1. FOR ALL workbooks and lists of Rules, running a Check twice SHALL give equal Rule_Results, including statuses, Scenarios_Tried, Breaking_Inputs, expected values and actual values (property, determinism).
2. FOR ALL workbooks and lists of Rules, checking the Rules in any order SHALL give each Rule the same Rule_Result as checking it in the order of the Rules_Panel, and removing other Rules SHALL not change the Rule_Result of a Rule (property).
3. FOR ALL Rules with the status Broken, the Rule_Result SHALL be reproducible: re-running the reported Breaking_Input as Scenario_Runs SHALL break the Rule (property).
4. FOR ALL Rules, a Rule SHALL have the status Broken exactly WHEN the binding passed Requirement 4, at least one scenario that the check tried breaks it under Requirement 9, no cannot-test result occurred and no Scenario_Rejection occurred, as an independent check written separately gives on the same scenarios (property).
5. FOR ALL workbooks and Rules for which an independent evaluation of every scenario in the Probe set shows no break, no cannot-test result and no Scenario_Rejection, every Rule SHALL have the status Holds, and the Rules_Panel SHALL show no Broken, Can't_Test or Not_Run result (property, a clean sheet gives no flag).
6. FOR ALL Checks, the workbook SHALL be unchanged afterwards, as Requirement 8, criterion 4 states (property).
7. THE Coldspot_App SHALL state, in each Rule_Result that it shows, only what the check tried, and SHALL make no claim about inputs that were not tried.

### Requirement 20: Run the rule tests in the Gate

**User Story:** As the project owner, I want the rule tests wired into the project gate, so that nothing lands on main untested.

#### Acceptance Criteria

1. THE rule tests SHALL run as part of the test command that spec 1 Requirement 15, criterion 4 runs in `check_app`.
2. IF any rule test fails, THEN THE Gate SHALL exit with code 1, as spec 1 criterion 15.5 states.
3. WHEN every command run by `check_app` passes, THE Gate SHALL report the app check as passed, as spec 1 criterion 15.6 states, and this spec SHALL change nothing in spec 1 or in `local-ci/gate.sh`.
4. THE Browser_Rule_Tests SHALL NOT be part of the Gate run, and no result of them SHALL be reported until they have run.
5. THE Gate SHALL NOT read, report or take into account any result of a Browser_Rule_Test, including a result from a run made outside the Gate, so that the Gate's exit code and report are the same whether or not such a result exists.

## Open Points

These are questions and gaps that this spec cannot settle alone. Each gives the default that the criteria assume and where it matters. None of them was settled by a run or a check. The sections run in this order: what is needed from spec 1, what is open for design, and the drafting assumptions.

### Needed from spec 1, for design (spec 1 is not edited by this spec)

1. **Which sample is loaded.** Spec 1's summary shows the file name only (criterion 1.4), and its sample list holds ids that the page can know when a sample is chosen. Question: may this spec read the manifest id of the loaded Sample_Workbook? Default: yes, the id is available to the page. Matters in Requirement 5, criteria 2 and 8.
2. **Read access to cell kind and load values on the page.** The Workbook_Model lives in the workers. Binding validation needs, for each cell, whether it is a constant, a formula or empty, and the load-time constant value (Requirement 4, criteria 6 to 8, and the Load_Derived_Amount of Requirement 7, criterion 9). A Scenario_Rejection tells only after the fact, and it cannot tell a text constant from a number constant. Default: the page can read cell kind and load-time constant values for the loaded workbook. If it cannot, Requirement 4 cannot be met as written.
3. **No batch Scenario_Run.** A check of thousands of scenarios is thousands of single requests through spec 1's one-at-a-time queue, each with its own 10 second timer (criterion 13.3). The throughput has not been measured, so the Probe_Budget of 2,000 is not confirmed to finish in a useful time. Matters in Requirements 6, 7 and 8.
4. **The bundled sample workbooks are not built yet.** The source sheets exist, and only the bundled copies and their cell addresses (the pay cells, the three input cells of the AI-built sheet, the deal amount and the pay cell of rep R07) are not built yet. The load values of the AI-built sheet's input cells and the min of its refund-amount Probe_Range are settled by Requirement 18, criteria 8 and 20. The load state in which the planted sheet pays 8,750.00 is unconfirmed, and none of the owner's figures in Requirement 18 has been reproduced by the Coldspot_App. The min, max and resolution of the Probe_Range of the Direction Bundled_Rule on the planted sample are not fixed yet (Open Point 7). The load pay of the correct commission sheet is not claimed in this spec. To confirm once the bundled copies exist.
5. **A Lookup_Warning beside a Holds result.** Spec 1 raises a Lookup_Warning on a cell whose lookup range is not sorted. Default: the Rules_Panel shows a note naming the watched cell and the warning, and the status is unchanged (Requirement 16, criterion 3). Question: should such a note change the status?
6. **The number format of each cell.** This spec needs the number format of each cell (the format code text) for the loaded workbook, readable on the page, so that a Cell_Number_Format can be applied. Spec 1's importer reads no number formats (spec 1 design Decision 9, `cellNF` false), so a Cell_Number_Format is not available to the page today, and the importer would have to keep it. Default until then: every cell has none, so every value displays as a Plain_Number. Matters in Requirement 2, criteria 5 and 14 to 18, and Requirement 13, criterion 9.

### Open for design

7. **Probe_Range of the Direction rule on the planted sample.** The Probe_Range is in the deal amount of rep R07. The owner has not fixed the min, max and resolution. Requirement 18, criterion 17 requires only that the Probe_Range contains 100,000 and 100,001 as adjacent members of its Resolution_Grid, so the max and the load value of the deal amount must not lie between them. Design chooses the values and confirms against the sheet that criterion 16 of Requirement 18 holds for them, with the same Probe_Range for the clean copy (Requirement 18, criterion 18).
8. **Which number format codes the app can apply.** The design decides which Cell_Number_Format codes the Coldspot_App can apply. Any code that it cannot apply falls back to a Plain_Number (Requirement 2, criterion 18).
9. **Same cell addresses in the planted and clean copies.** The planted "more sales, less pay" sheet and its clean copy must keep the same cell addresses for the cells of the Direction Bundled_Rule, because the two Bundled_Rules share parameters (Requirement 18, criterion 18). Design confirms this once the sheets exist.

### Drafting assumptions

Each line is an assumption of this draft that the criterion named in it relies on. None was confirmed by the owner.

1. A Sort_Block may hold number, text and boolean constants, while an Input_Cell elsewhere must be a number constant (Requirement 4, criteria 7 and 8).
2. A watched cell of a Direction_Rule, Bounds_Rule or Totals_Rule that gives text, a boolean or an empty value breaks the Rule, like an error value (Requirement 9, criterion 10).
3. Before a check a Rule shows "not checked yet" with no Rule_Status, and a Rule goes back to that state after it is edited, or removed and added again (Requirement 3, criteria 9 and 11).
4. Bounds_Rule and Totals_Rule take a list of Input_Cells each with a Probe_Range, and the Offsetting_Pair_Pattern takes a separate Probe_Range for the refund amount R with min not below 0, and a Probe with R equal to 0 is never sent (Requirement 1, criteria 4, 6 and 7, Requirement 4, criterion 13, and Requirement 7, criterion 9).
5. The Probe_Budget excludes the Baseline_Run and the Scenario_Runs of the Narrowing_Procedure, the Narrowing_Procedure has its own Narrowing_Cap equal to one Probe_Budget, required Probes come first, and Scenarios_Tried counts the Baseline_Run, every Probe run and every Reference run sent (Requirement 7, criteria 1 and 5, Requirement 10, criterion 5, and Requirement 11, criterion 6).
6. The Resolution_Grid is the grid points, max, the load value (even when it lies outside min to max) and zero when in range, adjacent means adjacent in that set, and if neither (a, middle) nor (middle, b) is a Breaking_Pair during the Narrowing_Procedure because of the Equality_Tolerance, the narrowest known Breaking_Pair is reported and flagged as not narrowed (Requirement 10, criteria 2, 3 and 7).
7. A Bounds_Rule breaks only beyond the Equality_Tolerance outside its limits, an empty Row_Cell counts as 0 in a Totals_Rule, and a Row_Cell that gives an error or a non-number makes the expected value read "not calculable because ..." (Requirement 9, criteria 6 and 7, and Requirement 13, criterion 8).
8. The Offsetting_Pair_Pattern has its own Smallness_Order (smaller R first, then distance of X from the load value) and its Breaking_Input lists all three bound cells (Requirement 11, criterion 5).
9. Where several Breaking_Pairs are found among the probed values, the Narrowing_Procedure starts with the one with the lowest higher value (Requirement 10, criterion 1).
10. Editing or removing a Rule during a Check drops only that Rule's result, a replaced workbook ends the Check, Bundled_Rules can be edited and removed, and a rejected or partial open during a Check changes nothing (Requirement 15, criteria 1, 2 and 6, and Requirement 3, criterion 2).
11. The Check shows progress as Rules finished out of the total, and it has no cancel action (Requirement 6, criteria 5 and 10).
12. A Lookup_Warning on a watched cell shows as a note beside the status without changing the status (Requirement 16, criterion 3).
13. The load value of an Input_Cell, and the Load_Derived_Amount of the refund amount R, join the Resolution_Grid even when they lie outside min to max (Glossary, Resolution_Grid, and Requirement 7, criteria 6, 7 and 9).
