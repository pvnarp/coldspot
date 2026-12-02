// A native button that shows or hides a panel. It starts collapsed. Enter and Space work because the
// control is a native button (spec 3, design "Shared pieces").

import { useId, useState } from 'react';
import type { ReactNode } from 'react';

export interface DisclosureProps {
  label: string;
  defaultOpen?: false;
  children?: ReactNode;
}

export function Disclosure({ label, children }: DisclosureProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="disclosure">
      <button
        type="button"
        className="disclosure-button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((now) => !now)}
      >
        {label}
      </button>
      <div id={panelId} className="disclosure-panel" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
