import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { createdAt, id, oneOf } from "./columns";
import { jobOrders } from "./jobs";
import { createdBy } from "./people";
import { attachments } from "./system";

// A vehicle is its VIN (spec 00, section 3a; R25). The check digit is not enforced (plan 01, F7).
export const vehicles = pgTable(
  "vehicles",
  {
    id: id(),
    vin: text("vin").notNull().unique(),
    make: text("make"),
    model: text("model"),
    year: smallint("year"),
    engine: text("engine"),
    // What the QR sticker encodes: random, never the VIN (R8).
    qrToken: text("qr_token")
      .notNull()
      .unique()
      .default(sql`replace(gen_random_uuid()::text, '-', '')`),
    decodeSource: text("decode_source"),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    check("vehicles_vin_format", sql`${t.vin} ~ '^[A-HJ-NPR-Z0-9]{17}$'`),
    check("vehicles_year_range", sql`${t.year} BETWEEN 1950 AND 2100`),
  ],
);

// Dated plate history: display and search only, never identity (spec 00, section 3a).
// The spec's recorded_by is created_by (plan 01, F12).
export const vehiclePlates = pgTable(
  "vehicle_plates",
  {
    id: id(),
    vehicleId: uuid("vehicle_id")
      .notNull()
      .references(() => vehicles.id),
    plateDisplay: text("plate_display").notNull(),
    // Must stay in step with lib/vehicles/plates.ts normalizePlate().
    plateNormalized: text("plate_normalized")
      .notNull()
      .generatedAlwaysAs(sql`upper(regexp_replace(plate_display, '[[:space:]-]', '', 'g'))`),
    validFrom: date("valid_from").notNull(),
    validTo: date("valid_to"),
    status: text("status").notNull(),
    source: text("source").notNull(),
    jobOrderId: uuid("job_order_id").references((): AnyPgColumn => jobOrders.id),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    check("vehicle_plates_status", sql`${t.status} IN ('ACTIVE', 'ENDED', 'UNCONFIRMED')`),
    check("vehicle_plates_source", sql`${t.source} IN ('INTAKE', 'CONTRACT', 'IMPORT')`),
    check(
      "vehicle_plates_ended_has_valid_to",
      sql`(${t.status} = 'ENDED') = (${t.validTo} IS NOT NULL)`,
    ),
    check("vehicle_plates_dates", sql`${t.validTo} >= ${t.validFrom}`),
    check("vehicle_plates_display_length", sql`length(${t.plateDisplay}) BETWEEN 1 AND 20`),
    check("vehicle_plates_normalized_not_empty", sql`${t.plateNormalized} <> ''`),
    // At most one ACTIVE plate per vehicle, and one ACTIVE vehicle per plate (section 3a, rule 3).
    uniqueIndex("vehicle_plates_one_active_per_vehicle")
      .on(t.vehicleId)
      .where(sql`${t.status} = 'ACTIVE'`),
    uniqueIndex("vehicle_plates_one_active_per_plate")
      .on(t.plateNormalized)
      .where(sql`${t.status} = 'ACTIVE'`),
    index("vehicle_plates_search").using("btree", t.plateNormalized.op("text_pattern_ops")),
  ],
);

/**
 * How a make or model is matched (plan 04e, V2): upper case, without spaces, hyphens, dots,
 * underscores or slashes, so "Mercedes-Benz" and "MERCEDES BENZ" are one make. Must stay in
 * step with lib/vehicles/model-images.ts modelKey().
 */
const modelKeyOf = (column: string) =>
  sql.raw(`upper(regexp_replace(${column}, '[[:space:]./_-]', '', 'g'))`);

export const MODEL_IMAGE_SOURCES = ["UPLOAD", "WIKIMEDIA"] as const;
export type ModelImageSource = (typeof MODEL_IMAGE_SOURCES)[number];

/**
 * The workshop's own picture of a make and model, optionally for a range of years (plan
 * 04e, V2). Uploaded by management; a picture replaced or taken down is made inactive,
 * never deleted. A vehicle's model matches when it starts with the picture's model
 * ("Actros" covers "Actros 1845").
 */
