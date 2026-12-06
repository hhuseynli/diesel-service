import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { initials } from "@/lib/format";
import { ustaLoads, type UstaLoad } from "@/lib/intake/panel";
import { LANE_OF } from "@/lib/jobs/board";
import { Shell } from "../_pos/Shell";

// Ustalar (plan 04c, K12): who is working on what, and who is free. An usta is on a job as
// its lead or on one of its services; jobs that left the workshop are not counted. Only the
// cars he can work on now are his load (plan 04d, D9): a car waiting on the warehouse, the
// client, parts or management is listed apart, muted, so an usta with none is "Boşdur".

export default async function UstasPage() {
  await requireSessionUser();
  const loads = await ustaLoads(getDb());
  const t = await getTranslations("panel.ustas");
  const ts = await getTranslations("status");
  const tc = await getTranslations("panel.card");
  const row = (j: UstaLoad["jobs"][number]) => (
    <li key={j.id}>
      <Link href={`/isler?id=${j.id}`} data-tint={LANE_OF[j.status] ?? "left"}>
        <strong className="num">{j.plate ?? tc("noPlate")}</strong>
        <span className="muted">{j.vehicle}</span>
        <span>{ts(j.status)}</span>
      </Link>
    </li>
  );
  return (
    <Shell active="ustas">
      <header className="ptop">
        <h1 className="ptop-title">{t("title")}</h1>
      </header>
      <div className="plist">
        {loads.length === 0 && <p className="muted">{t("none")}</p>}
        <div className="pustas">
          {loads.map((u) => (
            <section
              key={u.id}
              className="pusta"
              aria-labelledby={`u-${u.id}`}
              data-testid="usta-load"
            >
              <h2 id={`u-${u.id}`} className="pusta-head">
                <span className="avatar">{initials(u.name)}</span>
                {u.name}
                <span className={u.jobs.length === 0 ? "pill green" : "pill"}>
                  {u.jobs.length === 0 ? t("free") : t("jobs", { n: u.jobs.length })}
                </span>
              </h2>
              {u.jobs.length > 0 && <ul>{u.jobs.map(row)}</ul>}
              {u.waiting.length > 0 && (
                <div className="pusta-waiting" title={t("waitingHint")}>
                  <span className="muted small">{t("waiting", { n: u.waiting.length })}</span>
                  <ul>{u.waiting.map(row)}</ul>
                </div>
              )}
            </section>
          ))}
        </div>
      </div>
    </Shell>
  );
}
