"use client";

import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { hitTest, LONG_PRESS, pressPhase, slopStep, type LongPress } from "@/lib/drag";

// Dragging a card to another column (plan 04c, K4; Emil Kowalski's gesture rules): the card
// tracks the finger 1:1 through direct transform writes, never React state per move; the
// pointer is captured once the drag starts; a second finger is ignored. On a touch screen a
// vertical swipe scrolls the column (touch-action: pan-y) and a sideways one drags, because
// the next column is sideways. The columns are marked through data attributes for CSS.
//
// The bay map (plan 04d, W3) scrolls both ways, so there a drag starts with a long press
// instead: 300 ms still, a pressed tint from 120 ms, then the lift; moving more than 8 px
// first is a scroll. Drop targets are the elements marked `data-drop-target="<id>"` under the
// root, measured once at the lift and hit in 2D (the board keeps its x-only test). The state
// of each target is written to `data-drop` (ok, no, over) and `data-note`, as before.

export interface DropTarget {
  ok: boolean;
  /** What a drop here does, or why the target refuses this card; shown while dragging. */
  note?: string;
  /** For CSS: the kind of drop (the bay map's place, swap, release, same). */
  kind?: string;
}

interface Options<T extends string> {
  /** Whether `cardId` may be dropped on `to`, and if not, why. */
  target: (cardId: string, to: T) => DropTarget;
  onDrop: (cardId: string, to: T, from: DOMRect) => void;
  disabled?: boolean;
  /** "slop" (the board, as before) or a long press (the bay map). */
  activation?: "slop" | "press";
  /** The board's lanes run the full height (x only); the bay map needs x and y. */
  axis?: "x" | "xy";
  /** The card lifted (for the live region). */
  onLift?: (cardId: string) => void;
}

