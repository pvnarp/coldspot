import type { ChangeEvent, DragEvent } from 'react';

export interface DropZoneProps {
  /** The single open function of the service: a drop and a picker selection both end here. */
  onOpen: (files: File[]) => void;
  /** True while a load is in flight (design, UI components). */
  disabled: boolean;
}

// Accepts a drop and a file picker selection and passes File[] on unchanged. Every check of the
// files (count, extension, size) belongs to the service, so two dropped files are passed as two.
export function DropZone({ onOpen, disabled }: DropZoneProps): React.JSX.Element {
  function handleDragOver(event: DragEvent<HTMLDivElement>): void {
    // Without this the browser does not allow a drop.
    event.preventDefault();
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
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

  return (
    <div data-testid="drop-zone" onDragOver={handleDragOver} onDrop={handleDrop}>
      <label>
        Drop a workbook here or choose one
        <input type="file" multiple disabled={disabled} onChange={handleChange} />
      </label>
    </div>
  );
}
