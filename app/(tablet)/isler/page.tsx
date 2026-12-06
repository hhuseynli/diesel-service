import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Duration } from "@/app/_ui/Duration";
import { Icon } from "@/app/_ui/Icon";
import { Plate } from "@/app/_ui/Plate";
import { STEPS, STEP_STATUSES } from "@/app/_ui/progress";
import { TabletBar } from "@/app/_ui/TabletBar";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { boardCards } from "@/lib/intake/queries";

// The job board (spec 01, 3.1; plan 04, C31): one row per step of the job card's step bar,
// cards longest waiting first; a card waiting longer than `job_board_amber_hours` turns
// amber. A card shows only what finds the car: plate, make and model, mechanic, time.

export default async function BoardPage() {
  await requireSessionUser();
  const t = await getTranslations("board");
  const ts = await getTranslations("status");
  const tp = await getTranslations("job.progress");
  const cards = await boardCards(getDb());

  return (
    <>
      <TabletBar>
        <Link href="/qebul" className="btn primary">
          <Icon name="qr" size={24} />
          {t("receive")}
        </Link>
        <Link href="/qebul?m=vin" className="btn outline">
          <Icon name="plus" />
          {t("newCar")}
        </Link>
      </TabletBar>
      <main className="board">
        {STEPS.map((step) => {
          const codes = STEP_STATUSES[step];
          const inLane = cards.filter((c) => codes.includes(c.status));
          return (
            <section key={step} className="lane" aria-label={tp(`p${step}`)}>
              <div className="lane-head">
                <span className="lane-title">
                  <h2>{tp(`p${step}`)}</h2>
                  <span className="count">{inLane.length}</span>
                </span>
                {codes.length > 1 && (
                  <span className="lane-sub">
                    {codes.map((code) => (
                      <span key={code} data-testid={`count-${code}`}>
                        {ts(code)}
                        <b>{inLane.filter((c) => c.status === code).length}</b>
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <div className="lane-cards">
                {inLane.length === 0 && <span className="lane-empty">{t("laneEmpty")}</span>}
                {inLane.map((c) => (
                  <Link
                    key={c.id}
                    href={`/is/${c.id}`}
                    className={c.late ? "jcard late" : "jcard"}
                    data-testid="job-card"
                    data-status={c.status}
                  >
                    <span className="jcard-title">
                      {[c.make, c.model].filter(Boolean).join(" ") || c.client}
                    </span>
                    <span className="jcard-row">
                      <Plate plate={c.plate} size="sm" />
                      <span className="jcard-mech">
                        <Icon name="wrench" size={14} />
                        <span className="ellipsis">{c.mechanic ?? t("noMechanic")}</span>
                      </span>
                      <span className="jcard-time" title={c.late ? t("late") : undefined}>
                        {c.late && <Icon name="warn" size={14} stroke={2.4} />}
                        <Duration minutes={c.minutesInStatus} />
                      </span>
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          );
        })}
      </main>
    </>
  );
}
