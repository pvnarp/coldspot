// Which ghost cell a press on the sheet map belongs to (task 23.7; PR #99 review 2). Each ghost has a
// 44 by 44 press target drawn by CSS (`.map i.gh::after`, 13px above and below and 12px beside its 20
// by 18 cell), and the targets of cells next to each other overlap. CSS cannot pick the nearer one, so
// the map resolves the press: a press on a ghost's own cell goes to that ghost, and a press elsewhere
// goes to the ghost, among those whose target holds the point, with the nearest centre. A tie goes to
// the earlier ghost. Pure: boxes and points are in the same units, pixels of the page.

export interface PressBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PressPoint {
  x: number;
  y: number;
}

/** How far a ghost's press target reaches beyond its cell, from the stylesheet. */
export const REACH_X = 12;
export const REACH_Y = 13;

function holds(box: PressBox, point: PressPoint, reachX: number, reachY: number): boolean {
  return (
    point.x >= box.left - reachX && point.x <= box.right + reachX && point.y >= box.top - reachY && point.y <= box.bottom + reachY
  );
}

function hasArea(box: PressBox): boolean {
  return box.right > box.left && box.bottom > box.top;
}

/**
 * The index into `boxes` of the ghost a press at `point` belongs to, or null when no ghost's target
 * holds the point. A box with no area (not laid out) is never chosen.
 */
export function ghostForPress(point: PressPoint, boxes: readonly PressBox[]): number | null {
  const own = boxes.findIndex((box) => hasArea(box) && holds(box, point, 0, 0));
  if (own >= 0) return own;
  let best: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  boxes.forEach((box, index) => {
    if (!hasArea(box) || !holds(box, point, REACH_X, REACH_Y)) return;
    const dx = point.x - (box.left + box.right) / 2;
    const dy = point.y - (box.top + box.bottom) / 2;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}
