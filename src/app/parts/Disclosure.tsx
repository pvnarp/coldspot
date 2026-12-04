// A native button that shows or hides a panel. It starts collapsed. Enter and Space work because the
// control is a native button (spec 3, design "Shared pieces"). A parent that must know the state
// (the Say_Screen, task 9.4) passes `open` and `onToggle`; without `open` the part keeps its own state.

import { useId, useState } from 'react';
import type { ReactNode } from 'react';

export interface DisclosureProps {
  label: string;
  defaultOpen?: false;
  /** Controlled state. Leave out to let the part hold it. */
  open?: boolean;
  /** Called with the state the press asks for. */
  onToggle?(open: boolean): void;
  children?: ReactNode;
}

export function Disclosure({ label, open: controlled, onToggle, children }: DisclosureProps): React.JSX.Element {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const panelId = useId();
  return (
    <div className="disclosure">
      <button
        type="button"
        className="disclosure-button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOwn(!open);
          onToggle?.(!open);
        }}
      >
        {label}
      </button>
      <div id={panelId} className="disclosure-panel" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
