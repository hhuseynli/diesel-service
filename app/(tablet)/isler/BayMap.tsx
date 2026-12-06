"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@/app/_ui/Icon";
import { VehicleImage } from "@/app/_ui/VehicleImage";
import { ARROWS, nextCell, type Cell } from "@/lib/drag";
import { durationParts, initials } from "@/lib/format";
import { LANE_OF } from "@/lib/jobs/board";
import type { Bay } from "@/lib/intake/panel";
import { bayDrop, bayOf, OFF_BAYS, type BayDrop } from "@/lib/workshop/map";
import type { CardView } from "./Card";
import { bayReasons, SwapQuestion } from "./Detail";
import { ReasonForm } from "./ReasonForm";
import { useCardDrag } from "./useCardDrag";

// The workshop floor (plan 04c, K9), as CloPOS draws a restaurant's tables: each bay or lift
// at its place, the car on it in its step's colour, its usta and its time; a free bay is
// visibly free. Tapping a car opens the same detail panel as the board.
//
// Cars move here too (plan 04d, W3). A long press lifts a car (on a bay or in the list of
// cars outside); dropped on a free bay it goes there, on its own bay nothing happens, on
// another car's bay the two swap after "Yerlərini dəyiş", and on the list it comes off its
// bay after a reason. Free bays are buttons: with a car open in the panel, a tap offers to
// put it there. The keyboard does the same: Space picks a car up, the arrows choose, Enter
// puts it down, Esc cancels. The filters and the search dim the cars that do not match.

type Pending =
  | { kind: "swap"; jobId: string; bayId: string }
  | { kind: "release"; jobId: string }
  | { kind: "offer"; bayId: string }
  | { kind: "hint"; bayId: string };

