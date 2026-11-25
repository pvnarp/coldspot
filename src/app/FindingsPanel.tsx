import { buildFindingsView } from '../model/findingsView';
import type {
  CannotTestRow,
  CellRow,
  CircularReferenceRow,
  FindingsEntry,
  FindingsGroup,
  FindingsGroupKind,
  NameConflictRow,
  OutOfScopeRow,
} from '../model/findingsView';
import type { Finding } from '../model/findings';
import type { PartialLoadMessage } from '../model/summary';

export interface FindingsPanelProps {
  /** The Findings of the loaded workbook, or null when no workbook is loaded (empty state). */
  findings: readonly Finding[] | null;
  partialLoad: PartialLoadMessage | null;
}

// The group names as 14.3 and the design write them.
const GROUP_TITLE: Record<FindingsGroupKind, string> = {
  cannotTest: 'cannot test',
  lookupWarning: 'lookup warning',
  errorValue: 'error value',
  circularReference: 'circular reference',
  nameConflict: 'name conflict',
  outOfScope: 'out of scope',
};

const FORMULA_STYLE = { whiteSpace: 'pre-wrap' } as const;

function CellFields({ sheet, address, formula }: { sheet: string; address: string; formula: string }): React.JSX.Element {
  return (
    <>
      <span data-field="sheet">{sheet}</span> <span data-field="address">{address}</span>{' '}
      {/* Spaces and line breaks are part of the formula, so they are shown as written (PR #37
          review round 1, should fix 1). A style set by React is not an inline style attribute in
          the served HTML, so the page policy allows it. */}
      <code data-field="formula" style={FORMULA_STYLE}>
        {formula}
      </code>
    </>
  );
}

function CellRowItem({ row }: { row: CellRow | CannotTestRow }): React.JSX.Element {
  return (
    <li data-testid="finding-row">
      <CellFields sheet={row.sheet} address={row.address} formula={row.formula} /> <span data-field="message">{row.message}</span>
    </li>
  );
}

function CircularRowItem({ row }: { row: CircularReferenceRow }): React.JSX.Element {
  return (
    <li data-testid="finding-row">
      <ul>
        {row.cells.map((cell, index) => (
          <li key={index} data-field="cell">
            <CellFields sheet={cell.sheet} address={cell.address} formula={cell.formula} />
          </li>
        ))}
      </ul>
      <span data-field="message">{row.message}</span>
    </li>
  );
}

function NameConflictRowItem({ row }: { row: NameConflictRow }): React.JSX.Element {
  return (
    <li data-testid="finding-row">
      <span data-field="name">{row.name}</span>{' '}
      {row.scope === null ? null : (
        <>
          <span data-field="scope">{row.scope}</span>{' '}
        </>
      )}
      <span data-field="message">{row.message}</span>
    </li>
  );
}

function OutOfScopeRowItem({ row }: { row: OutOfScopeRow }): React.JSX.Element {
  return (
    <li data-testid="finding-row">
      {row.sheet === undefined ? null : (
        <>
          <span data-field="sheet">{row.sheet}</span>{' '}
        </>
      )}
      <span data-field="message">{row.message}</span>
    </li>
  );
}

function rowsOf(group: FindingsGroup): React.JSX.Element[] {
  switch (group.kind) {
    case 'cannotTest':
    case 'lookupWarning':
    case 'errorValue':
      return group.rows.map((row, index) => <CellRowItem key={index} row={row} />);
    case 'circularReference':
      return group.rows.map((row, index) => <CircularRowItem key={index} row={row} />);
    case 'nameConflict':
      return group.rows.map((row, index) => <NameConflictRowItem key={index} row={row} />);
    case 'outOfScope':
      return group.rows.map((row, index) => <OutOfScopeRowItem key={index} row={row} />);
  }
}

function EntryItem({ entry }: { entry: FindingsEntry }): React.JSX.Element {
  if (entry.kind === 'partialLoad') {
    // Its own entry, about the file that failed to load fully (14.6): the heading is that file's
    // name and the text is the Partial_Load_Message. The design gives no label wording, so none is
    // invented here.
    return (
      // A status region, so a screen reader announces which file failed while the earlier
      // workbook stays (PR #37 review round 1, should fix 4).
      <section data-testid="partial-load-entry" role="status">
        <h3>{entry.message.fileName}</h3>
        <p>{entry.message.text}</p>
      </section>
    );
  }
  return (
    <section data-testid={`findings-group-${entry.kind}`}>
      <h3>{GROUP_TITLE[entry.kind]}</h3>
      <ul>{rowsOf(entry)}</ul>
    </section>
  );
}

// Renders the view model of `buildFindingsView`: the partial-load entry first, then the groups
// that have rows in the fixed order (14.3). No pass state and no success wording (14.5). With no
// workbook loaded there are no Findings to speak of, so only a partial-load entry can show.
export function FindingsPanel({ findings, partialLoad }: FindingsPanelProps): React.JSX.Element {
  const view = buildFindingsView(findings ?? [], partialLoad);
  return (
    <section aria-label="Findings">
      {view.entries.map((entry, index) => (
        <EntryItem key={index} entry={entry} />
      ))}
      {findings !== null && view.emptyMessage !== null ? <p data-testid="no-findings">{view.emptyMessage}</p> : null}
    </section>
  );
}
