// "Back to the start" after a render fault: a reload. The workbook, the Rules and the results live
// in memory only, so a reload returns the page to the Landing with no workbook (spec 3,
// Requirement 1, criteria 8 and 10, and design "Error handling"). A module of its own so a test can
// replace it, because jsdom cannot reload.

export function reloadPage(): void {
  window.location.reload();
}
