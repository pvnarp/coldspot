// The read-only fallback for the Copy_Text (spec 3, Requirement 13, criterion 10). It shows only when
// the clipboard write failed, and it selects its text when it mounts so the user can copy it by hand.

import { useEffect, useRef } from 'react';

export interface CopyBlockProps {
  text: string;
  fallback: boolean;
}

export function CopyBlock({ text, fallback }: CopyBlockProps): React.JSX.Element | null {
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!fallback) return;
    const el = area.current;
    if (el === null) return;
    el.focus();
    el.select();
  }, [fallback]);
  if (!fallback) return null;
  return (
    <textarea
      ref={area}
      className="copy-block"
      aria-label="Breaking input to copy"
      readOnly
      rows={Math.max(3, text.split('\n').length)}
      value={text}
      data-workbook
    />
  );
}
