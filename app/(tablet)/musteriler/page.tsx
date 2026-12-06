import { getTranslations } from "next-intl/server";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { formatDate } from "@/lib/format";
import { clientList } from "@/lib/intake/panel";
import { ListTop } from "../_pos/ListTop";
import { Shell } from "../_pos/Shell";

// Müştərilər (plan 04c, K12): clients by name, phone or VÖEN; read only.

export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireSessionUser();
  const { q = "" } = await searchParams;
  const rows = await clientList(getDb(), q);
  const t = await getTranslations("panel.lists");
  return (
    <Shell active="clients">
      <ListTop title={t("clients")} q={q} action="/musteriler" />
      <div className="plist">
        {rows.length === 0 ? (
          <p className="muted">{t("none")}</p>
        ) : (
          <table className="ptable">
            <thead>
              <tr>
                <th>{t("name")}</th>
                <th>{t("phone")}</th>
                <th>{t("voen")}</th>
                <th>{t("visits")}</th>
                <th>{t("lastVisit")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td>
                    <strong>{c.name}</strong>
                    <br />
                    <span className="muted small">{t(`kind.${c.kind}`)}</span>
                  </td>
                  <td className="num">{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : ""}</td>
                  <td className="num">{c.voen ?? ""}</td>
                  <td className="num">{c.visits}</td>
                  <td className="num">{c.lastVisit ? formatDate(c.lastVisit) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
