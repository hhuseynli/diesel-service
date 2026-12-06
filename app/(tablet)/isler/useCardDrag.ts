"use client";

import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent } from "react";
import type { Step } from "@/lib/jobs/board";

// Dragging a card to another column (plan 04c, K4; Emil Kowalski's gesture rules): the card
// tracks the finger 1:1 through direct transform writes, never React state per move; the
// pointer is captured once the drag starts; a second finger is ignored. On a touch screen a
// vertical swipe scrolls the column (touch-action: pan-y) and a sideways one drags, because
// the next column is sideways. The columns are marked through data attributes for CSS.

export interface DropTarget {
  ok: boolean;
  /** Why a column refuses this card, shown on the column while dragging. */
  note?: string;
}

interface Options {
  /** Whether `cardId` may be dropped on `step`, and if not, why. */
  target: (cardId: string, step: Step) => DropTarget;
  onDrop: (cardId: string, step: Step, from: DOMRect) => void;
  /** Called on press and release, so live updates wait for the finger to lift (K10). */
  onActive?: (active: boolean) => void;
  disabled?: boolean;
}

interface Drag {
  id: string;
  pointerId: number;
  card: HTMLElement;
  startX: number;
  startY: number;
  touch: boolean;
  started: boolean;
  ghost?: HTMLElement;
  dx: number;
  dy: number;
  columns: { step: Step; el: HTMLElement; rect: DOMRect; ok: boolean }[];
  over: Step | null;
  frame: number;
}

const SLOP_TOUCH = 12;
const SLOP_MOUSE = 6;

export function useCardDrag(board: React.RefObject<HTMLElement | null>, options: Options) {
  const drag = useRef<Drag | null>(null);
  const opts = useRef(options);
  const suppressClick = useRef(0);
  useEffect(() => {
    opts.current = options;
  });

  const finish = useCallback(
    (drop: boolean) => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      cancelAnimationFrame(d.frame);
      opts.current.onActive?.(false);
      if (!d.started) return;
      suppressClick.current = Date.now();
      const root = board.current;
      root?.removeAttribute("data-dragging");
      for (const c of d.columns) {
        c.el.removeAttribute("data-drop");
        c.el.removeAttribute("data-note");
      }
      d.card.removeAttribute("data-lifted");
      const ghost = d.ghost;
      const target = drop && d.over !== null ? d.columns.find((c) => c.step === d.over) : null;
      if (ghost && target?.ok) {
        const rect = ghost.getBoundingClientRect();
        ghost.remove();
        opts.current.onDrop(d.id, target.step, rect);
        return;
      }
      if (!ghost) return;
      // Not dropped on a column that takes it: back to where it came from, quickly.
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce) {
        ghost.remove();
        return;
      }
      const back = ghost.animate(
        [
          { transform: `translate(${d.dx}px, ${d.dy}px) scale(1.03)` },
          { transform: "translate(0, 0) scale(1)" },
        ],
        { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
      );
      back.onfinish = () => ghost.remove();
    },
    [board],
  );

  const start = useCallback(
    (d: Drag) => {
      d.started = true;
      const root = board.current;
      if (!root) return;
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
      ghost.setAttribute("aria-hidden", "true");
      ghost.tabIndex = -1;
      ghost.classList.add("pcard-ghost");
      Object.assign(ghost.style, {
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
      document.body.appendChild(ghost);
      d.ghost = ghost;
      d.card.setAttribute("data-lifted", "");
      root.setAttribute("data-dragging", "");
      d.columns = Array.from(root.querySelectorAll<HTMLElement>("[data-step]")).map((el) => {
        const step = Number(el.dataset.step) as Step;
        const t = opts.current.target(d.id, step);
        el.setAttribute("data-drop", t.ok ? "ok" : "no");
        if (!t.ok && t.note) el.setAttribute("data-note", t.note);
        return { step, el, rect: el.getBoundingClientRect(), ok: t.ok };
      });
    },
    [board],
  );

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.started) {
        const slop = d.touch ? SLOP_TOUCH : SLOP_MOUSE;
        if (d.touch && Math.abs(dy) > slop && Math.abs(dy) >= Math.abs(dx)) {
          // A vertical swipe scrolls the column; this was never a drag.
          finish(false);
          return;
        }
        if (Math.hypot(dx, dy) < slop) return;
        if (d.touch && Math.abs(dx) < Math.abs(dy)) return;
        start(d);
      }
      e.preventDefault();
      d.dx = dx;
      d.dy = dy;
      cancelAnimationFrame(d.frame);
      d.frame = requestAnimationFrame(() => {
        if (d.ghost) d.ghost.style.transform = `translate(${d.dx}px, ${d.dy}px) scale(1.03)`;
        const over = d.columns.find((c) => e.clientX >= c.rect.left && e.clientX <= c.rect.right);
        const step = over ? over.step : null;
        if (step !== d.over) {
          for (const c of d.columns) {
            c.el.setAttribute("data-drop", c.step === step && c.ok ? "over" : c.ok ? "ok" : "no");
          }
          d.over = step;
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
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [finish, start]);

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>, id: string) => {
    // Multi-touch protection: one card, one finger.
    if (drag.current || opts.current.disabled) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    drag.current = {
      id,
      pointerId: e.pointerId,
      card: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      touch: e.pointerType === "touch",
      started: false,
      dx: 0,
      dy: 0,
      columns: [],
      over: null,
      frame: 0,
    };
    opts.current.onActive?.(true);
  }, []);

  /** True right after a drag ended, so its release does not also open the card. */
  const justDragged = useCallback(() => Date.now() - suppressClick.current < 300, []);

  return { onPointerDown, justDragged, isDragging: () => Boolean(drag.current?.started) };
}
