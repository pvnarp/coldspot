// The only module that names the browser clipboard (spec 3, Requirement 13, criteria 9 to 11, and
// design "Site config, toast and Copy_Text"). It returns false when the API is missing or the write
// is refused, and it never logs the refusal: the rejection value is dropped, because it could carry
// text the user copied.

export async function writeClipboard(text: string): Promise<boolean> {
  try {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (clipboard === undefined || typeof clipboard.writeText !== 'function') return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
