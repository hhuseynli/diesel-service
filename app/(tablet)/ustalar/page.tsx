import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { initials } from "@/lib/format";
import { ustaLoads } from "@/lib/intake/panel";
import { STEP_OF } from "@/lib/jobs/board";
import { Shell } from "../_pos/Shell";

// Ustalar (plan 04c, K12): who is working on what, and who is free. An usta is on a job as
// its usta or on one of its services; jobs that left the workshop are not counted.

export default async function UstasPage() {
  await requireSessionUser();
  const loads = await ustaLoads(getDb());
  const t = await getTranslations("panel.ustas");
  const tp = await getTranslations("job.progress");
  const tc = await getTranslations("panel.card");
  return (
    <Shell active="ustas">
      <header className="ptop">
        <h1 className="ptop-title">{t("title")}</h1>
      </header>
      <div className="plist">
        {loads.length === 0 && <p className="muted">{t("none")}</p>}
        <div className="pustas">
          {loads.map((u) => (
            <section key={u.id} className="pusta" aria-labelledby={`u-${u.id}`}>
              <h2 id={`u-${u.id}`} className="pusta-head">
                <span className="avatar">{initials(u.name)}</span>
                {u.name}
                <span className={u.jobs.length === 0 ? "pill green" : "pill"}>
                  {u.jobs.length === 0 ? t("free") : t("jobs", { n: u.jobs.length })}
                </span>
              </h2>
              {u.jobs.length > 0 && (
                <ul>
                  {u.jobs.map((j) => (
                    <li key={j.id}>
                      <Link href={`/isler?id=${j.id}`} data-tint={STEP_OF[j.status]}>
                        <strong className="num">{j.plate ?? tc("noPlate")}</strong>
                        <span className="muted">{j.vehicle}</span>
                        <span>{tp(`p${STEP_OF[j.status]}`)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </div>
    </Shell>
  );
}
