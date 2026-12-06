import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ErrorNote } from "@/app/_ui/ErrorNote";
import { Icon } from "@/app/_ui/Icon";
import { Notice } from "@/app/_ui/Notice";
import { TabletBar } from "@/app/_ui/TabletBar";
import { getDb } from "@/lib/db/client";
import { formatDate } from "@/lib/format";
import { commonsClient, type CommonsPhoto } from "@/lib/vehicles/commons";
import type { PictureCredit } from "@/lib/vehicles/credit";
import { vehicleKind } from "@/lib/vehicles/kind";
import { modelImages, modelsWithoutImage } from "@/lib/vehicles/model-images";
import { requireModelImageAccess } from "../access";
import { modelImage, pickCommonsPhoto, retireModelImageAction } from "../actions";

// Model şəkilləri (plan 04e, V2; plan 04f, M2, M3): the workshop's own picture of each make
// and model, shown on the board's cards, the panel, the bay map and intake. The models on
// record without one come first, each with its own upload; then the pictures in use, each
// replaced or taken down (made inactive, never deleted). Stored as attachments, like the
// intake photos. Each model can also be searched on Wikimedia Commons: management sees up
// to 12 free photos with author and licence and picks one, stored with its credit.

const ACCEPT = "image/jpeg,image/png,image/webp";
/** Between the parts of a credit line. */
const SEP = " · ";

/** The model a Commons search is for, from the page's address (?wm, wmm, wmf, wmt, q). */
interface CommonsTarget {
  make: string;
  model: string;
  yearFrom: number | null;
  yearTo: number | null;
  query: string;
}

function commonsTarget(q: Record<string, string | undefined>): CommonsTarget | null {
  const make = (q.wm ?? "").trim().slice(0, 60);
  const model = (q.wmm ?? "").trim().slice(0, 60);
  if (!make || !model) return null;
  const year = (v: string | undefined) => (v && /^\d{4}$/.test(v) ? Number(v) : null);
  const query = (q.q ?? "").trim().slice(0, 100) || `${make} ${model}`;
  return { make, model, yearFrom: year(q.wmf), yearTo: year(q.wmt), query };
}

/** The link that opens a Commons search for a model (and its years). */
function commonsHref(
  make: string,
  model: string,
  yearFrom?: number | null,
  yearTo?: number | null,
) {
  const q = new URLSearchParams({ wm: make, wmm: model });
  if (yearFrom) q.set("wmf", String(yearFrom));
  if (yearTo) q.set("wmt", String(yearTo));
  return `/idare/sekiller?${q}#wikimedia`;
}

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
  const years = (r: { yearFrom: number | null; yearTo: number | null }) =>
    r.yearFrom && r.yearTo
      ? t("years", { from: r.yearFrom, to: r.yearTo })
      : r.yearFrom
        ? t("fromYear", { from: r.yearFrom })
        : r.yearTo
          ? t("toYear", { to: r.yearTo })
          : t("allYears");
  const commons = commonsClient();
  const target = commons ? commonsTarget(query) : null;
  let found: CommonsPhoto[] | "failed" | null = null;
  if (commons && target) {
    try {
      found = await commons.search(target.query);
    } catch (e) {
      console.error(e);
      found = "failed";
    }
  }
  /** "Wikimedia-da axtar" for a model, beside its upload. */
  const searchLink = (make: string, model: string, from?: number | null, to?: number | null) =>
    commons && (
      <Link className="btn outline sm" href={commonsHref(make, model, from, to)}>
        <Icon name="search" size={18} />
        {t("commonsSearch")}
      </Link>
    );
  /** A Commons photo's credit: author, licence and file page, each linked. */
  const credit = (c: PictureCredit) => (
    <span className="small credit-line" data-testid="model-credit">
      {t("creditLabel")}{" "}
      {c.authorUrl ? (
        <a href={c.authorUrl} target="_blank" rel="noopener noreferrer">
          {c.author}
        </a>
      ) : (
        c.author
      )}
      {SEP}
      <a href={c.licenceUrl} target="_blank" rel="noopener noreferrer">
        {c.licence}
      </a>
      {SEP}
      <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer">
        {t("commons")}
      </a>
    </span>
  );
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

          {target && (
            <section className="panel tight" id="wikimedia" data-testid="commons">
              <span className="panel-head">
                <h2 className="h-panel">
                  {t("commonsTitle", { model: `${target.make} ${target.model}` })}
                </h2>
                <Link className="btn neutral sm" href="/idare/sekiller">
                  {t("commonsClose")}
                </Link>
              </span>
              <span className="small muted">{t("commonsHint")}</span>
              <span className="small">
                {t("commonsFor", {
                  model: `${target.make} ${target.model}`,
                  years: years(target),
                })}
              </span>
              <form className="commons-search" action="/idare/sekiller#wikimedia">
                <input type="hidden" name="wm" value={target.make} />
                <input type="hidden" name="wmm" value={target.model} />
                {target.yearFrom && <input type="hidden" name="wmf" value={target.yearFrom} />}
                {target.yearTo && <input type="hidden" name="wmt" value={target.yearTo} />}
                <div className="field">
                  <label htmlFor="commons-q">{t("commonsQuery")}</label>
                  <input
                    id="commons-q"
                    className="input"
                    name="q"
                    defaultValue={target.query}
                    maxLength={100}
                  />
                </div>
                <button type="submit" className="btn outline">
                  <Icon name="search" size={18} />
                  {t("commonsFind")}
                </button>
              </form>
              {found === "failed" ? (
                <Notice kind="error" role="alert" title={t("commonsFailed")} />
              ) : found && found.length === 0 ? (
                <span className="small muted">{t("commonsNone")}</span>
              ) : (
                <ul className="commons-grid">
                  {(found ?? []).map((p) => (
                    <li key={p.title} className="commons-item" data-testid="commons-photo">
                      {/* eslint-disable-next-line @next/next/no-img-element -- Wikimedia's own thumbnail */}
                      <img
                        src={p.thumbUrl}
                        alt={p.title.replace(/^File:/, "").replace(/\.[a-z]+$/i, "")}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                      <span className="small">{t("commonsAuthor", { author: p.author })}</span>
                      <span className="small">
                        <a href={p.licenceUrl} target="_blank" rel="noopener noreferrer">
                          {p.licence}
                        </a>
                        {SEP}
                        <a href={p.sourceUrl} target="_blank" rel="noopener noreferrer">
                          {t("commonsPage")}
                        </a>
                      </span>
                      <form action={pickCommonsPhoto}>
                        <input type="hidden" name="make" value={target.make} />
                        <input type="hidden" name="model" value={target.model} />
                        <input type="hidden" name="yearFrom" value={target.yearFrom ?? ""} />
                        <input type="hidden" name="yearTo" value={target.yearTo ?? ""} />
                        <input type="hidden" name="title" value={p.title} />
                        <button type="submit" className="btn primary sm">
                          {t("commonsPick")}
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </section>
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
                    <span className="col" style={{ gap: 8, alignItems: "flex-end" }}>
                      <form action={modelImage}>
                        <input type="hidden" name="make" value={m.make} />
                        <input type="hidden" name="model" value={m.model} />
                        {upload(`missing-${i}`, t("upload"))}
                      </form>
                      {searchLink(m.make, m.model)}
                    </span>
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
                      {r.credit && credit(r.credit)}
                      <span className="small muted">
                        {r.credit && `${t("picked")}${SEP}`}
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
                      {searchLink(r.make, r.model, r.yearFrom, r.yearTo)}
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
