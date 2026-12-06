"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/_ui/Icon";
import { useOnline } from "@/app/_ui/Offline";
import { formatDate } from "@/lib/format";
import type { BoardData, JobPanel, PanelCard } from "@/lib/intake/panel";
import {
  cardFlags,
  dropMove,
  FILTERS,
  inWorkshop,
  LANE_OF,
  LANES,
  matches,
  thresholdsOf,
  timerTone,
  waitingOn,
  type Filter,
  type Lane,
  type Move,
} from "@/lib/jobs/board";
import { changed, changesSince, seenOf, type Change, type Seen } from "@/lib/jobs/changes";
import type { JobStatus } from "@/lib/jobs/types";
import { bayOf, moveOnMap, swapChanges, type BayChange } from "@/lib/workshop/map";
import {
  clearBay,
  loadBoard,
  loadPanel,
  moveCard,
  setBay,
  setLead,
  setServiceUstas,
  swapBay,
  type Result,
  type Why,
} from "./actions";
import { BayMap } from "./BayMap";
import { Card, type CardView } from "./Card";
import { Detail, type Ask } from "./Detail";
import { useCardDrag } from "./useCardDrag";

// The formen panel (plan 04c): the workshop as a POS floor. Four lanes of what the formen
// does or waits on (each card tagged with its own status), a strip of counts that filter
// them, a detail panel beside them, and the bay map. Moves are optimistic and roll back on
// refusal (K10); the board refreshes every 20 s, but never while a finger is on the screen.

const REFRESH_MS = 20_000;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

interface Toast {
  id: number;
  text: string;
  /** "Yenidən cəhd et" after a refusal; the toast stays until it is used or closed. */
  retry?: () => void;
  /** "Geri al" after a change that went through; the toast goes after a while (D1). */
  undo?: () => void;
  /** Says a change went through, rather than that one failed. */
  done?: boolean;
}

const UNDO_MS = 8000;

/** What makes a card "changed elsewhere" for the one-time highlight (K10). */
const signature = (c: PanelCard) =>
  [c.status, c.since, c.mechanic, c.bay, c.findings, c.checked, c.held, c.qcFailed].join("|");

/** What a recording screen saved, said once when the board opens on its car (plan 04d, D7). */
export type Saved = {
  kind:
    "finding" | "findingFixed" | "ustas" | "removedPart" | "qcPassed" | "qcFailed" | "handedOver";
  akt: string | null;
};

// What the formen last saw of each car, kept on this tablet (plan 04d, D9): the board marks
// a car that changed since, and its panel lists what changed. Browser storage only; nothing
// is sent, and an empty store (a new tablet, cleared data) means "nothing changed yet".
const SEEN_KEY = "ds-board-seen";
type SeenMap = Record<string, Seen>;

function readSeen(): SeenMap | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    return raw ? (JSON.parse(raw) as SeenMap) : null;
  } catch {
    return null;
  }
}

function writeSeen(seen: SeenMap) {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Private mode or a full store: the marks last until the page closes.
  }
}

