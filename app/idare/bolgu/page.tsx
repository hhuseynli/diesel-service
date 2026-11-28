import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { TabletBar } from "@/app/_ui/TabletBar";
import { getDb } from "@/lib/db/client";
import { Rate } from "@/lib/money";
import { servicesToSplit } from "@/lib/payroll";
import { requirePayAccess } from "../access";
import { serviceSplit } from "../actions";

// İşlərin bölgüsü (plan 04b, U2): services with more than one usta, the ones without a
// split first. Shares are percentages adding up to 100; "Bərabər böl" clears them.

export default async function SplitPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requirePayAccess();
  const query = await searchParams;
  const t = await getTranslations("pay");
  const tu = await getTranslations("ui");
  const rows = await servicesToSplit(getDb());

  return (
    <>
      <TabletBar back={{ href: "/idare/ustalar", label: t("title") }} title={t("splitTitle")} />
      <main className="frame">
        <div className="office">
          <span className="small muted">{t("splitHint")}</span>
          {rows.length === 0 && <span className="muted">{t("noSplits")}</span>}
          {rows.map((r) => (
            <form
              key={r.serviceId}
              action={serviceSplit}
              className="panel tight"
              data-testid="split"
            >
              <input type="hidden" name="serviceId" value={r.serviceId} />
              <span className="panel-head">
                <h2 className="h-panel">{r.description}</h2>
                <span className={r.splitSet ? "pill green" : "pill amber"}>
                  {r.splitSet ? t("splitSet") : t("splitPending")}
                </span>
              </span>
              <Link className="small" href={`/is/${r.jobId}`}>
                {r.jobNumber}
              </Link>
              {query.s === r.serviceId && <ErrorNote code={query.e} />}
              <div className="grid-2">
                {r.ustas.map((u) => (
                  <div key={u.id} className="field">
                    <label htmlFor={`share-${r.serviceId}-${u.id}`}>{u.name}</label>
                    <input
                      id={`share-${r.serviceId}-${u.id}`}
                      className="input"
                      name={`share:${u.id}`}
                      inputMode="decimal"
                      placeholder={Rate.parse((100 / r.ustas.length).toFixed(2)).formatAz()}
                      defaultValue={u.share ? Rate.parse(u.share).formatAz() : ""}
                      aria-label={t("shareOf", { name: u.name })}
                    />
                  </div>
                ))}
              </div>
              <div className="btn-row">
                {r.splitSet && (
                  <button
                    type="submit"
                    name="equal"
                    value="1"
                    className="btn outline"
                    formNoValidate
                  >
                    {t("equal")}
                  </button>
                )}
                <button type="submit" className="btn primary">
                  {tu("save")}
                </button>
              </div>
            </form>
          ))}
        </div>
      </main>
    </>
  );
}
