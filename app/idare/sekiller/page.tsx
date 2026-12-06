import { getTranslations } from "next-intl/server";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { Icon } from "@/app/_ui/Icon";
import { Notice } from "@/app/_ui/Notice";
import { TabletBar } from "@/app/_ui/TabletBar";
import { getDb } from "@/lib/db/client";
import { formatDate } from "@/lib/format";
import { vehicleKind } from "@/lib/vehicles/kind";
import { modelImages, modelsWithoutImage, type ModelImageRow } from "@/lib/vehicles/model-images";
import { requireModelImageAccess } from "../access";
import { modelImage, retireModelImageAction } from "../actions";

// Model şəkilləri (plan 04e, V2): the workshop's own picture of each make and model, shown on
// the board's cards, the panel, the bay map and intake. The models on record without one
// come first, each with its own upload; then the pictures in use, each replaced or taken
// down (made inactive, never deleted). Stored as attachments, like the intake photos.

const ACCEPT = "image/jpeg,image/png,image/webp";

export default async function ModelImagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  await requireModelImageAccess();
  const query = await searchParams;
  const t = await getTranslations("images");
  const tu = await getTranslations("ui");
  const db = getDb();
  const [active, missing] = await Promise.all([modelImages(db), modelsWithoutImage(db)]);
  const years = (r: ModelImageRow) =>
    r.yearFrom && r.yearTo
      ? t("years", { from: r.yearFrom, to: r.yearTo })
      : r.yearFrom
        ? t("fromYear", { from: r.yearFrom })
        : r.yearTo
          ? t("toYear", { to: r.yearTo })
          : t("allYears");
  /** The file and its button; the make, model and years come in hidden fields. */
  const upload = (id: string, label: string) => (
    <>
      <input id={id} type="file" name="photo" accept={ACCEPT} required aria-label={t("photo")} />
      <button type="submit" className="btn outline sm">
        <Icon name="upload" size={18} />
        {label}
      </button>
    </>
  );

  return (
    <>
      <TabletBar back={{ href: "/", label: tu("back") }} title={t("title")} />
      <main className="frame">
        <div className="office">
          <Notice title={t("hintTitle")}>{t("hint")}</Notice>
          <ErrorNote code={query.e} />
          {(query.ok === "saved" || query.ok === "retired") && (
            <Notice kind="success" role="status" title={t(query.ok)} />
          )}

          <section className="panel tight" data-testid="model-missing">
            <span className="panel-head">
              <h2 className="h-panel">{t("missingTitle")}</h2>
              <span className="count">{missing.length}</span>
            </span>
            {missing.length === 0 ? (
              <span className="small muted">{t("missingNone")}</span>
            ) : (
              <ul className="col">
                {missing.map((m, i) => (
                  <li key={`${m.make}|${m.model}`} className="model-row">
                    <span className="model-thumb vimg" aria-hidden="true">
                      <Icon name={vehicleKind(m.make, m.model)} size={36} stroke={1.6} />
                    </span>
                    <span className="col" style={{ gap: 2 }}>
                      <strong>
                        {m.make} {m.model}
                      </strong>
                      <span className="small muted">{t("vehicles", { n: m.vehicles })}</span>
                    </span>
                    <form action={modelImage}>
                      <input type="hidden" name="make" value={m.make} />
                      <input type="hidden" name="model" value={m.model} />
                      {upload(`missing-${i}`, t("upload"))}
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel tight">
            <h2 className="h-panel">{t("newTitle")}</h2>
            <form action={modelImage} className="col" style={{ gap: 12 }} data-testid="model-new">
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="mi-make">{t("make")}</label>
                  <input id="mi-make" className="input" name="make" required maxLength={60} />
                </div>
                <div className="field">
                  <label htmlFor="mi-model">{t("model")}</label>
                  <input id="mi-model" className="input" name="model" required maxLength={60} />
                  <span className="small muted">{t("modelHint")}</span>
                </div>
                <div className="field">
                  <label htmlFor="mi-from">{t("yearFrom")}</label>
                  <input
                    id="mi-from"
                    className="input"
                    name="yearFrom"
                    inputMode="numeric"
                    pattern="\d{4}"
                    maxLength={4}
                  />
                </div>
                <div className="field">
                  <label htmlFor="mi-to">{t("yearTo")}</label>
                  <input
                    id="mi-to"
                    className="input"
                    name="yearTo"
                    inputMode="numeric"
                    pattern="\d{4}"
                    maxLength={4}
                  />
                  <span className="small muted">{t("yearsHint")}</span>
                </div>
              </div>
              <div className="field">
                <label htmlFor="mi-photo">{t("photo")}</label>
                <input id="mi-photo" type="file" name="photo" accept={ACCEPT} required />
              </div>
              <button type="submit" className="btn primary" style={{ alignSelf: "flex-start" }}>
                <Icon name="upload" size={18} />
                {t("upload")}
              </button>
            </form>
          </section>

          <section className="panel tight" data-testid="model-active">
            <span className="panel-head">
              <h2 className="h-panel">{t("activeTitle")}</h2>
              <span className="count">{active.length}</span>
            </span>
            {active.length === 0 ? (
              <span className="small muted">{t("activeNone")}</span>
            ) : (
              <ul className="col">
                {active.map((r) => (
                  <li key={r.id} className="model-row" data-testid="model-image">
                    {/* eslint-disable-next-line @next/next/no-img-element -- served by /fayl */}
                    <img className="model-thumb" src={`/fayl/${r.attachmentId}`} alt="" />
                    <span className="col" style={{ gap: 2 }}>
                      <strong>
                        {r.make} {r.model}
                      </strong>
                      <span className="small">
                        {t("yearsAndVehicles", { years: years(r), n: r.vehicles })}
                      </span>
                      <span className="small muted">
                        {t("uploadedBy", { by: r.by, date: formatDate(r.at) })}
                      </span>
                    </span>
                    <span className="col" style={{ gap: 8, alignItems: "flex-end" }}>
                      <form action={modelImage}>
                        <input type="hidden" name="make" value={r.make} />
                        <input type="hidden" name="model" value={r.model} />
                        <input type="hidden" name="yearFrom" value={r.yearFrom ?? ""} />
                        <input type="hidden" name="yearTo" value={r.yearTo ?? ""} />
                        {upload(`replace-${r.id}`, t("replace"))}
                      </form>
                      <form action={retireModelImageAction}>
                        <input type="hidden" name="id" value={r.id} />
                        <button type="submit" className="btn neutral sm">
                          {t("retire")}
                        </button>
                      </form>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
