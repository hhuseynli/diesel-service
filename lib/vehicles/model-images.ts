import { sql } from "drizzle-orm";
import { vehicleModelImages } from "@/db/schema";
import { withReason } from "@/lib/audit";
import type { Db, Tx } from "@/lib/db/types";
import { requirePermission } from "@/lib/permissions";
import { creditProblem, type PictureCredit } from "./credit";
import { canonicalModel } from "./models";

// The workshop's own model pictures (plan 04e, V2): one picture per make and model,
// optionally for a range of years, uploaded by management on /idare/sekiller, or picked
// there from Wikimedia Commons with its credit (plan 04f, M2). A picture replaced or taken
// down is made inactive, never deleted (0041).

/** As the database matches makes and models (db/schema/vehicles.ts, modelKeyOf). */
export function modelKey(value: string): string {
  return value.replace(/[\s./_-]/g, "").toUpperCase();
}

/** The same key computed by the database, so its upper() decides, as for the stored keys. */
const keyOf = (value: string) =>
  sql`upper(regexp_replace(${value}::text, '[[:space:]./_-]', '', 'g'))`;

export class ModelImageInputError extends Error {}

export interface ModelImageInput {
  make: string;
  model: string;
  yearFrom: number | null;
  yearTo: number | null;
  attachmentId: string;
  /** A Wikimedia Commons photo's credit, all of it; an upload has none (plan 04f). */
  credit?: PictureCredit | null;
}

function checkInput(input: ModelImageInput) {
  const make = input.make.trim();
  const model = input.model.trim();
  if (!modelKey(make) || !modelKey(model) || make.length > 60 || model.length > 60) {
    throw new ModelImageInputError("A picture needs a make and a model");
  }
  for (const y of [input.yearFrom, input.yearTo]) {
    if (y !== null && !(Number.isInteger(y) && y >= 1950 && y <= 2100)) {
      throw new ModelImageInputError(`Not a year: ${y}`);
    }
  }
  if (input.yearFrom !== null && input.yearTo !== null && input.yearFrom > input.yearTo) {
    throw new ModelImageInputError("The first year is after the last");
  }
  const credit = input.credit ?? null;
  const problem = credit && creditProblem(credit);
  if (problem) throw new ModelImageInputError(problem);
  return { ...input, make, model, credit };
}

/**
 * Sets the picture of a make, model and years: the active one for exactly those years is
 * taken down first (replaced), then the new one is recorded, in the caller's transaction.
 */
export async function setModelImage(tx: Tx, input: ModelImageInput): Promise<string> {
  await requirePermission(tx, "SET_MODEL_IMAGES");
  const v = checkInput(input);
  await withReason(tx, "audit.modelImageReplaced", () =>
    tx.execute(sql`
      UPDATE vehicle_model_images SET is_active = false
       WHERE is_active AND make_key = ${keyOf(v.make)} AND model_key = ${keyOf(v.model)}
         AND coalesce(year_from, 0) = ${v.yearFrom ?? 0}
         AND coalesce(year_to, 0) = ${v.yearTo ?? 0}`),
  );
  const [row] = await tx
    .insert(vehicleModelImages)
    .values({
      make: v.make,
      model: v.model,
      yearFrom: v.yearFrom,
      yearTo: v.yearTo,
      attachmentId: v.attachmentId,
      source: v.credit ? "WIKIMEDIA" : "UPLOAD",
      creditAuthor: v.credit?.author.trim() ?? null,
      creditAuthorUrl: v.credit?.authorUrl ?? null,
      creditLicence: v.credit?.licence.trim() ?? null,
      creditLicenceUrl: v.credit?.licenceUrl ?? null,
      creditSourceUrl: v.credit?.sourceUrl ?? null,
    })
    .returning({ id: vehicleModelImages.id });
  return row!.id;
}

/** Takes a picture down; the model falls back to CarImagesAPI, its logo or the icon. */
export async function retireModelImage(tx: Tx, id: string): Promise<void> {
  await requirePermission(tx, "SET_MODEL_IMAGES");
  await withReason(tx, "audit.modelImageRetired", () =>
    tx.execute(
      sql`UPDATE vehicle_model_images SET is_active = false WHERE id = ${id} AND is_active`,
    ),
  );
}

type CreditColumns = {
  source: "UPLOAD" | "WIKIMEDIA";
  credit_author: string | null;
  credit_author_url: string | null;
  credit_licence: string | null;
  credit_licence_url: string | null;
  credit_source_url: string | null;
};

const creditOf = (r: CreditColumns): PictureCredit | null =>
  r.source === "WIKIMEDIA" &&
  r.credit_author &&
  r.credit_licence &&
  r.credit_licence_url &&
  r.credit_source_url
    ? {
        author: r.credit_author,
        authorUrl: r.credit_author_url,
        licence: r.credit_licence,
        licenceUrl: r.credit_licence_url,
        sourceUrl: r.credit_source_url,
      }
    : null;

/** The model's own picture and, for a Commons photo, its credit. */
export interface OwnModelImage {
  attachmentId: string;
  credit: PictureCredit | null;
}

/**
 * The active picture for a vehicle: its make matches, its model starts with the picture's
 * model ("Actros" covers "Actros 1845"), and its year is inside the picture's years. The
 * longest model wins, then the narrowest years; a vehicle without a year takes a picture
 * for any year first.
 */
