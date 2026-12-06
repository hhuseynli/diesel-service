// The arithmetic of dragging a card (plan 04c, K4; plan 04d, W3), kept apart from the DOM so
// it can be tested: when a press becomes a drag, which drop target is under the finger, and
// where the arrow keys go on a grid of bays. Used by app/(tablet)/isler/useCardDrag.ts and
// the bay map. Pure; no browser APIs.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Zone<T> {
  id: T;
  rect: Rect;
}

/**
 * The drop target under the pointer. On the board a lane runs the full height, so only x
 * counts (as before W3); on the bay map both x and y do. When targets nest, the smallest
 * one under the pointer wins.
 */
export function hitTest<T>(zones: Zone<T>[], x: number, y: number, axis: "x" | "xy"): T | null {
  let best: Zone<T> | null = null;
  let bestArea = Infinity;
  for (const z of zones) {
    const r = z.rect;
    if (x < r.left || x > r.right) continue;
    if (axis === "xy" && (y < r.top || y > r.bottom)) continue;
    const area = (r.right - r.left) * (axis === "xy" ? r.bottom - r.top : 1);
    if (area < bestArea) {
      best = z;
      bestArea = area;
    }
  }
  return best ? best.id : null;
}

/** Before a drag starts on the board: keep waiting, start it, or let the page scroll. */
export type SlopStep = "wait" | "start" | "cancel";

export const SLOP_TOUCH = 12;
export const SLOP_MOUSE = 6;

/**
 * The board's rule (plan 04c): a move past the slop starts the drag; on a touch screen a
 * mainly vertical move is a scroll of the lane and never a drag.
 */
export function slopStep(dx: number, dy: number, touch: boolean): SlopStep {
  const slop = touch ? SLOP_TOUCH : SLOP_MOUSE;
  if (touch && Math.abs(dy) > slop && Math.abs(dy) >= Math.abs(dx)) return "cancel";
  if (Math.hypot(dx, dy) < slop) return "wait";
  if (touch && Math.abs(dx) < Math.abs(dy)) return "wait";
  return "start";
}

export interface LongPress {
  /** How long the finger stays down before the card lifts. */
  ms: number;
  /** A move further than this first was a scroll or a slip, not a press. */
  tolerance: number;
  /** When the pressed tint shows; earlier, a quick tap draws nothing. */
  tintAfter: number;
}

export const LONG_PRESS: LongPress = { ms: 300, tolerance: 8, tintAfter: 120 };

export type PressPhase = "wait" | "tint" | "lift" | "cancel";

/**
 * The bay map's rule (plan 04d, D's design): the map scrolls both ways, so only a held
 * press starts a drag. Moving more than `tolerance` before the lift cancels it.
 */
export function pressPhase(elapsed: number, dx: number, dy: number, p = LONG_PRESS): PressPhase {
  if (Math.hypot(dx, dy) > p.tolerance) return "cancel";
  if (elapsed >= p.ms) return "lift";
  if (elapsed >= p.tintAfter) return "tint";
  return "wait";
}

export interface Cell<T> {
  id: T;
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
}

export type Direction = "left" | "right" | "up" | "down";

export const ARROWS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

/**
 * The next cell from `from` in a direction, on a grid of spanning cells (the bay map): the
 * nearest one wholly on that side, preferring one in line with the current cell. Null when
 * there is none; the first cell when nothing is current.
 */
export function nextCell<T>(cells: Cell<T>[], from: T | null, dir: Direction): T | null {
  const here = cells.find((c) => c.id === from);
  if (!here) return cells[0]?.id ?? null;
  const centre = (c: Cell<T>) => ({ x: c.col + c.colSpan / 2, y: c.row + c.rowSpan / 2 });
  const h = centre(here);
  let best: Cell<T> | null = null;
  let bestScore = Infinity;
  for (const c of cells) {
    if (c.id === from) continue;
    const beside =
      dir === "right"
        ? c.col >= here.col + here.colSpan
        : dir === "left"
          ? c.col + c.colSpan <= here.col
          : dir === "down"
            ? c.row >= here.row + here.rowSpan
            : c.row + c.rowSpan <= here.row;
    if (!beside) continue;
    const p = centre(c);
    const along = dir === "left" || dir === "right" ? Math.abs(p.x - h.x) : Math.abs(p.y - h.y);
    const across = dir === "left" || dir === "right" ? Math.abs(p.y - h.y) : Math.abs(p.x - h.x);
    const score = along + across * 2;
    if (score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best ? best.id : null;
}