interface Drag<T> {
  id: string;
  pointerId: number;
  card: HTMLElement;
  startX: number;
  startY: number;
  startAt: number;
  touch: boolean;
  started: boolean;
  ghost?: HTMLElement;
  dx: number;
  dy: number;
  targets: { id: T; el: HTMLElement; rect: DOMRect; ok: boolean }[];
  over: T | null;
  frame: number;
  timers: number[];
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useCardDrag<T extends string>(
  root: React.RefObject<HTMLElement | null>,
  options: Options<T>,
) {
  const drag = useRef<Drag<T> | null>(null);
  const opts = useRef(options);
  const suppressClick = useRef(0);
  useEffect(() => {
    opts.current = options;
  });
  const press = (): LongPress | null => (opts.current.activation === "press" ? LONG_PRESS : null);

  const finish = useCallback(
    (drop: boolean) => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      cancelAnimationFrame(d.frame);
      for (const t of d.timers) clearTimeout(t);
      d.card.removeAttribute("data-pressing");
      if (!d.started) return;
      // The release's own click comes in this same input event; if the card it would land
      // on is already gone (moved by the drop), no click comes, and the next real tap must
      // not be swallowed in its place.
      suppressClick.current = Date.now();
      setTimeout(() => (suppressClick.current = 0), 0);
      root.current?.removeAttribute("data-dragging");
      for (const c of d.targets) {
        c.el.removeAttribute("data-drop");
        c.el.removeAttribute("data-note");
        c.el.removeAttribute("data-drop-kind");
      }
      d.card.removeAttribute("data-lifted");
      const ghost = d.ghost;
      const target = drop && d.over !== null ? d.targets.find((c) => c.id === d.over) : null;
      if (ghost && target?.ok) {
        const rect = ghost.getBoundingClientRect();
        ghost.remove();
        opts.current.onDrop(d.id, target.id, rect);
        return;
      }
      if (!ghost) return;
      // Not dropped on a target that takes it: back to where it came from, quickly.
      if (reduced()) {
        ghost.remove();
        return;
      }
      const scale = opts.current.activation === "press" ? 1.04 : 1.03;
      const back = ghost.animate(
        [
          { transform: `translate(${d.dx}px, ${d.dy}px) scale(${scale})` },
          { transform: "translate(0, 0) scale(1)" },
        ],
        { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
      );
      back.onfinish = () => ghost.remove();
    },
    [root],
  );

  const start = useCallback(
    (d: Drag<T>) => {
      d.started = true;
      for (const t of d.timers) clearTimeout(t);
      d.card.removeAttribute("data-pressing");
      const el = root.current;
      if (!el) return;
      try {
        d.card.setPointerCapture(d.pointerId);
      } catch {
        // The pointer may already be gone; the drag then ends on the next event.
      }
      const rect = d.card.getBoundingClientRect();
      const ghost = d.card.cloneNode(true) as HTMLElement;
      // A picture of the card, not a second card: no id, test id or focus.
      for (const a of ["id", "data-card-id", "data-testid", "data-selected", "data-flash"]) {
        ghost.removeAttribute(a);
      }
      ghost.removeAttribute("data-drop-target");
      ghost.setAttribute("aria-hidden", "true");
      ghost.tabIndex = -1;
      ghost.classList.add("pcard-ghost");
      Object.assign(ghost.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
      const isPress = opts.current.activation === "press";
      // Reduced motion: no lift; the ghost still follows the finger (direct manipulation).
      if (isPress) {
        const scale = reduced() ? 1 : 1.04;
        ghost.style.transform = `translate(${d.dx}px, ${d.dy}px) scale(${scale})`;
      }
      document.body.appendChild(ghost);
      d.ghost = ghost;
      d.card.setAttribute("data-lifted", "");
      el.setAttribute("data-dragging", "");
      d.targets = Array.from(el.querySelectorAll<HTMLElement>("[data-drop-target]")).map((t) => {
        const id = t.dataset.dropTarget as T;
        const verdict = opts.current.target(d.id, id);
        t.setAttribute("data-drop", verdict.ok ? "ok" : "no");
        if (verdict.note) t.setAttribute("data-note", verdict.note);
        if (verdict.kind) t.setAttribute("data-drop-kind", verdict.kind);
        return { id, el: t, rect: t.getBoundingClientRect(), ok: verdict.ok };
      });
      if (isPress) {
        navigator.vibrate?.(10);
        opts.current.onLift?.(d.id);
      }
    },
    [root],
  );

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.started) {
        const p = press();
        if (p) {
          // A long press: moving first was a scroll or a slip; the timer lifts the card.
          if (pressPhase(Date.now() - d.startAt, dx, dy, p) === "cancel") finish(false);
          d.dx = dx;
          d.dy = dy;
          return;
        }
        const step = slopStep(dx, dy, d.touch);
        if (step === "cancel") {
          // A vertical swipe scrolls the column; this was never a drag.
          finish(false);
          return;
        }
        if (step === "wait") return;
        start(d);
      }
      e.preventDefault();
      d.dx = dx;
      d.dy = dy;
      const scale = press() ? (reduced() ? 1 : 1.04) : 1.03;
      cancelAnimationFrame(d.frame);
      d.frame = requestAnimationFrame(() => {
        if (d.ghost) d.ghost.style.transform = `translate(${d.dx}px, ${d.dy}px) scale(${scale})`;
        const over = hitTest(
          d.targets.map((c) => ({ id: c.id, rect: c.rect })),
          e.clientX,
          e.clientY,
          opts.current.axis ?? "x",
        );
        if (over !== d.over) {
          for (const c of d.targets) {
            c.el.setAttribute("data-drop", c.id === over && c.ok ? "over" : c.ok ? "ok" : "no");
          }
          d.over = over;
        }
      });
    };
    const up = (e: PointerEvent) => {
      if (drag.current && e.pointerId === drag.current.pointerId) finish(true);
    };
    const cancel = (e: PointerEvent) => {
      if (drag.current && e.pointerId === drag.current.pointerId) finish(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drag.current?.started) finish(false);
    };
    // After a long press lifts the card, the browser must not take the move as a scroll
    // (touch-action cannot change mid-gesture), nor show its callout menu.
    const touchMove = (e: TouchEvent) => {
      if (drag.current?.started && press()) e.preventDefault();
    };
    const menu = (e: Event) => {
      if (drag.current && press()) e.preventDefault();
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("touchmove", touchMove, { passive: false });
    window.addEventListener("contextmenu", menu);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("touchmove", touchMove);
      window.removeEventListener("contextmenu", menu);
    };
  }, [finish, start]);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>, id: string) => {
      // Multi-touch protection: one card, one finger.
      if (drag.current || opts.current.disabled) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const d: Drag<T> = {
        id,
        pointerId: e.pointerId,
        card: e.currentTarget,
        startX: e.clientX,
        startY: e.clientY,
        startAt: Date.now(),
        touch: e.pointerType === "touch",
        started: false,
        dx: 0,
        dy: 0,
        targets: [],
        over: null,
        frame: 0,
        timers: [],
      };
      drag.current = d;
      const p = press();
      if (p) {
        // From 0 to 120 ms nothing is drawn, so a quick tap does not flicker; then the
        // pressed tint; at 300 ms the lift.
        d.timers.push(
          window.setTimeout(() => {
            if (drag.current === d && !d.started) d.card.setAttribute("data-pressing", "");
          }, p.tintAfter),
          window.setTimeout(() => {
            if (drag.current === d && !d.started) start(d);
          }, p.ms),
        );
      }
    },
    [start],
  );

  /** True right after a drag ended, so its release does not also open the card. */
  // One-shot: only the click that the drag's own release makes is swallowed, so a quick
  // tap right after a drop still opens the car.
  const justDragged = useCallback(() => {
    const swallow = Date.now() - suppressClick.current < 300;
    suppressClick.current = 0;
    return swallow;
  }, []);

  return { onPointerDown, justDragged, isDragging: () => Boolean(drag.current?.started) };
}
