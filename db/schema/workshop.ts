import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, oneOf } from "./columns";
import { jobOrders } from "./jobs";
import { createdBy, users } from "./people";

// The workshop's bays and lifts and which car stands on each (plan 04c, K9).

export const BAY_KINDS = ["LIFT", "BAY"] as const;

/**
 * A place a car stands for work, drawn on the bay map at its grid cell. Set up by
 * management; a bay no longer used is made inactive, never deleted.
 */
export const workshopBays = pgTable(
  "workshop_bays",
  {
    id: id(),
    code: text("code").notNull().unique(),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    col: integer("col").notNull(),
    row: integer("row").notNull(),
    colSpan: integer("col_span").notNull().default(1),
    rowSpan: integer("row_span").notNull().default(1),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    check("workshop_bays_kind", oneOf("kind", BAY_KINDS)),
    check("workshop_bays_code", sql`btrim(${t.code}) <> '' AND btrim(${t.name}) <> ''`),
    check(
      "workshop_bays_cell",
      sql`${t.col} >= 1 AND ${t.row} >= 1 AND ${t.colSpan} BETWEEN 1 AND 4 AND ${t.rowSpan} BETWEEN 1 AND 4`,
    ),
  ],
);

/** A car on a bay. Moving it ends this row (once) and starts another. */
export const bayAssignments = pgTable(
  "bay_assignments",
  {
    id: id(),
    jobOrderId: uuid("job_order_id")
      .notNull()
      .references(() => jobOrders.id),
    bayId: uuid("bay_id")
      .notNull()
      .references(() => workshopBays.id),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by").references(() => users.id),
    endReason: text("end_reason"),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    check(
      "bay_assignments_ended_together",
      sql`(${t.endedAt} IS NULL AND ${t.endedBy} IS NULL AND ${t.endReason} IS NULL)
        OR (${t.endedAt} IS NOT NULL AND ${t.endedBy} IS NOT NULL AND btrim(${t.endReason}) <> '')`,
    ),
    uniqueIndex("bay_assignments_one_car_per_bay")
      .on(t.bayId)
      .where(sql`${t.endedAt} IS NULL`),
    uniqueIndex("bay_assignments_one_bay_per_car")
      .on(t.jobOrderId)
      .where(sql`${t.endedAt} IS NULL`),
  ],
);
