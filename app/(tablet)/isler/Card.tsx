"use client";

import { memo, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/_ui/Icon";
import { STATUS_FAMILY, STATUS_ICON } from "@/app/_ui/StatusBadge";
import { durationParts, initials } from "@/lib/format";
import { STATUS_FLAGS, type Flag, type Lane, type Tone } from "@/lib/jobs/board";
import type { PanelCard } from "@/lib/intake/panel";
import type { JobStatus } from "@/lib/jobs/types";

// One car on the board (plan 04c, K3, K6), two dense lines: the plate, the vehicle and the
// time in this step; then the usta, the car's own status where its lane does not already
// say it, and its flags (icon and text). Photos live in the detail panel. The card is a
// button; dragging it is never the only way to move it.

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
  noBay: "map",
};

// The timer's colour is never alone: its icon changes with it (K5).
const TONE_ICON: Record<Exclude<Tone, "none">, IconName> = {
  calm: "clock",
  amber: "hourglass",
  red: "warn",
};

/** The status a lane already names; any other status shows as a tag on the card. */
const LANE_STATUS: Record<Lane, JobStatus | null> = {
  intake: "QEBUL",
  waiting: null,
  work: "TEMIRDE",
  ready: "HAZIR",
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
  lane,
  selected,
  dimmed,
  flash,
  focusable,
  laneLabel,
  onOpen,
  onPointerDown,
  onKeyDown,
}: {
  view: CardView;
  lane: Lane;
  selected: boolean;
  dimmed: boolean;
  flash: boolean;
  focusable: boolean;
  laneLabel: string;
  onOpen: (id: string) => void;
  onPointerDown: (e: PointerEvent<HTMLElement>, id: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>, id: string) => void;
}) {
  const t = useTranslations("panel");
  const ts = useTranslations("status");
  const td = useTranslations("ui.durationShort");
  const { card, flags, tone, minutes, vinTail } = view;
  const vehicle = [card.make, card.model, card.year].filter(Boolean).join(" ");
  const d = durationParts(minutes);
  const time = td(d.key, d.values);
  // A narrow lane shows only the largest unit ("2 s"); the panel has the exact time.
  const lead =
    d.key === "hoursMin" || d.key === "daysHours"
      ? td(d.key === "hoursMin" ? "hours" : "days", d.values)
      : null;
  const plate = card.plate ?? t("card.noPlate");
  const tag = LANE_STATUS[lane] === card.status ? null : card.status;
  // "Boksda deyil" is a filter, not a flag on every waiting car (plan 04d, D3).
  const shown = flags.filter(
    (f) => f !== "late" && f !== "noUsta" && f !== "noBay" && !STATUS_FLAGS.includes(f),
  );
  const state = tag ? ts(tag) : laneLabel;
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
      aria-label={t("card.label", { plate, vehicle: vehicle || card.client, step: state, time })}
      onClick={() => onOpen(card.id)}
      onPointerDown={(e) => onPointerDown(e, card.id)}
      onKeyDown={(e) => onKeyDown(e, card.id)}
    >
      <span className={card.plate ? "pc-plate" : "pc-plate none"}>{plate}</span>
      <span className="pc-vehicle">{vehicle || card.client}</span>
      <span className={`pc-time ${tone}`}>
        {tone !== "none" && <Icon name={TONE_ICON[tone]} size={15} />}
        <span className={lead ? "t-full" : undefined}>{time}</span>
        {lead && <span className="t-lead">{lead}</span>}
      </span>
      <span className="pc-meta">
        {card.mechanic ? (
          <span className="pc-usta">
            <span className="avatar xs">{initials(card.mechanic)}</span>
            <span className="pc-usta-name">{card.mechanic.split(" ")[0]}</span>
          </span>
        ) : (
          <span className="flag noUsta">
            <Icon name="user" size={15} />
            {t("flags.noUsta")}
          </span>
        )}
        {tag && (
          <span className={`status sm fam-${STATUS_FAMILY[tag]} pc-tag`}>
            <Icon name={STATUS_ICON[tag]} size={14} />
            {ts(tag)}
          </span>
        )}
        {shown.map((f) => (
          <span key={f} className={`flag ${f}`}>
            <Icon name={FLAG_ICON[f]} size={15} />
            {t(`flags.${f}`)}
          </span>
        ))}
        {card.bay && <span className="pc-bay">{t("card.bay", { code: card.bay })}</span>}
        {vinTail && <span className="pc-vin">{t("card.vinTail", { tail: vinTail })}</span>}
      </span>
    </button>
  );
});
