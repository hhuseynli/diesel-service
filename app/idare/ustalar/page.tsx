import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { sql } from "drizzle-orm";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { Icon } from "@/app/_ui/Icon";
import { Notice } from "@/app/_ui/Notice";
import { TabletBar } from "@/app/_ui/TabletBar";
import { getDb } from "@/lib/db/client";
import { formatDate } from "@/lib/format";
import { Money, Rate } from "@/lib/money";
import { equalShare, isMonth, PAY_KINDS, payOverview, type PayScheme } from "@/lib/payroll";
import { requirePayAccess } from "../access";
import { payScheme } from "../actions";

// Təmirçilər və ödəniş (plan 04b): each usta's pay scheme in force, a new scheme from a
// date on, and the services he finished in the month with his share of each (U3-U5).

export default async function PayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePayAccess();
  const query = await searchParams;
  const t = await getTranslations("pay");
  const tu = await getTranslations("ui");
  const db = getDb();
  const { rows } = await db.execute<{ month: string; start: string }>(sql`
    SELECT to_char(baku_date(), 'YYYY-MM') AS month,
           date_trunc('month', baku_date())::date::text AS start`);
  const current = rows[0]!;
  const month = isMonth(query.ay ?? "") ? query.ay! : current.month;
  const [year, monthNo] = month.split("-") as [string, string];
  const ustas = await payOverview(db, month);
  const summary = (s: PayScheme) =>
    t(`summary.${s.kind}`, {
      salary: s.monthlySalary ? Money.parse(s.monthlySalary).formatAz() : "",
      rate: s.commissionRate ? Rate.parse(s.commissionRate).formatAz() : "",
    });

  return (
    <>
      <TabletBar back={{ href: "/", label: tu("back") }} title={t("title")} />
      <main className="frame">
        <div className="office">
          <div className="inline">
            <Link className="btn outline sm" href={`/idare/ustalar?ay=${shift(month, -1)}`}>
              {t("prevMonth")}
            </Link>
            <strong>{t("monthTitle", { month: t(`months.m${monthNo}`), year })}</strong>
            <Link className="btn outline sm" href={`/idare/ustalar?ay=${shift(month, 1)}`}>
              {t("nextMonth")}
            </Link>
            <span className="grow" />
            <Link className="btn primary sm" href="/idare/bolgu">
              {t("toSplits")}
            </Link>
          </div>
          <Notice title={t("priceNoteTitle")}>{t("priceNote")}</Notice>
          {ustas.map((u) => (
            <section key={u.id} className="panel tight" data-testid="usta">
              <span className="panel-head">
                <h2 className="h-panel">{u.name}</h2>
                <span className="small muted">
                  {u.inForce
                    ? `${summary(u.inForce)} · ${t("since", { date: formatDate(u.inForce.effectiveFrom) })}`
                    : t("noScheme")}
                </span>
              </span>
              {query.usta === u.id && <ErrorNote code={query.e} />}

              <span className="label">{t("finished")}</span>
              {u.services.length === 0 ? (
                <span className="small muted">{t("noFinished")}</span>
              ) : (
                <ul className="rows">
                  {u.services.map((s) => (
                    <li key={s.serviceId} className="line">
                      <span>
                        {s.description}
                        <Link className="tiny muted" href={`/is/${s.jobId}`}>
                          {t("jobLine", { number: s.jobNumber, date: formatDate(s.doneOn) })}
                        </Link>
                      </span>
                      <span className="small">
                        {s.share
                          ? t("share", { share: Rate.parse(s.share).formatAz() })
                          : s.ustas > 1
                            ? t("equalShare", {
                                share: equalShare(s.ustas).formatAz(),
                              })
                            : t("share", { share: "100" })}
                      </span>
                      <span className="small muted">
                        {s.commission
                          ? t("amount", { amount: Money.parse(s.commission).formatAz() })
                          : t("notPriced")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <details>
                <summary className="label">{t("newScheme")}</summary>
                <form action={payScheme} className="col" style={{ gap: 12, marginTop: 12 }}>
                  <input type="hidden" name="userId" value={u.id} />
                  <input type="hidden" name="month" value={month} />
                  <div className="chips">
                    {PAY_KINDS.map((kind) => (
                      <label key={kind} className="chip">
                        <input
                          type="radio"
                          name="kind"
                          value={kind}
                          defaultChecked={kind === (u.inForce?.kind ?? "SALARY_COMMISSION")}
                          required
                        />
                        <Icon name="check" size={16} stroke={2.4} />
                        {t(`kind.${kind}`)}
                      </label>
                    ))}
                  </div>
                  <div className="grid-2">
                    <div className="field">
                      <label htmlFor={`salary-${u.id}`}>{t("salary")}</label>
                      <input
                        id={`salary-${u.id}`}
                        className="input"
                        name="salary"
                        inputMode="decimal"
                        defaultValue={
                          u.inForce?.monthlySalary
                            ? Money.parse(u.inForce.monthlySalary).formatAz()
                            : ""
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={`rate-${u.id}`}>{t("rate")}</label>
                      <input
                        id={`rate-${u.id}`}
                        className="input"
                        name="rate"
                        inputMode="decimal"
                        defaultValue={
                          u.inForce?.commissionRate
                            ? Rate.parse(u.inForce.commissionRate).formatAz()
                            : ""
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={`from-${u.id}`}>{t("effectiveFrom")}</label>
                      <input
                        id={`from-${u.id}`}
                        className="input"
                        name="effectiveFrom"
                        type="date"
                        min={current.start}
                        defaultValue={current.start}
                        required
                      />
                    </div>
                  </div>
                  <span className="small muted">{t("schemeHint")}</span>
                  <button type="submit" className="btn primary">
                    {tu("save")}
                  </button>
                </form>
              </details>

              {u.schemes.length > (u.inForce ? 1 : 0) && (
                <details>
                  <summary className="small muted">{t("history")}</summary>
                  <ul className="rows">
                    {u.schemes.map((s) => (
                      <li key={s.effectiveFrom} className="line small">
                        <span>{summary(s)}</span>
                        <span className="muted">
                          {t("since", { date: formatDate(s.effectiveFrom) })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          ))}
        </div>
      </main>
    </>
  );
}

/** YYYY-MM moved by whole months. */
function shift(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