export function BayMap({
  bays,
  views,
  selectedId,
  offline,
  dimmed,
  onOpen,
  onPlace,
  onSwap,
  onRelease,
  onAnnounce,
}: {
  bays: Bay[];
  views: Map<string, CardView>;
  selectedId: string | null;
  offline: boolean;
  /** Not matching the filter or the search (plan 04d, A: they did nothing here before). */
  dimmed: (id: string) => boolean;
  onOpen: (id: string) => void;
  onPlace: (jobId: string, bayId: string) => void;
  onSwap: (jobId: string, otherJobId: string) => void;
  onRelease: (jobId: string, reason: string) => void;
  onAnnounce: (text: string) => void;
}) {
  const t = useTranslations("panel");
  const ts = useTranslations("status");
  const td = useTranslations("ui.durationShort");
  const rootRef = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  // The keyboard's drag: the car picked up and the target it is over.
  const [carry, setCarry] = useState<{ jobId: string; over: string } | null>(null);

  const plateOf = (id: string) => views.get(id)?.card.plate ?? t("card.noPlate");
  const codeOf = (id: string) => bays.find((b) => b.id === id)?.code ?? "";

  // What a drop means, and the words the target shows while a car hovers over it.
  const verdict = (jobId: string, to: string): { kind: BayDrop; note: string } => {
    const kind = bayDrop(bays, jobId, to);
    const note =
      kind === "place"
        ? t("bays.placeHere")
        : kind === "swap"
          ? t("bays.swapHere")
          : kind === "release"
            ? t("bays.takeOff")
            : t("bays.inPlace");
    return { kind, note };
  };

  /** A car put down on a target, by finger or by keyboard. */
  const drop = (jobId: string, to: string) => {
    const kind = bayDrop(bays, jobId, to);
    if (kind === "place") onPlace(jobId, to);
    if (kind === "swap") {
      const other = bays.find((b) => b.id === to)?.jobId;
      if (!other) return;
      setPending({ kind: "swap", jobId, bayId: to });
      onAnnounce(t("swap.title", { code: codeOf(to), plate: plateOf(other) }));
    }
    if (kind === "release") {
      setPending({ kind: "release", jobId });
      onAnnounce(t("reason.title.releaseBay"));
    }
    if (kind === "same") onAnnounce(t("bays.stayed", { plate: plateOf(jobId) }));
  };

  const drag = useCardDrag<string>(rootRef, {
    activation: "press",
    axis: "xy",
    disabled: offline || pending?.kind === "swap" || pending?.kind === "release",
    target: (jobId, to) => {
      const v = verdict(jobId, to);
      return { ok: v.kind !== "same", note: v.note, kind: v.kind };
    },
    onDrop: (jobId, to) => drop(jobId, to),
    onLift: (jobId) => {
      setPending(null);
      onAnnounce(t("bays.lifted", { plate: plateOf(jobId) }));
    },
  });

  const open = (id: string) => {
    if (drag.justDragged()) return;
    onOpen(id);
  };

  // A hint on a free bay goes away by itself.
  useEffect(() => {
    if (pending?.kind !== "hint") return;
    const timer = setTimeout(() => setPending(null), 4000);
    return () => clearTimeout(timer);
  }, [pending]);

  if (bays.length === 0) {
    return (
      <div className="pempty" data-testid="bays-empty">
        <Icon name="map" size={40} />
        <h2>{t("bays.noBays")}</h2>
        <p className="muted">{t("bays.noBaysSub")}</p>
      </div>
    );
  }

  const cols = Math.max(...bays.map((b) => b.col + b.colSpan - 1));
  const rows = Math.max(...bays.map((b) => b.row + b.rowSpan - 1));
  const onBays = new Set(bays.map((b) => b.jobId).filter(Boolean));
  const waiting = [...views.values()].filter(
    (v) =>
      !onBays.has(v.card.id) &&
      !v.card.carReleased &&
      !["TEHVIL_VERILDI", "BAGLANDI"].includes(v.card.status),
  );
  // The list of cars outside is a target to the right of the grid, for the arrow keys.
  const cells: Cell<string>[] = [
    ...bays.map((b) => ({
      id: b.id,
      col: b.col,
      row: b.row,
      colSpan: b.colSpan,
      rowSpan: b.rowSpan,
    })),
    { id: OFF_BAYS, col: cols + 1, row: 1, colSpan: 1, rowSpan: rows },
  ];
  const selected = selectedId ? views.get(selectedId) : undefined;
  const releasing = pending?.kind === "release" ? pending.jobId : null;

  // Keyboard: the target the carried car is over, drawn as a drag would draw it.
  const kbdState = (id: string) => {
    if (!carry) return {};
    const v = verdict(carry.jobId, id);
    const ok = v.kind !== "same";
    return {
      "data-drop": carry.over === id ? (ok ? "over" : "no") : ok ? "ok" : "no",
      "data-note": v.note,
      "data-drop-kind": v.kind,
    };
  };

  const focusTarget = (id: string) => {
    const el = rootRef.current?.querySelector<HTMLElement>(
      id === OFF_BAYS ? "#pbays-waiting-zone" : `[data-bay-button="${id}"]`,
    );
    el?.focus();
  };

  const announceOver = (jobId: string, to: string) => {
    const kind = bayDrop(bays, jobId, to);
    const code = codeOf(to);
    const other = bays.find((b) => b.id === to)?.jobId;
    onAnnounce(
      kind === "place"
        ? t("bays.overFree", { code })
        : kind === "swap" && other
          ? t("bays.overTaken", { code, plate: plateOf(other) })
          : kind === "release"
            ? t("bays.takeOff")
            : t("bays.inPlace"),
    );
  };

  /** Space on a car picks it up (plan 04d, W3, keyboard). */
  const onCarKey = (e: KeyboardEvent<HTMLElement>, jobId: string) => {
    if (e.key !== " " || carry || offline) return;
    e.preventDefault();
    const over = bayOf(bays, jobId) ?? bays[0]!.id;
    setPending(null);
    setCarry({ jobId, over });
    onAnnounce(t("bays.lifted", { plate: plateOf(jobId) }));
  };

  /** While carrying: arrows choose, Enter puts down, Esc cancels. Otherwise arrows move. */
  const onMapKey = (e: KeyboardEvent<HTMLElement>) => {
    const dir = ARROWS[e.key];
    if (carry) {
      if (dir) {
        e.preventDefault();
        const next = nextCell(cells, carry.over, dir);
        if (!next) return;
        setCarry({ ...carry, over: next });
        focusTarget(next);
        announceOver(carry.jobId, next);
      } else if (e.key === "Enter") {
        e.preventDefault();
        setCarry(null);
        drop(carry.jobId, carry.over);
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setCarry(null);
        onAnnounce(t("bays.cancelled"));
      } else if (e.key === " ") {
        e.preventDefault();
      }
      return;
    }
    if (!dir) return;
    const at = (e.target as HTMLElement).closest<HTMLElement>("[data-bay-button]")?.dataset
      .bayButton;
    if (!at) return;
    const next = nextCell(
      cells.filter((c) => c.id !== OFF_BAYS),
      at,
      dir,
    );
    if (next) {
      e.preventDefault();
      focusTarget(next);
    }
  };

  const press = (e: PointerEvent<HTMLElement>, jobId: string) => {
    if (carry) return;
    drag.onPointerDown(e, jobId);
  };

  return (
    <div
      className="pbays"
      ref={rootRef}
      data-carrying={carry ? "" : undefined}
      onKeyDown={onMapKey}
      onKeyUp={(e) => carry && e.key === " " && e.preventDefault()}
    >
      <p id="pbays-keys" className="visually-hidden">
        {t("bays.keys")}
      </p>
      <div
        className="pbays-grid"
        data-testid="bay-grid"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(152px, auto))`,
        }}
      >
        {bays.map((b) => {
          const v = b.jobId ? views.get(b.jobId) : undefined;
          const kind = t(b.kind === "LIFT" ? "bays.lift" : "bays.bay");
          const area = {
            gridColumn: `${b.col} / span ${b.colSpan}`,
            gridRow: `${b.row} / span ${b.rowSpan}`,
          };
          const ask = pending && "bayId" in pending && pending.bayId === b.id ? pending : null;
          return (
            <div
              key={b.id}
              className="pbay-cell"
              style={area}
              data-drop-target={b.id}
              data-testid={`bay-${b.code}`}
              {...kbdState(b.id)}
            >
              {v ? (
                occupied(b, v, kind)
              ) : (
                <button
                  type="button"
                  className="pbay free"
                  data-bay-button={b.id}
                  aria-label={t("bays.label", {
                    name: `${b.code} ${b.name}, ${kind}`,
                    state: t("bays.free"),
                  })}
                  aria-describedby="pbays-keys"
                  onClick={() => {
                    if (drag.justDragged()) return;
                    const car = selected?.card;
                    const onSite =
                      car &&
                      !car.carReleased &&
                      !["TEHVIL_VERILDI", "BAGLANDI", "LEGV"].includes(car.status);
                    setPending(
                      onSite ? { kind: "offer", bayId: b.id } : { kind: "hint", bayId: b.id },
                    );
                  }}
                >
                  <span className="pbay-code">{b.code}</span>
                  <span className="pbay-name">{b.name}</span>
                  <span className="pbay-kind">{kind}</span>
                  <span className="pbay-free">{t("bays.free")}</span>
                </button>
              )}
              {ask?.kind === "swap" && (
                <SwapQuestion
                  className="pbay-ask"
                  code={b.code}
                  plate={plateOf(ask.jobId)}
                  other={plateOf(b.jobId ?? "")}
                  from={(() => {
                    const from = bayOf(bays, ask.jobId);
                    return from ? codeOf(from) : null;
                  })()}
                  onConfirm={() => {
                    setPending(null);
                    if (b.jobId) onSwap(ask.jobId, b.jobId);
                  }}
                  onBack={() => {
                    setPending(null);
                    focusTarget(b.id);
                  }}
                />
              )}
              {ask?.kind === "offer" && selected && (
                <div
                  className="pbay-ask"
                  role="group"
                  aria-label={t("bays.placeSelected", { plate: plateOf(selected.card.id) })}
                >
                  <span className="pd-reason-title">{plateOf(selected.card.id)}</span>
                  <div className="btn-row">
                    <button
                      type="button"
                      className="btn neutral sm"
                      onClick={() => setPending(null)}
                    >
                      {t("reason.back")}
                    </button>
                    <button
                      type="button"
                      className="btn primary sm"
                      disabled={offline}
                      autoFocus
                      onClick={() => {
                        setPending(null);
                        drop(selected.card.id, b.id);
                      }}
                    >
                      {t("bays.placeHere")}
                    </button>
                  </div>
                </div>
              )}
              {ask?.kind === "hint" && (
                <p className="pbay-ask hint" role="status">
                  {t("bays.pickFirst")}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <section
        id="pbays-waiting-zone"
        className="pbays-waiting"
        aria-labelledby="pbays-waiting"
        data-drop-target={OFF_BAYS}
        tabIndex={-1}
        {...kbdState(OFF_BAYS)}
      >
        <h2 id="pbays-waiting">
          {t("bays.waiting")} <span className="num muted">{waiting.length}</span>
        </h2>
        {releasing && (
          <ReasonForm
            className="pd-reason pbays-reason"
            title={t("reason.titleBay", { plate: plateOf(releasing) })}
            hint={t("reason.hintBay")}
            quick={bayReasons(t)}
            onCancel={() => {
              setPending(null);
              onAnnounce(t("bays.cancelled"));
            }}
            onConfirm={(reason) => {
              setPending(null);
              onRelease(releasing, reason);
            }}
          />
        )}
        <ul data-testid="bays-waiting">
          {waiting.length === 0 && <li className="muted small">{t("bays.noneWaiting")}</li>}
          {waiting.map((v) => (
            <li key={v.card.id}>
              <button
                type="button"
                className="pbay-chip"
                data-tint={LANE_OF[v.card.status] ?? "left"}
                data-selected={selectedId === v.card.id || undefined}
                data-dimmed={dimmed(v.card.id) || undefined}
                data-lifted={carry?.jobId === v.card.id || undefined}
                data-job={v.card.id}
                aria-describedby="pbays-keys"
                onClick={() => open(v.card.id)}
                onPointerDown={(e) => press(e, v.card.id)}
                onKeyDown={(e) => onCarKey(e, v.card.id)}
              >
                <strong>{v.card.plate ?? t("card.noPlate")}</strong>
                <span className="muted">{ts(v.card.status)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );

  /** A bay with a car: the car is the button (tap opens it, a long press lifts it). */
  function occupied(bay: Bay, v: CardView, kind: string) {
    const selected = selectedId === v.card.id;
    const lifted = carry?.jobId === v.card.id;
    const d = durationParts(v.minutes);
    const status = v.card.status;
    const time = td(d.key, d.values);
    return (
      <button
        type="button"
        className="pbay"
        data-bay-button={bay.id}
        data-job={v.card.id}
        data-tint={LANE_OF[status] ?? "left"}
        data-selected={selected || undefined}
        data-dimmed={dimmed(v.card.id) || undefined}
        data-lifted={lifted || undefined}
        onClick={() => open(v.card.id)}
        onPointerDown={(e) => press(e, v.card.id)}
        onKeyDown={(e) => onCarKey(e, v.card.id)}
        aria-describedby="pbays-keys"
        aria-label={t("bays.label", {
          name: `${bay.code} ${bay.name}, ${kind}`,
          state: [
            v.card.plate ?? t("card.noPlate"),
            // The picture stands for the make and model on the tile (plan 04e, V3).
            [v.card.make, v.card.model].filter(Boolean).join(" "),
            ts(status),
            v.card.mechanic ?? t("card.noUsta"),
            time,
          ]
            .filter(Boolean)
            .join(", "),
        })}
      >
        <span className="pbay-head">
          <span className="pbay-code">{bay.code}</span>
          <span className="pbay-step">{ts(status)}</span>
        </span>
        <span className="pbay-car">
          <span className="pbay-plate">{v.card.plate ?? t("card.noPlate")}</span>
          <VehicleImage make={v.card.make} model={v.card.model} year={v.card.year} size="tile" />
        </span>
        <span className="pbay-foot">
          {v.card.mechanic && (
            <span className="pbay-usta">
              <span className="avatar xs">{initials(v.card.mechanic)}</span>
              {v.card.mechanic}
            </span>
          )}
          <span className={`pcard-time ${v.tone}`}>
            <Icon
              name={v.tone === "red" ? "warn" : v.tone === "amber" ? "hourglass" : "clock"}
              size={15}
            />
            {time}
          </span>
        </span>
      </button>
    );
  }
}
