// "Where it breaks": a small sheet grid built from the Breaking_Input cells and the broken cell
// (cold-read-design, tasks 17.22 and 17.31). The broken cell is the one `td.ghost`. The ghost icon is
// decoration (`aria-hidden`), because the table's name and the value already say what it is.

import type { DetailView } from '../../rules/view/detailView';
import { GhostDrawing } from './GhostMarker';
import { sheetPreview } from './previewModel';

export const PREVIEW_HEADING = 'Where it breaks';

const CELL_CLASS: Record<'input' | 'blank', string> = { input: 'in', blank: 'muted' };

export function SheetPreview({ detail }: { detail: DetailView }): React.JSX.Element | null {
  const model = sheetPreview(detail);
  if (model === null) return null;
  return (
    <div className="sheet-preview-block">
      <h3 className="preview-heading">{PREVIEW_HEADING}</h3>
      <div className="sheet-preview-frame" tabIndex={0} role="group" aria-label="Where it breaks, scrolls sideways">
        <table className="sheet-preview" aria-label="Where it breaks: the breaking input cells and the broken cell">
          <thead>
            <tr>
              <th scope="col" className="corner" />
              {model.columns.map((col) => (
                <th key={col.header} scope="col" className={col.gap ? 'gap' : undefined} data-workbook>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => (
              <tr key={row.row}>
                <th scope="row" data-workbook>{row.row}</th>
                {row.cells.map((cell, i) =>
                  cell.kind === 'ghost' ? (
                    <td key={i} className="ghost" data-workbook>
                      <svg className="ghost-inline preview-ghost" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                        <GhostDrawing />
                      </svg>
                      <span className="preview-value">{cell.value}</span>
                    </td>
                  ) : (
                    <td key={i} className={CELL_CLASS[cell.kind]} data-workbook>
                      {cell.value}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
