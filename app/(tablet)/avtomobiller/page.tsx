import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { requireSessionUser } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { vehicleList } from "@/lib/intake/panel";
import { ListTop } from "../_pos/ListTop";
import { Shell } from "../_pos/Shell";

// Avtomobillər (plan 04c, K12): cars by VIN, plate or make. The VIN identifies the car; the
// plate is only for reading (spec 00, 3a). A car in the workshop opens on the board.

export default async function VehiclesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireSessionUser();
  const { q = "" } = await searchParams;
  const rows = await vehicleList(getDb(), q);
  const t = await getTranslations("panel.lists");
  const tc = await getTranslations("panel.card");
  return (
    <Shell active="vehicles">
      <ListTop title={t("vehicles")} q={q} action="/avtomobiller" />
      <div className="plist">
        {rows.length === 0 ? (
          <p className="muted">{t("none")}</p>
        ) : (
          <table className="ptable">
            <thead>
              <tr>
                <th>{t("plate")}</th>
                <th>{t("vehicle")}</th>
                <th>{t("vin")}</th>
                <th>{t("client")}</th>
                <th>{t("visits")}</th>
                <th>{t("open")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.id}>
                  <td className="num">
                    <strong>{v.plate ?? tc("noPlate")}</strong>
                  </td>
                  <td>
                    {v.vehicle}
                    {v.year ? ` ${v.year}` : ""}
                  </td>
                  <td className="mono">{v.vin}</td>
                  <td>{v.client ?? ""}</td>
                  <td className="num">{v.visits}</td>
                  <td>
                    {v.openJobId && <Link href={`/isler?id=${v.openJobId}`}>{t("open")}</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
