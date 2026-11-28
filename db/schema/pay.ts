import { sql } from "drizzle-orm";
import {
  check,
  date,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, id, oneOf } from "./columns";
import { plannedServices } from "./intake";
import { createdBy, users } from "./people";

// Who did each service and how mechanics are paid (plan 04b).

/**
 * The ustas on a planned service (U1, U2). Ending a row is the only way to take an usta
 * off; `share` is the admin's split in percent, empty until set (equal shares meanwhile).
 */
export const serviceMechanics = pgTable(
  "service_mechanics",
  {
    id: id(),
    plannedServiceId: uuid("planned_service_id")
      .notNull()
      .references(() => plannedServices.id),
    mechanicId: uuid("mechanic_id")
      .notNull()
      .references(() => users.id),
    share: numeric("share", { precision: 5, scale: 2 }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    endedBy: uuid("ended_by").references(() => users.id),
    endReason: text("end_reason"),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    check(
      "service_mechanics_share",
      sql`${t.share} IS NULL OR (${t.share} > 0 AND ${t.share} <= 100)`,
    ),
    check(
      "service_mechanics_ended_together",
      sql`(${t.endedAt} IS NULL AND ${t.endedBy} IS NULL AND ${t.endReason} IS NULL)
        OR (${t.endedAt} IS NOT NULL AND ${t.endedBy} IS NOT NULL AND btrim(${t.endReason}) <> '')`,
    ),
    uniqueIndex("service_mechanics_one_active")
      .on(t.plannedServiceId, t.mechanicId)
      .where(sql`${t.endedAt} IS NULL`),
  ],
);

export const PAY_KINDS = ["SALARY", "SALARY_COMMISSION", "COMMISSION"] as const;

/** An usta's pay from a date on (U3); a change is a new row. */
export const mechanicPaySchemes = pgTable(
  "mechanic_pay_schemes",
  {
    id: id(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull(),
    monthlySalary: numeric("monthly_salary", { precision: 14, scale: 2 }),
    commissionRate: numeric("commission_rate", { precision: 5, scale: 2 }),
    effectiveFrom: date("effective_from").notNull(),
    createdAt: createdAt(),
    createdBy: createdBy(),
  },
  (t) => [
    check("mechanic_pay_schemes_kind", oneOf("kind", PAY_KINDS)),
    check(
      "mechanic_pay_schemes_salary",
      sql`(${t.kind} IN ('SALARY', 'SALARY_COMMISSION')) = (${t.monthlySalary} IS NOT NULL)
        AND (${t.monthlySalary} IS NULL OR ${t.monthlySalary} > 0)`,
    ),
    check(
      "mechanic_pay_schemes_rate",
      sql`(${t.kind} IN ('SALARY_COMMISSION', 'COMMISSION')) = (${t.commissionRate} IS NOT NULL)
        AND (${t.commissionRate} IS NULL OR (${t.commissionRate} > 0 AND ${t.commissionRate} <= 100))`,
    ),
    unique("mechanic_pay_schemes_one_per_day").on(t.userId, t.effectiveFrom),
  ],
);
