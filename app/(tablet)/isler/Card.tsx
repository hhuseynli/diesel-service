"use client";

import { memo, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/_ui/Icon";
import { durationParts, initials } from "@/lib/format";
import type { Flag, Tone } from "@/lib/jobs/board";
import type { PanelCard } from "@/lib/intake/panel";

// One car on the board (plan 04c, K3, K6), in order of importance: plate, vehicle, time in
// this step, the usta's initials, then flags as icon and text. No photo: photos live in the
// detail panel. The card is a button; dragging it is never the only way to move it.

const FLAG_ICON: Record<Flag, IconName> = {
  late: "warn",
  held: "lock",
  noFinding: "search",
  atWarehouse: "box",
  clientApproval: "hourglass",
  waitingParts: "box",
  noUsta: "user",
  awaitingPayment: "cash",
  checked: "ok",
};

// The timer's colour is never alone: its icon changes with it (K5).
const TONE_ICON: Record<Exclude<Tone, "none">, IconName> = {
  calm: "clock",
  amber: "hourglass",
  red: "warn",
};

export interface CardView {
  card: PanelCard;
  flags: Flag[];
  tone: Tone;
  minutes: number;
  /** Shown when another car on the board has the same plate (R25). */
  vinTail: string | null;
}

export const Card = memo(function Card({
  view,
  selected,
  dimmed,
  flash,
  focusable,
  stepLabel,
  onOpen,
  onPointerDown,
  onKeyDown,
}: {
  view: CardView;
  selected: boolean;
  dimmed: boolean;
  flash: boolean;
  focusable: boolean;
  stepLabel: string;
  onOpen: (id: string) => void;
  onPointerDown: (e: PointerEvent<HTMLElement>, id: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>, id: string) => void;
}) {
  const t = useTranslations("panel");
  const td = useTranslations("ui.durationShort");
  const { card, flags, tone, minutes, vinTail } = view;
  const vehicle = [card.make, card.model, card.year].filter(Boolean).join(" ");
  const d = durationParts(minutes);
  const time = td(d.key, d.values);
  // A narrow column shows only the largest unit ("1 s"); the panel has the exact time.
  const lead =
    d.key === "hoursMin" || d.key === "daysHours"
      ? td(d.key === "hoursMin" ? "hours" : "days", d.values)
      : time;
  const plate = card.plate ?? t("card.noPlate");
  return (
    <button
      type="button"
      id={`card-${card.id}`}
      className="pcard"
      data-card-id={card.id}
      data-status={card.status}
      data-testid="job-card"
      data-selected={selected || undefined}
      data-dimmed={dimmed || undefined}
      data-flash={flash || undefined}
      tabIndex={focusable ? 0 : -1}
      aria-pressed={selected}
      aria-label={t("card.label", {
        plate,
        vehicle: vehicle || card.client,
        step: stepLabel,
        time,
      })}
      onClick={() => onOpen(card.id)}
      onPointerDown={(e) => onPointerDown(e, card.id)}
      onKeyDown={(e) => onKeyDown(e, card.id)}
    >
      <span className="pcard-top">
        <span className={card.plate ? "pcard-plate" : "pcard-plate none"}>{plate}</span>
        <span className="pcard-usta" title={card.mechanic ?? t("card.noUsta")}>
          {card.mechanic ? (
            <>
              <span className="avatar xs">{initials(card.mechanic)}</span>
              <span className="pcard-usta-name">{card.mechanic.split(" ")[0]}</span>
            </>
          ) : (
            <span className="avatar xs empty">
              <Icon name="user" size={14} />
            </span>
          )}
        </span>
      </span>
      {vinTail && <span className="pcard-vin">{t("card.vinTail", { tail: vinTail })}</span>}
      <span className="pcard-vehicle">{vehicle || card.client}</span>
      <span className="pcard-meta">
        <span className="pcard-usta-meta" aria-hidden="true">
          {card.mechanic ? (
            <span className="avatar xs">{initials(card.mechanic)}</span>
          ) : (
            <span className="avatar xs empty">
              <Icon name="user" size={14} />
            </span>
          )}
        </span>
        {tone !== "none" && (
          <span className={`pcard-time ${tone}`}>
            <Icon name={TONE_ICON[tone]} size={15} />
            <span className="t-full">{time}</span>
            {lead !== time && <span className="t-lead">{lead}</span>}
          </span>
        )}
        {card.bay && <span className="pcard-bay">{t("card.bay", { code: card.bay })}</span>}
      </span>
      {flags.length > 0 && (
        <span className="pcard-flags">
          {flags
            .filter((f) => f !== "late")
            .map((f) => (
              <span key={f} className={`flag ${f}`}>
                <Icon name={FLAG_ICON[f]} size={15} />
                {t(`flags.${f}`)}
              </span>
            ))}
        </span>
      )}
    </button>
  );
});
