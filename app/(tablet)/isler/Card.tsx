"use client";

import { memo, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@/app/_ui/Icon";
import { STATUS_FAMILY, STATUS_ICON } from "@/app/_ui/StatusBadge";
import { VehicleImage } from "@/app/_ui/VehicleImage";
import { durationParts, initials } from "@/lib/format";
import { STATUS_FLAGS, type Flag, type Lane, type Tone, type WaitOn } from "@/lib/jobs/board";
import type { PanelCard } from "@/lib/intake/panel";
import type { JobStatus } from "@/lib/jobs/types";

// One car on the board (plan 04c, K3, K6), two dense lines: the vehicle's picture, the plate
// and the time in this step, with whom the car waits on beside it (plan 04d, D4); then the usta,
// the car's own status where its lane does not already say it, and its flags (icon and
// text). A third line says why, when there is a reason: the part it waits for, or what the
// failed check found (D9). Photos live in the detail panel. The card is a button; dragging
// it is never the only way to move it. The picture replaces the make and model, which stay in
// the card's accessible name (plan 04e, V3); a car with neither shows its client instead.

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
  qcFailed: "error",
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
  /** Whom the car waits on, when its next step is not the formen's (plan 04d, D4). */
  waitOn: Exclude<WaitOn, "closed"> | null;
  /** Why: the part it waits for, or what the failed check found (plan 04d, D9). */
  note: { kind: "parts" | "qc"; text: string | null } | null;
}

export const Card = memo(function Card({
  view,
  lane,
  selected,
  dimmed,
  flash,
  changed,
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
  /** Changed since the formen last opened it, here or on another tablet (plan 04d, D9). */
  changed: boolean;
  focusable: boolean;
  laneLabel: string;
  onOpen: (id: string) => void;
  onPointerDown: (e: PointerEvent<HTMLElement>, id: string) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>, id: string) => void;
}) {
  const t = useTranslations("panel");
  const ts = useTranslations("status");
  const td = useTranslations("ui.durationShort");
  const { card, flags, tone, minutes, vinTail, waitOn, note } = view;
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
  // "Boksda deyil" is a filter, not a flag on every waiting car (plan 04d, D3). The timer
  // already names management for a held car, and the third line a failed check's notes.
  const shown = flags.filter(
    (f) =>
      f !== "late" &&
      f !== "noUsta" &&
      f !== "noBay" &&
      !(f === "held" && waitOn === "management") &&
      !(f === "qcFailed" && note?.text) &&
      !STATUS_FLAGS.includes(f),
  );
  const state = tag ? ts(tag) : laneLabel;
  const who = waitOn ? t(`waitOn.${waitOn}`) : null;
  const why = note?.text
    ? note.kind === "qc"
      ? t("card.qcNote", { notes: note.text })
      : note.text
    : null;
  const label = [
    t("card.label", { plate, vehicle: vehicle || card.client, step: state, time }),
    who && t("card.waits", { who }),
    why,
    changed && t("card.changed"),
  ]
    .filter(Boolean)
    .join(". ");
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
      data-changed={changed || undefined}
      tabIndex={focusable ? 0 : -1}
      aria-pressed={selected}
      aria-label={label}
      onClick={() => onOpen(card.id)}
      onPointerDown={(e) => onPointerDown(e, card.id)}
      onKeyDown={(e) => onKeyDown(e, card.id)}
    >
      <VehicleImage
        make={card.make}
        model={card.model}
        year={card.year}
        size="card"
        className="pc-pic"
      />
      <span className={card.plate ? "pc-plate" : "pc-plate none"}>{plate}</span>
      {!card.make && !card.model && <span className="pc-vehicle">{card.client}</span>}
      <span className={`pc-time ${tone}`} data-testid="card-time">
        {tone !== "none" && <Icon name={TONE_ICON[tone]} size={15} />}
        {who && <span className="pc-who">{who}</span>}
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
      {why && (
        <span className={`pc-note ${note!.kind}`} data-testid="card-note">
          <Icon name={note!.kind === "qc" ? "error" : "box"} size={15} />
          <span>{why}</span>
        </span>
      )}
    </button>
  );
});
