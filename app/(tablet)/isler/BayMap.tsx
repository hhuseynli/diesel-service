"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@/app/_ui/Icon";
import { durationParts, initials } from "@/lib/format";
import { STEP_OF } from "@/lib/jobs/board";
import type { Bay } from "@/lib/intake/panel";
import type { CardView } from "./Card";

// The workshop floor (plan 04c, K9), as CloPOS draws a restaurant's tables: each bay or lift
// at its place, the car on it in its step's colour, its usta and its time; a free bay is
// visibly free. Tapping a car opens the same detail panel as the board.

export function BayMap({
  bays,
  views,
  selectedId,
  onOpen,
}: {
  bays: Bay[];
  views: Map<string, CardView>;
  selectedId: string | null;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations("panel");
  const tp = useTranslations("job.progress");
  const td = useTranslations("ui.durationShort");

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

  return (
    <div className="pbays">
      <div
        className="pbays-grid"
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
          if (!v) {
            return (
              <div
                key={b.id}
                className="pbay free"
                style={area}
                aria-label={t("bays.label", { name: b.name, state: t("bays.free") })}
              >
                <span className="pbay-code">{b.code}</span>
                <span className="pbay-kind">{kind}</span>
                <span className="pbay-free">{t("bays.free")}</span>
              </div>
            );
          }
          const d = durationParts(v.minutes);
          const step = STEP_OF[v.card.status];
          return (
            <button
              key={b.id}
              type="button"
              className="pbay"
              data-tint={step}
              data-selected={selectedId === v.card.id || undefined}
              style={area}
              onClick={() => onOpen(v.card.id)}
              aria-label={t("bays.label", {
                name: b.name,
                state: `${v.card.plate ?? t("card.noPlate")}, ${tp(`p${step}`)}`,
              })}
            >
              <span className="pbay-head">
                <span className="pbay-code">{b.code}</span>
                <span className="pbay-step">{tp(`p${step}`)}</span>
              </span>
              <span className="pbay-plate">{v.card.plate ?? t("card.noPlate")}</span>
              <span className="pbay-vehicle">
                {[v.card.make, v.card.model].filter(Boolean).join(" ")}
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
                  {td(d.key, d.values)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {waiting.length > 0 && (
        <section className="pbays-waiting" aria-labelledby="pbays-waiting">
          <h2 id="pbays-waiting">
            {t("bays.waiting")} <span className="num muted">{waiting.length}</span>
          </h2>
          <ul>
            {waiting.map((v) => (
              <li key={v.card.id}>
                <button
                  type="button"
                  className="pbay-chip"
                  data-tint={STEP_OF[v.card.status]}
                  data-selected={selectedId === v.card.id || undefined}
                  onClick={() => onOpen(v.card.id)}
                >
                  <strong>{v.card.plate ?? t("card.noPlate")}</strong>
                  <span className="muted">{tp(`p${STEP_OF[v.card.status]}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