export async function ownModelImage(
  db: Db | Tx,
  make: string,
  model: string,
  year: number | null,
): Promise<OwnModelImage | null> {
  if (!modelKey(make) || !modelKey(model)) return null;
  const { rows } = await db.execute<{ attachment_id: string } & CreditColumns>(sql`
    SELECT attachment_id, source, credit_author, credit_author_url, credit_licence,
           credit_licence_url, credit_source_url
      FROM vehicle_model_images
     WHERE is_active AND make_key = ${keyOf(make)}
       AND starts_with(${keyOf(model)}, model_key)
       AND (${year}::int IS NULL OR ((year_from IS NULL OR year_from <= ${year}::int)
                                 AND (year_to IS NULL OR year_to >= ${year}::int)))
     ORDER BY length(model_key) DESC,
              (year_from IS NULL AND year_to IS NULL) = (${year}::int IS NOT NULL),
              coalesce(year_to, 2100) - coalesce(year_from, 1950),
              created_at DESC
     LIMIT 1`);
  const r = rows[0];
  return r ? { attachmentId: r.attachment_id, credit: creditOf(r) } : null;
}

/** The active picture's attachment for a vehicle (see ownModelImage). */
export async function modelImageFor(
  db: Db | Tx,
  make: string,
  model: string,
  year: number | null,
): Promise<string | null> {
  return (await ownModelImage(db, make, model, year))?.attachmentId ?? null;
}

/**
 * The credit to show beside a vehicle's picture (plan 04f, M3): the own picture the chain
 * shows (under the written model, then its canonical name, as lib/vehicles/images.ts asks),
 * when it is a Commons photo. Null for an upload, a provider's picture or none.
 */
export async function pictureCreditFor(
  db: Db | Tx,
  make: string | null,
  model: string | null,
  year: number | null,
): Promise<PictureCredit | null> {
  const mk = make?.trim() ?? "";
  const written = model?.trim() ?? "";
  if (!mk || !written) return null;
  const canonical = canonicalModel(mk, written);
  const own =
    (await ownModelImage(db, mk, written, year)) ??
    (canonical !== written ? await ownModelImage(db, mk, canonical, year) : null);
  return own?.credit ?? null;
}

export interface ModelImageRow {
  id: string;
  make: string;
  model: string;
  yearFrom: number | null;
  yearTo: number | null;
  attachmentId: string;
  at: string;
  by: string;
  /** Vehicles on record this picture is shown for. */
  vehicles: number;
  /** A Commons photo's credit; null for an upload. */
  credit: PictureCredit | null;
}

/** The active pictures, by make and model (the office screen). */
export async function modelImages(db: Db | Tx): Promise<ModelImageRow[]> {
  const { rows } = await db.execute<
    {
      id: string;
      make: string;
      model: string;
      year_from: number | null;
      year_to: number | null;
      attachment_id: string;
      at: string;
      by: string;
      vehicles: number;
    } & CreditColumns
  >(sql`
    SELECT i.id, i.make, i.model, i.year_from, i.year_to, i.attachment_id,
           i.created_at::text AS at, u.full_name AS by,
           i.source, i.credit_author, i.credit_author_url, i.credit_licence,
           i.credit_licence_url, i.credit_source_url,
           (SELECT count(*)::int FROM vehicles v
             WHERE upper(regexp_replace(v.make, '[[:space:]./_-]', '', 'g')) = i.make_key
               AND starts_with(upper(regexp_replace(v.model, '[[:space:]./_-]', '', 'g')), i.model_key)
               AND (v.year IS NULL OR ((i.year_from IS NULL OR v.year >= i.year_from)
                                   AND (i.year_to IS NULL OR v.year <= i.year_to)))) AS vehicles
      FROM vehicle_model_images i JOIN users u ON u.id = i.created_by
     WHERE i.is_active
     ORDER BY i.make_key, i.model_key, i.year_from NULLS FIRST, i.year_to NULLS LAST`);
  return rows.map((r) => ({
    id: r.id,
    make: r.make,
    model: r.model,
    yearFrom: r.year_from,
    yearTo: r.year_to,
    attachmentId: r.attachment_id,
    at: r.at,
    by: r.by,
    vehicles: r.vehicles,
    credit: creditOf(r),
  }));
}

export interface ModelWithoutImage {
  make: string;
  model: string;
  vehicles: number;
}

/**
 * Makes and models of vehicles on record that no active picture covers, the most common
 * first: what management may want to photograph next.
 */
export async function modelsWithoutImage(db: Db | Tx, limit = 40): Promise<ModelWithoutImage[]> {
  const { rows } = await db.execute<{ make: string; model: string; vehicles: number }>(sql`
    WITH v AS (
      SELECT v.make, v.model, v.year,
             upper(regexp_replace(v.make, '[[:space:]./_-]', '', 'g')) AS make_key,
             upper(regexp_replace(v.model, '[[:space:]./_-]', '', 'g')) AS model_key
        FROM vehicles v
       WHERE btrim(coalesce(v.make, '')) <> '' AND btrim(coalesce(v.model, '')) <> '')
    SELECT min(v.make) AS make, min(v.model) AS model, count(*)::int AS vehicles
      FROM v
     WHERE NOT EXISTS (
       SELECT 1 FROM vehicle_model_images i
        WHERE i.is_active AND i.make_key = v.make_key AND starts_with(v.model_key, i.model_key)
          AND (v.year IS NULL OR ((i.year_from IS NULL OR v.year >= i.year_from)
                              AND (i.year_to IS NULL OR v.year <= i.year_to))))
     GROUP BY v.make_key, v.model_key
     ORDER BY count(*) DESC, min(v.make), min(v.model)
     LIMIT ${limit}`);
  return rows;
}