export function Board({
  initial,
  mechanics,
  newJob,
  openJob,
  sticker,
  odometerFlag,
  bayTaken,
  saved,
  fixturePanels,
}: {
  initial: BoardData;
  mechanics: { id: string; name: string }[];
  /** The job intake just opened (K11). */
  newJob: string | null;
  /** A job to open and highlight on arrival: the new one, or one picked on another page. */
  openJob: string | null;
  sticker: string | null;
  /** Intake flagged the odometer reading (plan 04, B6). */
  odometerFlag: boolean;
  /** The bay chosen at intake, taken by another car meanwhile (plan 04d, D3). */
  bayTaken: string | null;
  /** A recording screen saved something for `openJob` and came back (plan 04d, D7). */
  saved: Saved | null;
  /** Development fixtures (K13): panels come with the data, nothing refreshes or saves. */
  fixturePanels: Record<string, JobPanel> | null;
}) {
  const t = useTranslations("panel");
  const tp = useTranslations("job.progress");
  const router = useRouter();
  const frozen = fixturePanels !== null;

  const [data, setData] = useState(initial);
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [selectedId, setSelectedId] = useState<string | null>(openJob);
  const [panels, setPanels] = useState<Record<string, JobPanel>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"board" | "bays">("board");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [flash, setFlash] = useState<Set<string>>(() => new Set(openJob ? [openJob] : []));
  const [toasts, setToasts] = useState<Toast[]>([]);
  // What the formen last saw of each car (null until read from the tablet), and what had
  // changed on the open car when he opened it, plus what changed while it stayed open.
  const [seen, setSeen] = useState<SeenMap | null>(null);
  const [opened, setOpened] = useState<{ id: string; changes: Change[] } | null>(null);
  const online = useOnline();
  const [unreachable, setUnreachable] = useState(false);
  const offline = !online || unreachable;
  const [announcement, setAnnouncement] = useState("");

  const shellRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  // The strip scrolls sideways when it does not fit; a fade at its edge then says so (D9).
  const [stripMore, setStripMore] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  // A finger (or mouse button) is down anywhere on the panel: refreshes wait (K10).
  const pressed = useRef(false);
  const queued = useRef<BoardData | null>(null);
  // Moves sent and not yet answered: a refresh read before them must not undo them.
  const pending = useRef(new Map<string, JobStatus>());
  // Bay moves sent and not yet answered, by car: the bay it goes to, or null (W3).
  const pendingBays = useRef(new Map<string, string | null>());
  // Cards this tablet moved recently, so their own change does not flash as someone else's.
  const mine = useRef(new Map<string, number>());
  const moveSeq = useRef(0);
  const flip = useRef<Map<string, DOMRect> | null>(null);
  const seenRef = useRef<SeenMap | null>(null);
  const toastSeq = useRef(0);
  const performRef = useRef<
    ((card: PanelCard, move: Move, reason?: string, dropped?: DOMRect) => Promise<void>) | null
  >(null);

  // --- Derived ------------------------------------------------------------------------

  const elapsed = Math.max(0, Math.floor((now - loadedAt) / 60_000));
  const hasBays = data.bays.length > 0;
  const views = useMemo(() => {
    const plates = new Map<string, number>();
    for (const c of data.cards) if (c.plate) plates.set(c.plate, (plates.get(c.plate) ?? 0) + 1);
    const out = new Map<string, CardView>();
    for (const card of data.cards) {
      const minutes = card.minutesInStatus + elapsed;
      const onSite = inWorkshop(card.status, card.carReleased);
      // Each lane has its own amber and red (plan 04d, D4).
      const tone = timerTone(minutes, onSite, thresholdsOf(card.status, data.thresholds));
      const flags = cardFlags({
        status: card.status,
        findings: card.findings,
        hasUsta: Boolean(card.mechanic),
        held: card.held,
        checked: card.checked,
        tone,
        // "Boksda deyil" exists only once bays are set up (plan 04d, D3).
        onBay: data.bays.length > 0 ? card.bay !== null : null,
        carReleased: card.carReleased,
        qcFailed: card.qcFailed,
      });
      const dup = card.plate !== null && (plates.get(card.plate) ?? 0) > 1;
      // Whom it waits on, beside its timer, and why: the parts reason or the failed check.
      const note = card.qcFailed
        ? { kind: "qc" as const, text: card.qcNotes }
        : card.status === "HISSE_GOZLEYIR" && card.statusReason
          ? { kind: "parts" as const, text: card.statusReason }
          : null;
      out.set(card.id, {
        card,
        flags,
        tone,
        minutes,
        vinTail: dup ? card.vin.slice(-6) : null,
        waitOn: onSite ? waitingOn(card) : null,
        note,
      });
    }
    return out;
  }, [data, elapsed]);

  const needle = query.trim().toLocaleLowerCase("az").replace(/[\s-]/g, "");
  const found = useCallback(
    (c: PanelCard) =>
      !needle ||
      [c.plate ?? "", c.vin, c.number, c.client].some((s) =>
        s.toLocaleLowerCase("az").replace(/[\s-]/g, "").includes(needle),
      ),
    [needle],
  );

  // Cars on site, in their lane; a car that left today counts in the strip only.
  const lanes = useMemo(
    () =>
      LANES.map((lane) => ({
        lane,
        cards: data.cards.filter((c) => laneOf(c) === lane && found(c)),
      })),
    [data.cards, found],
  );
  const onSite = [...views.values()].filter((v) => laneOf(v.card) !== null);
  const leftToday = data.cards.length - onSite.length;
  const counts = Object.fromEntries(
    FILTERS.map((f) => [f, onSite.filter((v) => matches(v.flags, f)).length]),
  ) as Record<Filter, number>;
  const filters = FILTERS.filter((f) => f !== "noBay" || hasBays);
  const selected = selectedId ? (views.get(selectedId) ?? null) : null;
  const detail = selected ? ((fixturePanels ?? panels)[selected.card.id] ?? null) : null;
  const noMatches = needle !== "" && lanes.every((c) => c.cards.length === 0);
  // Cars that changed since the formen last looked at them (plan 04d, D9).
  const unseen = useMemo(
    () =>
      new Set(
        seen ? data.cards.filter((c) => changed(seen[c.id], seenOf(c))).map((c) => c.id) : [],
      ),
    [seen, data.cards],
  );

  // --- Effects ------------------------------------------------------------------------

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);

  const toast = useCallback(
    (text: string, action?: { retry?: () => void; undo?: () => void; done?: boolean }) => {
      const id = ++toastSeq.current;
      setToasts((all) => [...all.slice(-2), { id, text, ...action }]);
      if (!action?.retry) {
        const after = action?.undo ? UNDO_MS : 5000;
        setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), after);
      }
    },
    [],
  );

  const apply = useCallback((next: BoardData) => {
    const recent = Date.now() - 30_000;
    for (const [id, at] of mine.current) if (at < recent) mine.current.delete(id);
    setData((prev) => {
      const before = new Map(prev.cards.map((c) => [c.id, signature(c)]));
      // A move still on its way keeps the card where the formen put it.
      const moved = next.cards.map((c) => {
        const to = pending.current.get(c.id);
        return to ? (prev.cards.find((p) => p.id === c.id) ?? { ...c, status: to }) : c;
      });
      // A bay move on its way keeps the car where the formen put it, too.
      const { bays, cards } = moveOnMap(
        next.bays,
        moved,
        [...pendingBays.current].map(([jobId, to]) => ({ jobId, to })),
      );
      const elsewhere = cards
        .filter((c) => {
          const was = before.get(c.id);
          return (was === undefined || was !== signature(c)) && !mine.current.has(c.id);
        })
        .map((c) => c.id);
      if (elsewhere.length > 0) setFlash(new Set(elsewhere));
      return { ...next, cards, bays };
    });
    setLoadedAt(Date.now());
    setNow(Date.now());
  }, []);

  const refresh = useCallback(async () => {
    if (frozen) return;
    const seq = moveSeq.current;
    try {
      const next = await loadBoard();
      if (!next) return router.refresh();
      setUnreachable(false);
      // Read before a later move was made: it would draw the card back. Ask again.
      if (seq !== moveSeq.current) return;
      if (pressed.current) queued.current = next;
      else apply(next);
    } catch {
      setUnreachable(true);
    }
  }, [apply, frozen, router]);

  useEffect(() => {
    if (frozen) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, REFRESH_MS);
    const wake = () => document.visibilityState === "visible" && void refresh();
    const back = () => {
      setUnreachable(false);
      void refresh();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", back);
    };
  }, [frozen, refresh]);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const check = () => setStripMore(strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 4);
    const frame = requestAnimationFrame(check);
    const sizes = new ResizeObserver(check);
    sizes.observe(strip);
    strip.addEventListener("scroll", check, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      strip.removeEventListener("scroll", check);
    };
  }, [leftToday, hasBays]);

  // Any finger down on the panel holds refreshes back until every finger has lifted; a
  // touch that turns into a scroll is cancelled as a pointer but still ends with touchend.
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const down = () => {
      pressed.current = true;
    };
    const release = () => {
      pressed.current = false;
      const next = queued.current;
      if (!next) return;
      queued.current = null;
      // After the card has settled, not under it.
      setTimeout(() => (pressed.current ? (queued.current = next) : apply(next)), 250);
    };
    const pointerUp = (e: PointerEvent) => e.pointerType !== "touch" && release();
    const touchEnd = (e: TouchEvent) => e.touches.length === 0 && release();
    shell.addEventListener("pointerdown", down, { capture: true });
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("touchend", touchEnd);
    window.addEventListener("touchcancel", touchEnd);
    return () => {
      shell.removeEventListener("pointerdown", down, { capture: true });
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("touchend", touchEnd);
      window.removeEventListener("touchcancel", touchEnd);
    };
  }, [apply]);

  // A flash shows once (K10), longer than before (plan 04d, D9); the mark stays until the
  // formen opens the car.
  useEffect(() => {
    if (flash.size === 0) return;
    const timer = setTimeout(() => setFlash(new Set()), 2600);
    return () => clearTimeout(timer);
  }, [flash]);

  /** What the formen has seen of each car from now on: kept, and stored on this tablet. */
  const commitSeen = useCallback((next: SeenMap) => {
    seenRef.current = next;
    setSeen(next);
    writeSeen(next);
  }, []);

  // On arrival: what this tablet saw before, against the board now, read from the tablet's
  // storage after the first paint. A first visit marks nothing. The car opened after its
  // own save or intake counts as seen (plan 04d, D9).
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || frozen) return;
    arrived.current = true;
    requestAnimationFrame(() => {
      const stored = readSeen();
      const next: SeenMap = {};
      for (const c of data.cards) {
        const before = stored ? stored[c.id] : seenOf(c);
        if (before) next[c.id] = before;
      }
      const card = openJob ? data.cards.find((c) => c.id === openJob) : undefined;
      if (card) {
        const own = Boolean(saved) || card.id === newJob;
        setOpened({ id: card.id, changes: own ? [] : changesSince(next[card.id], seenOf(card)) });
        next[card.id] = seenOf(card);
      }
      commitSeen(next);
    });
    // Once, on arrival; later readings go through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new reading: this tablet's own changes and the open car's count as seen; what another
  // tablet changed on the open car is added to its list.
  useEffect(() => {
    const before = seenRef.current;
    if (!before) return;
    let next = before;
    const added: Change[] = [];
    for (const c of data.cards) {
      const own = mine.current.has(c.id);
      if (!own && c.id !== selectedId) continue;
      const now = seenOf(c);
      if (!changed(before[c.id], now)) continue;
      if (!own) added.push(...changesSince(before[c.id], now));
      next = { ...next, [c.id]: now };
    }
    if (next === before) return;
    commitSeen(next);
    if (added.length > 0 && selectedId) {
      setOpened((o) =>
        o?.id === selectedId
          ? { ...o, changes: [...o.changes, ...added] }
          : { id: selectedId, changes: added },
      );
    }
  }, [data, selectedId, commitSeen]);

  // A recording screen came back with what it saved: said once, then dropped from the
  // address so a reload does not say it again (plan 04d, D7).
  const told = useRef(false);
  useEffect(() => {
    if (!saved || !openJob || told.current || frozen) return;
    told.current = true;
    const plate = data.cards.find((c) => c.id === openJob)?.plate ?? t("card.noPlate");
    toast(t(`saved.${saved.kind}`, { plate, akt: saved.akt ?? "" }), { done: true });
    history.replaceState(null, "", `/isler?id=${openJob}`);
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The detail panel's data, loaded per car and again whenever the board changes; the last
  // one loaded stays on screen meanwhile, so switching cars keeps the panel open.
  useEffect(() => {
    if (!selectedId || frozen) return;
    let live = true;
    loadPanel(selectedId)
      .then((p) => live && p && setPanels((all) => ({ ...all, [p.id]: p })))
      .catch(() => live && setUnreachable(true));
    return () => {
      live = false;
    };
  }, [selectedId, frozen, data]);

  // FLIP: cards that moved slide from where they were (transform only, ~200 ms).
  useLayoutEffect(() => {
    const before = flip.current;
    flip.current = null;
    if (!before || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const [id, rect] of before) {
      const el = document.getElementById(`card-${id}`);
      if (!el) continue;
      const after = el.getBoundingClientRect();
      const dx = rect.left - after.left;
      const dy = rect.top - after.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], {
        duration: 200,
        easing: EASE_OUT,
      });
    }
  }, [data]);

  const snapshot = (dropped?: { id: string; rect: DOMRect }) => {
    const rects = new Map<string, DOMRect>();
    boardRef.current?.querySelectorAll<HTMLElement>("[data-card-id]").forEach((el) => {
      rects.set(el.dataset.cardId!, el.getBoundingClientRect());
    });
    if (dropped) rects.set(dropped.id, dropped.rect);
    flip.current = rects;
  };

  // --- Actions ------------------------------------------------------------------------

  const why = (w: Why | "offline") => t(`why.${w}`);

  const select = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      setAsk(null);
      if (id) setFocusId(id);
      // Opening a car is looking at it: what changed since last time is listed in its
      // panel, and from now on it counts as seen (plan 04d, D9).
      const before = seenRef.current;
      const card = id ? data.cards.find((c) => c.id === id) : undefined;
      if (id && before && card) {
        const now = seenOf(card);
        setOpened({ id, changes: changesSince(before[id], now) });
        if (changed(before[id], now)) commitSeen({ ...before, [id]: now });
      } else {
        setOpened(null);
      }
      // The open car is kept in the address, so a reload or the PIN after a lock reopens
      // it (plan 04d, D5). The new job's notes stay only while it is the one open.
      if (frozen) return;
      const here = `${location.pathname}${location.search}`;
      const url = id === newJob && id ? here : id ? `/isler?id=${id}` : "/isler";
      // Null state: Next takes it as the app's own change and updates its search params.
      if (url !== here) history.replaceState(null, "", url);
    },
    [commitSeen, data.cards, frozen, newJob],
  );

  // The car opened on arrival (a new intake, or back from another screen) may sit below
  // the fold of its lane: bring it into view once, at once, so nothing moves under a
  // finger that is already reaching for it (B6).
  const scrolled = useRef(false);
  useEffect(() => {
    if (!openJob || scrolled.current) return;
    scrolled.current = true;
    document
      .getElementById(`card-${openJob}`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [openJob]);

  function laneLabel(lane: Lane | null): string {
    return lane ? t(`lanes.${lane}`) : tp("p5");
  }

  const perform = useCallback(
    async (card: PanelCard, move: Move, reason?: string, dropped?: DOMRect) => {
      if (move.kind === "form") {
        router.push(`/is/${card.id}/${move.screen}`);
        return;
      }
      if (move.kind === "reason" && reason === undefined) {
        select(card.id);
        setAsk({ kind: "move", move });
        return;
      }
      const plate = card.plate ?? t("card.noPlate");
      if (offline) {
        toast(t("states.failed", { plate, why: why("offline") }));
        return;
      }
      const prev = {
        status: card.status,
        since: card.since,
        minutesInStatus: card.minutesInStatus,
      };
      snapshot(dropped ? { id: card.id, rect: dropped } : undefined);
      moveSeq.current += 1;
      pending.current.set(card.id, move.to);
      mine.current.set(card.id, Date.now());
      setData((d) => ({
        ...d,
        cards: d.cards.map((c) =>
          c.id === card.id
            ? { ...c, status: move.to, since: new Date().toISOString(), minutesInStatus: -elapsed }
            : c,
        ),
      }));
      setAnnouncement(t("states.moved", { plate, step: laneLabel(LANE_OF[move.to]) }));
      if (frozen) {
        pending.current.delete(card.id);
        return;
      }
      let result: Awaited<ReturnType<typeof moveCard>>;
      try {
        result = await moveCard(card.id, move.id, reason ?? "");
      } catch {
        setUnreachable(true);
        result = { ok: false, why: "generic" };
      }
      pending.current.delete(card.id);
      moveSeq.current += 1;
      if (result.ok) {
        void refresh();
        return;
      }
      snapshot();
      setData((d) => ({
        ...d,
        cards: d.cards.map((c) => (c.id === card.id ? { ...c, ...prev } : c)),
      }));
      const text = t("states.failed", { plate, why: why(result.why) });
      setAnnouncement(text);
      toast(text, { retry: () => void performRef.current?.({ ...card, ...prev }, move, reason) });
      if (result.why === "changed") void refresh();
    },
    // `why`, `snapshot` and `laneLabel` read only refs and translations.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [elapsed, frozen, offline, refresh, router, select, t, toast],
  );

  useEffect(() => {
    performRef.current = perform;
  });

  const panelAction = async (
    fn: () => Promise<{ ok: boolean; why?: Why }>,
    card: PanelCard,
    done?: (panel: JobPanel) => JobPanel,
  ): Promise<boolean> => {
    if (frozen) return false;
    let result: { ok: boolean; why?: Why };
    try {
      result = await fn();
    } catch {
      setUnreachable(true);
      result = { ok: false, why: "generic" };
    }
    // This tablet's own change: not "changed elsewhere" when the refresh brings it (D9).
    if (result.ok) mine.current.set(card.id, Date.now());
    // The panel shows the new value at once: a second change right after this one is
    // checked against it, not against the value before (D6).
    if (result.ok && done) {
      setPanels((all) => (all[card.id] ? { ...all, [card.id]: done(all[card.id]!) } : all));
    }
    if (!result.ok) {
      toast(
        t("states.failed", {
          plate: card.plate ?? t("card.noPlate"),
          why: why(result.why ?? "generic"),
        }),
      );
    }
    void refresh();
    return result.ok;
  };

  const nameOf = (id: string) => mechanics.find((m) => m.id === id)?.name ?? "";

  /**
   * The lead changes (plan 04d, D1), with the services that follow him; the toast offers
   * "Geri al", which puts back the lead and exactly the services that moved, checked
   * against what this change left (D6).
   */
  const changeLead = async (
    card: PanelCard,
    to: string | null,
    shown: string | null,
    follow: string[],
    undoing = false,
  ) => {
    let moved: string[] = [];
    const ok = await panelAction(
      async () => {
        const result = await setLead(card.id, to, shown, follow);
        if (result.ok) moved = result.moved ?? [];
        return result;
      },
      card,
      (p) => ({
        ...p,
        mechanic: to ? { id: to, name: nameOf(to) } : null,
        services: p.services.map((s) =>
          moved.includes(s.id) && to ? { ...s, ustas: [{ id: to, name: nameOf(to) }] } : s,
        ),
      }),
    );
    if (!ok || frozen) return;
    const plate = card.plate ?? t("card.noPlate");
    if (undoing) {
      toast(t("lead.undone", { plate }), { done: true });
      return;
    }
    toast(
      t("lead.changed", {
        plate,
        name: to ? nameOf(to) : t("card.noUsta"),
        n: moved.length,
      }),
      { undo: () => void changeLead(card, shown, to, moved, true), done: true },
    );
  };

  /**
   * Cars change bays from the map or the panel (plan 04d, W3): moved at once, sent, and put
   * back with the reason and a retry when the database refuses (K10). A refresh read
   * before the answer keeps them where they were put.
   */
  const moveBays = async (
    changes: BayChange[],
    send: () => Promise<Result>,
    done: string,
  ): Promise<void> => {
    const first = views.get(changes[0]!.jobId)?.card;
    const plate = first?.plate ?? t("card.noPlate");
    if (offline) {
      toast(t("states.failed", { plate, why: why("offline") }));
      return;
    }
    const back = changes.map((c) => ({ jobId: c.jobId, to: bayOf(data.bays, c.jobId) }));
    moveSeq.current += 1;
    for (const c of changes) {
      pendingBays.current.set(c.jobId, c.to);
      mine.current.set(c.jobId, Date.now());
    }
    setData((d) => ({ ...d, ...moveOnMap(d.bays, d.cards, changes) }));
    setAnnouncement(done);
    if (frozen) {
      for (const c of changes) pendingBays.current.delete(c.jobId);
      return;
    }
    let result: Result;
    try {
      result = await send();
    } catch {
      setUnreachable(true);
      result = { ok: false, why: "generic" };
    }
    for (const c of changes) pendingBays.current.delete(c.jobId);
    moveSeq.current += 1;
    if (result.ok) {
      void refresh();
      return;
    }
    setData((d) => ({ ...d, ...moveOnMap(d.bays, d.cards, back) }));
    const text = t("states.failed", { plate, why: why(result.why) });
    setAnnouncement(text);
    toast(text, { retry: () => void moveBaysRef.current?.(changes, send, done) });
    if (["changed", "assignChanged", "bayTaken"].includes(result.why)) void refresh();
  };
  const moveBaysRef = useRef<typeof moveBays | null>(null);
  useEffect(() => {
    moveBaysRef.current = moveBays;
  });

  const plateOf = (id: string) => views.get(id)?.card.plate ?? t("card.noPlate");
  const codeOf = (bayId: string | null) => data.bays.find((b) => b.id === bayId)?.code ?? "";

  const placeCar = (jobId: string, bayId: string) => {
    const shown = bayOf(data.bays, jobId);
    void moveBays(
      [{ jobId, to: bayId }],
      () => setBay(jobId, bayId, shown),
      t("bays.placed", { plate: plateOf(jobId), code: codeOf(bayId) }),
    );
  };

  const swapCars = (jobId: string, other: string) => {
    const expected = { a: bayOf(data.bays, jobId), b: bayOf(data.bays, other) };
    if (!expected.b) return;
    void moveBays(
      swapChanges(data.bays, jobId, other),
      () => swapBay(jobId, other, expected.a, expected.b!),
      t("bays.swapped", { a: plateOf(jobId), b: plateOf(other) }),
    );
  };

  const releaseCar = (jobId: string, reason: string) =>
    void moveBays(
      [{ jobId, to: null }],
      () => clearBay(jobId, reason),
      t("bays.released", { plate: plateOf(jobId) }),
    );

  // --- Drag ---------------------------------------------------------------------------

  const drag = useCardDrag<Lane>(boardRef, {
    disabled: offline,
    target: (id, lane) => {
      const card = views.get(id)?.card;
      if (!card) return { ok: false };
      if (dropMove(card, lane)) return { ok: true };
      if (lane === laneOf(card)) return { ok: false };
      return { ok: false, note: refusal(card, lane) };
    },
    onDrop: (id, lane, rect) => {
      const card = views.get(id)?.card;
      const move = card && dropMove(card, lane);
      if (card && move) void perform(card, move, undefined, rect);
    },
  });

  function refusal(card: PanelCard, lane: Lane): string {
    if (card.held) return t("wait.management");
    if (lane === "waiting" && card.status === "QEBUL") return t("refuse.needFinding");
    const at = card.status;
    if (at === "BAXIS" || at === "QIYMETLENDIRME") return t("refuse.warehouse");
    if (at === "TESDIQ_GOZLEYIR") return t("refuse.approval");
    return t("refuse.order");
  }

  // --- Keyboard: arrows move between cards and lanes; Enter opens ---------------------

  const onCardKey = (e: KeyboardEvent<HTMLElement>, id: string) => {
    const cols = lanes.filter((c) => c.cards.length > 0);
    const ci = cols.findIndex((c) => c.cards.some((x) => x.id === id));
    if (ci < 0) return;
    const ri = cols[ci]!.cards.findIndex((x) => x.id === id);
    let next: string | undefined;
    if (e.key === "ArrowDown") next = cols[ci]!.cards[ri + 1]?.id;
    if (e.key === "ArrowUp") next = cols[ci]!.cards[ri - 1]?.id;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const col = cols[ci + (e.key === "ArrowRight" ? 1 : -1)];
      next = col?.cards[Math.min(ri, col.cards.length - 1)]?.id;
    }
    if (e.key === "Home") next = cols[ci]!.cards[0]?.id;
    if (e.key === "End") next = cols[ci]!.cards.at(-1)?.id;
    if (next) {
      e.preventDefault();
      setFocusId(next);
      document.getElementById(`card-${next}`)?.focus();
    }
  };

  useEffect(() => {
    if (!selectedId) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || drag.isDragging() || ask) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("details[open]")) return;
      select(null);
      document.getElementById(`card-${selectedId}`)?.focus();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [selectedId, ask, drag, select]);

  const openCard = useCallback(
    (id: string) => {
      if (drag.justDragged()) return;
      select(selectedId === id ? null : id);
    },
    [drag, select, selectedId],
  );

  const firstFocusable = focusId ?? lanes.find((c) => c.cards.length > 0)?.cards[0]?.id ?? null;

  // --- Render -------------------------------------------------------------------------

  const empty = onSite.length === 0;

  return (
    <div className="pboard-shell" ref={shellRef} data-panel={selected ? "open" : undefined}>
      <header className="ptop">
        <h1 className="ptop-title">{t("title")}</h1>
        <div className="psearch" role="search">
          <Icon name="search" size={20} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("search")}
            aria-label={t("searchLabel")}
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => setQuery("")}
              aria-label={t("clearSearch")}
            >
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
        <span className="ptop-date num">
          <Icon name="calendar" size={20} />
          {formatDate(new Date(now))}
        </span>
        <div className="pseg" role="group" aria-label={t("view.label")}>
          <button type="button" aria-pressed={view === "board"} onClick={() => setView("board")}>
            <Icon name="board" size={18} />
            <span>{t("view.board")}</span>
          </button>
          <button type="button" aria-pressed={view === "bays"} onClick={() => setView("bays")}>
            <Icon name="map" size={18} />
            <span>{t("view.bays")}</span>
          </button>
        </div>
        <Link href="/qebul" className="btn primary ptop-receive">
          <Icon name="plus" />
          <span>{t("receive")}</span>
        </Link>
      </header>

      {offline && (
        <div className="pbanner" role="alert">
          <Icon name="offline" size={20} />
          {t("states.offline")}
        </div>
      )}

      <div
        className="pstrip"
        ref={stripRef}
        role="group"
        aria-label={t("filters.label")}
        data-more={stripMore || undefined}
      >
        {filters.map((f) => (
          <button
            key={f}
            type="button"
            className={`pfilter ${f}`}
            aria-pressed={filter === f}
            data-zero={counts[f] === 0 || undefined}
            onClick={() => setFilter(filter === f && f !== "all" ? "all" : f)}
            data-testid={`filter-${f}`}
          >
            {f === "late" && <Icon name="warn" size={16} />}
            {t(`filters.${f}`)}
            <span className="num">{counts[f]}</span>
          </button>
        ))}
        {leftToday > 0 && (
          <Link href="/tarixce?gun=bu-gun" className="pfilter left" data-testid="left-today">
            <Icon name="check" size={16} />
            {t("filters.leftToday")}
            <span className="num">{leftToday}</span>
          </Link>
        )}
      </div>

      <div className="pwork">
        {view === "bays" ? (
          <BayMap
            bays={data.bays}
            views={views}
            selectedId={selectedId}
            offline={offline}
            dimmed={(id) => {
              const v = views.get(id);
              return !v || !matches(v.flags, filter) || !found(v.card);
            }}
            onOpen={openCard}
            onPlace={placeCar}
            onSwap={swapCars}
            onRelease={releaseCar}
            onAnnounce={setAnnouncement}
          />
        ) : empty ? (
          <div className="pempty">
            <Icon name="car" size={40} />
            <h2>{t("states.emptyBoard")}</h2>
            <p className="muted">{t("states.emptyBoardSub")}</p>
            <Link href="/qebul" className="btn primary">
              <Icon name="plus" />
              {t("receive")}
            </Link>
          </div>
        ) : (
          <div className="pboard" ref={boardRef}>
            {lanes.map(({ lane, cards }) => (
              <section
                key={lane}
                className="pcol"
                data-lane={lane}
                data-drop-target={lane}
                data-tint={lane}
                aria-labelledby={`pcol-${lane}`}
              >
                <h2 id={`pcol-${lane}`} className="pcol-head">
                  <span className="pcol-name">{t(`lanes.${lane}`)}</span>
                  <span className="pcol-count num" data-testid={`count-${lane}`}>
                    {cards.length}
                  </span>
                </h2>
                <div className="pcol-cards">
                  {cards.length === 0 && (
                    <p className="pcol-empty">{needle ? t("searchNone") : t("column.empty")}</p>
                  )}
                  {cards.map((c) => {
                    const v = views.get(c.id)!;
                    return (
                      <Card
                        key={c.id}
                        view={v}
                        lane={lane}
                        selected={selectedId === c.id}
                        dimmed={!matches(v.flags, filter)}
                        flash={flash.has(c.id)}
                        changed={unseen.has(c.id) && selectedId !== c.id}
                        focusable={firstFocusable === c.id}
                        laneLabel={t(`lanes.${lane}`)}
                        onOpen={openCard}
                        onPointerDown={drag.onPointerDown}
                        onKeyDown={onCardKey}
                      />
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
        {noMatches && view === "board" && (
          <div className="pnomatch" role="status">
            {t("searchNone")}{" "}
            <Link href={`/tarixce?q=${encodeURIComponent(query.trim())}`}>
              {t("searchHistory")}
            </Link>
          </div>
        )}
        {filter !== "all" && counts[filter] === 0 && view === "board" && !empty && (
          <div className="pnomatch" role="status">
            {t("states.noMatch")}{" "}
            <button type="button" className="link-btn" onClick={() => setFilter("all")}>
              {t("states.showAll")}
            </button>
          </div>
        )}
      </div>

      {selected && (
        <Detail
          card={selected.card}
          detail={detail}
          minutes={selected.minutes}
          mechanics={mechanics}
          bays={data.bays}
          sticker={selected.card.id === newJob ? sticker : null}
          isNew={selected.card.id === newJob}
          odometerFlag={selected.card.id === newJob && odometerFlag}
          offline={offline}
          ask={ask}
          onAsk={setAsk}
          onClose={() => {
            const id = selectedId;
            select(null);
            if (id) document.getElementById(`card-${id}`)?.focus();
          }}
          onMove={(move, reason) => void perform(selected.card, move, reason)}
          onLead={(id, shown, follow) => void changeLead(selected.card, id, shown, follow)}
          onServiceUstas={(service, ids, reason) =>
            void panelAction(
              () =>
                setServiceUstas(
                  service.id,
                  ids,
                  service.ustas.map((u) => u.id),
                  reason,
                ),
              selected.card,
              (p) => ({
                ...p,
                services: p.services.map((s) =>
                  s.id === service.id
                    ? { ...s, ustas: ids.map((id) => ({ id, name: nameOf(id) })) }
                    : s,
                ),
              }),
            )
          }
          onBay={(id, shown) =>
            void panelAction(
              () => setBay(selected.card.id, id, shown),
              selected.card,
              (p) => {
                const bay = data.bays.find((b) => b.id === id);
                return { ...p, bay: bay ? { id, code: bay.code, name: bay.name } : p.bay };
              },
            )
          }
          onClearBay={(reason) =>
            void panelAction(
              () => clearBay(selected.card.id, reason),
              selected.card,
              (p) => ({ ...p, bay: null }),
            )
          }
          onSwap={(bay) => bay.jobId && swapCars(selected.card.id, bay.jobId)}
          plateOf={plateOf}
          changes={opened?.id === selected.card.id ? opened.changes : []}
          bayNote={
            selected.card.id === newJob && bayTaken
              ? codeOf(bayTaken)
                ? t("detail.bayTakenAtIntake", { code: codeOf(bayTaken) })
                : t("detail.bayGoneAtIntake")
              : null
          }
        />
      )}

      <div className="ptoasts" aria-live="assertive">
        {toasts.map((x) => (
          <div
            key={x.id}
            className="ptoast"
            role={x.done ? "status" : "alert"}
            data-tone={x.done ? "done" : undefined}
          >
            <Icon name={x.done ? "check" : "error"} size={20} />
            <span>{x.text}</span>
            {x.undo && (
              <button
                type="button"
                className="btn sm outline"
                disabled={offline}
                onClick={() => {
                  setToasts((all) => all.filter((y) => y.id !== x.id));
                  x.undo!();
                }}
              >
                {t("states.undo")}
              </button>
            )}
            {x.retry && (
              <button
                type="button"
                className="btn sm outline"
                onClick={() => {
                  setToasts((all) => all.filter((y) => y.id !== x.id));
                  x.retry!();
                }}
              >
                {t("states.retry")}
              </button>
            )}
            <button
              type="button"
              className="icon-btn sm"
              aria-label={t("states.dismiss")}
              onClick={() => setToasts((all) => all.filter((y) => y.id !== x.id))}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        ))}
      </div>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}

/** A card's lane, or null once its car has left (handed over, closed). */
function laneOf(c: PanelCard): Lane | null {
  return c.carReleased ? null : LANE_OF[c.status];
}
