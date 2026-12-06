import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { StatusBadge } from "@/app/_ui/StatusBadge";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { formatDateTime } from "@/lib/format";
import { jobHistoryList } from "@/lib/intake/panel";
import { ListTop } from "../_pos/ListTop";
import { Shell } from "../_pos/Shell";

// Tarixçə (plan 04c, K12): jobs whose car has left, closed or cancelled, newest first; by
// job number, VIN or plate. Each opens its full job card. `?gun=bu-gun` is the board's
// "Bu gün təhvil": only the cars that left today, the ones the board counted (plan 04d, D9).

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; gun?: string }>;
}) {
  await requireSessionUser();
  const { q = "", gun } = await searchParams;
  const today = gun === "bu-gun";
  const rows = await jobHistoryList(getDb(), q, { today });
  const t = await getTranslations("panel.lists");
  const tc = await getTranslations("panel.card");
  return (
    <Shell active="history">
      <ListTop title={today ? t("today") : t("history")} q={q} action="/tarixce" />
      <div className="plist">
        {today && (
          <p className="plist-scope">
            <Link href="/tarixce" className="link-btn">
              {t("allHistory")}
            </Link>
          </p>
        )}
        {rows.length === 0 ? (
          <p className="muted">{today ? t("noneToday") : t("none")}</p>
        ) : (
          <table className="ptable">
            <thead>
              <tr>
                <th>{t("job")}</th>
                <th>{t("plate")}</th>
                <th>{t("vehicle")}</th>
                <th>{t("client")}</th>
                <th>{t("status")}</th>
                <th>{t("date")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="history-row">
                  <td className="mono">
                    <Link href={`/is/${r.id}`}>{r.number}</Link>
                  </td>
                  <td className="num">
                    <strong>{r.plate ?? tc("noPlate")}</strong>
                  </td>
                  <td>{r.vehicle}</td>
                  <td>{r.client}</td>
                  <td>
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="num">{formatDateTime(r.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
