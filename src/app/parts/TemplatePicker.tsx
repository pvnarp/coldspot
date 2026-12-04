// The picker of Rule_Templates (spec cold-read-design, Requirement 33, D1): the Mock's `.tpls` grid,
// one `.tpl` tile for each kind of rule the app has, the chosen one `aria-pressed`. A tile is a plain
// button, at every width. It calls `onShow` and nothing else. The extra kinds are added by one
// "More kinds of rule" tile, as the Mock's `.morebtn`, which also hides them again.

import type { TemplateId } from '../guided/templates';

export interface TemplatePickerProps {
  options: { id: TemplateId; label: string }[];
  shown: TemplateId;
  onShow(id: TemplateId): void;
  /** The tile that shows or hides the extra kinds, and the id of the panel of their cards. */
  more?: { open: boolean; onToggle(open: boolean): void; controls: string };
}

const TILE: Record<TemplateId, { icon: string; sub: string }> = {
  offsetting_pair: { icon: '=', sub: 'The same pay after a refund and a rebooking' },
  direction: { icon: '+', sub: 'More in, never less out' },
  bounds: { icon: '<>', sub: 'A result stays in a range' },
  totals: { icon: 'S', sub: 'A total matches its rows' },
  resort: { icon: '~', sub: 'The order of rows changes nothing' },
};

export function TemplatePicker({ options, shown, onShow, more }: TemplatePickerProps): React.JSX.Element {
  return (
    <div className="tpls template-picker" role="group" aria-label="Kind of rule">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className="tpl"
          aria-pressed={option.id === shown}
          onClick={() => onShow(option.id)}
        >
          <span className="ti" aria-hidden="true">
            {TILE[option.id].icon}
          </span>
          <b>{option.label}</b>
          <small>{TILE[option.id].sub}</small>
        </button>
      ))}
      {more === undefined ? null : (
        <button
          type="button"
          className="tpl morebtn"
          aria-expanded={more.open}
          aria-controls={more.controls}
          onClick={() => more.onToggle(!more.open)}
        >
          <b>More kinds of rule</b>
        </button>
      )}
    </div>
  );
}
