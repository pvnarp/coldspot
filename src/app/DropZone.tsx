import { useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';

export type BusyText = 'Reading your sheet' | 'Opening the sample';

export interface DropZoneProps {
  /** The single open function of the service: a drop and a picker selection both end here. */
  onOpen: (files: File[]) => void;
  /** True while a load is in flight (design, UI components). */
  disabled: boolean;
  /** Shown in a status node while a load runs. Absent means null. */
  busyText?: BusyText | null;
  /** Which screen holds the zone. Only the class differs. */
  variant?: 'landing' | 'recheck';
  /** The id of the file input, so a label elsewhere can open the picker. */
  inputId?: string;
}

function carriesFiles(event: DragEvent<HTMLDivElement>): boolean {
  return Array.from(event.dataTransfer.types).includes('Files');
}

// Accepts a drop and a file picker selection and passes File[] on unchanged. Every check of the
// files (count, extension, size) belongs to the service, so two dropped files are passed as two
// (spec 3, Requirement 3). The look changes through classes only.
export function DropZone({ onOpen, disabled, busyText = null, variant = 'landing', inputId }: DropZoneProps): React.JSX.Element {
  const [over, setOver] = useState(false);
  // dragenter minus dragleave, so moving over a child element does not flip the state.
  const depth = useRef(0);
  const picker = useRef<HTMLInputElement>(null);

  function reset(): void {
    depth.current = 0;
    setOver(false);
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>): void {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    depth.current += 1;
    if (!disabled) setOver(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>): void {
    if (!carriesFiles(event)) return;
    depth.current = Math.max(0, depth.current - 1);
    if (depth.current === 0) setOver(false);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    // Without this the browser does not allow a drop.
    event.preventDefault();
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    reset();
    if (disabled) {
      return;
    }
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) {
      onOpen(files);
    }
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    // Reset after each selection so the same file can be chosen again.
    input.value = '';
    if (disabled || files.length === 0) {
      return;
    }
    onOpen(files);
  }

  const className = `drop-zone drop drop-zone-${variant}${over ? ' drop-zone-over' : ''}`;
  return (
    <div
      data-testid="drop-zone"
      className={className}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <span className="ico" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" focusable="false">
          <path d="M12 15V4" />
          <path d="M7.5 8.5 12 4l4.5 4.5" />
          <path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
        </svg>
      </span>
      <p className="drop-zone-text">{over ? 'Drop to open' : 'Drop an .xlsx or .xlsm file here, or choose one'}</p>
      <button type="button" className="drop-zone-button" disabled={disabled} onClick={() => picker.current?.click()}>
        Choose a file
      </button>
      <p className="drop-zone-phone-text">Choose an .xlsx or .xlsm file</p>
      <input ref={picker} id={inputId} type="file" multiple hidden disabled={disabled} onChange={handleChange} />
      <p className="drop-zone-limit">Up to 10 MiB. One file at a time.</p>
      {busyText === null ? null : (
        <p role="status" className="drop-zone-busy">
          {busyText}
        </p>
      )}
    </div>
  );
}
