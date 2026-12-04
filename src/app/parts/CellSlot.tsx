// One slot of a Rule_Template sentence (spec 3, design "Step 2", Requirement 6, criterion 5): a text
// input named by its role, with an example placeholder, and a sheet choice when the workbook has
// more than one sheet. `invalid` and `hintId` come from the Fix_Screen (Requirement 7, criterion 9).

export interface CellSlotProps {
  role: string;
  value: string;
  placeholder: string;
  sheets: string[];
  /** The chosen sheet. Used only when there are several sheets. */
  sheet: string;
  invalid?: boolean;
  hintId?: string;
  onChange(value: string): void;
  onSheetChange(sheet: string): void;
}

export function CellSlot({
  role,
  value,
  placeholder,
  sheets,
  sheet,
  invalid = false,
  hintId,
  onChange,
  onSheetChange,
}: CellSlotProps): React.JSX.Element {
  return (
    <span className={`cell-slot slotw${invalid ? ' bad' : ''}`}>
      {sheets.length > 1 ? (
        <select aria-label={`${role} sheet`} value={sheet} onChange={(e) => onSheetChange(e.target.value)}>
          {sheets.map((name) => (
            <option key={name} value={name} data-workbook>
              {name}
            </option>
          ))}
        </select>
      ) : null}
      <input
        type="text"
        aria-label={role}
        placeholder={placeholder}
        value={value}
        {...(invalid ? { 'aria-invalid': true } : {})}
        {...(hintId === undefined ? {} : { 'aria-describedby': hintId })}
        onChange={(e) => onChange(e.target.value)}
      />
    </span>
  );
}