export const vehicleModelImages = pgTable(
  "vehicle_model_images",
  {
    id: id(),
    make: text("make").notNull(),
    model: text("model").notNull(),
    makeKey: text("make_key").notNull().generatedAlwaysAs(modelKeyOf("make")),
    modelKey: text("model_key").notNull().generatedAlwaysAs(modelKeyOf("model")),
    yearFrom: smallint("year_from"),
    yearTo: smallint("year_to"),
    attachmentId: uuid("attachment_id")
      .notNull()
      .references(() => attachments.id),
    isActive: boolean("is_active").notNull().default(true),
    // Where the picture came from (plan 04f, M2): uploaded by management, or a Wikimedia
    // Commons photo management picked, which carries its credit (author, licence, file page).
    source: text("source").notNull().default("UPLOAD"),
    creditAuthor: text("credit_author"),
    /** The author's page, when the file names one (not required). */
    creditAuthorUrl: text("credit_author_url"),
    creditLicence: text("credit_licence"),
    creditLicenceUrl: text("credit_licence_url"),
    creditSourceUrl: text("credit_source_url"),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    check("vehicle_model_images_source", oneOf("source", MODEL_IMAGE_SOURCES)),
    // A Commons picture carries all four credit fields; an upload carries none (plan 04f).
    // 0045 replaced 0043's version, whose {3,1000} is past PostgreSQL's repetition limit;
    // 0046 wraps it in coalesce, since a CHECK that comes out NULL (a missing credit) passes.
    check(
      "vehicle_model_images_credit",
      sql`coalesce((${t.source} = 'UPLOAD'
            AND ${t.creditAuthor} IS NULL AND ${t.creditAuthorUrl} IS NULL
            AND ${t.creditLicence} IS NULL AND ${t.creditLicenceUrl} IS NULL
            AND ${t.creditSourceUrl} IS NULL)
        OR (${t.source} = 'WIKIMEDIA'
            AND length(btrim(${t.creditAuthor})) BETWEEN 1 AND 300
            AND length(btrim(${t.creditLicence})) BETWEEN 1 AND 60
            AND ${t.creditLicenceUrl} ~ '^https?://[^[:space:]]+$'
            AND length(${t.creditLicenceUrl}) <= 1000
            AND ${t.creditSourceUrl} ~ '^https://commons[.]wikimedia[.]org/[^[:space:]]+$'
            AND length(${t.creditSourceUrl}) <= 1000
            AND (${t.creditAuthorUrl} IS NULL
                 OR (${t.creditAuthorUrl} ~ '^https?://[^[:space:]]+$'
                     AND length(${t.creditAuthorUrl}) <= 1000))), false)`,
    ),
    check(
      "vehicle_model_images_names",
      sql`${t.makeKey} <> '' AND ${t.modelKey} <> '' AND length(${t.make}) <= 60 AND length(${t.model}) <= 60`,
    ),
    check(
      "vehicle_model_images_years",
      sql`(${t.yearFrom} IS NULL OR ${t.yearFrom} BETWEEN 1950 AND 2100)
        AND (${t.yearTo} IS NULL OR ${t.yearTo} BETWEEN 1950 AND 2100)
        AND (${t.yearFrom} IS NULL OR ${t.yearTo} IS NULL OR ${t.yearFrom} <= ${t.yearTo})`,
    ),
    // One active picture per make, model and years; "any year" is a range of its own.
    uniqueIndex("vehicle_model_images_one_active")
      .on(t.makeKey, t.modelKey, sql`coalesce(${t.yearFrom}, 0)`, sql`coalesce(${t.yearTo}, 0)`)
      .where(sql`${t.isActive}`),
    index("vehicle_model_images_lookup")
      .on(t.makeKey)
      .where(sql`${t.isActive}`),
  ],
);

/**
 * Calls made to a paid picture provider, per calendar month (UTC) (plan 04f, M4): one row
 * per provider and month, moved forward by one per call, atomically, so a provider with a
 * monthly cap is skipped once it reaches it. A counter, like document_counters: stamped,
 * never deleted, not audited.
 */
export const providerCalls = pgTable(
  "provider_calls",
  {
    provider: text("provider").notNull(),
    /** The first day of the month (UTC). */
    month: date("month").notNull(),
    count: integer("count").notNull(),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.month] }),
    check("provider_calls_provider", sql`${t.provider} ~ '^[A-Z][A-Z0-9_]{1,31}$'`),
    check("provider_calls_month", sql`extract(day from ${t.month}) = 1`),
    check("provider_calls_count", sql`${t.count} >= 1`),
  ],
);
