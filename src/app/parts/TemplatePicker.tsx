// The picker of Rule_Templates (spec 3, Requirement 15, criterion 10): a fieldset with one native
// radio per option. It calls `onShow` and nothing else. `layout.css` hides it outside Phone_Width.

import { useId } from 'react';
import type { TemplateId } from '../guided/templates';

export interface TemplatePickerProps {
  options: { id: TemplateId; label: string }[];
  shown: TemplateId;
  onShow(id: TemplateId): void;
}

export function TemplatePicker({ options, shown, onShow }: TemplatePickerProps): React.JSX.Element {
  const name = useId();
  return (
    <fieldset className="template-picker">
      <legend>Kind of rule</legend>
      {options.map((option) => (
        <label key={option.id} className="template-picker-option">
          <input type="radio" name={name} checked={option.id === shown} onChange={() => onShow(option.id)} />{' '}
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
