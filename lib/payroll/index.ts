import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { mechanicPaySchemes, PAY_KINDS, serviceMechanics, users } from "@/db/schema";
import { withReason } from "@/lib/audit";
import type { Db, Tx } from "@/lib/db/types";
import { ClientInputError } from "@/lib/intake";
import { mechanics } from "@/lib/intake/queries";
import { Money, Rate } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";

export { equalShare, serviceCommission } from "./commission";
export { PAY_KINDS };

// How ustas are paid (plan 04b): a pay scheme per usta, the split of each service between
// its ustas, and the commission on the services they finish. The database enforces who may
// write these and when (0033); these functions are the normal way to write them.

export type PayKind = (typeof PAY_KINDS)[number];

/** A scheme dated before this month, or a second one for the same usta and day (U3). */
export class PaySchemeDateError extends ClientInputError {}

export interface PaySchemeInput {
  kind: PayKind;
  monthlySalary?: string;
  commissionRate?: string;
  /** YYYY-MM-DD, this month or later (U3). */
  effectiveFrom: string;
}

/** A new pay scheme for an usta from a date on; earlier ones stay as history (U3). */
export async function setPayScheme(tx: Tx, userId: string, input: PaySchemeInput): Promise<void> {
  await requirePermission(tx, "SET_PAY");
  if (!PAY_KINDS.includes(input.kind)) throw new ClientInputError("Unknown pay scheme");
  const salaried = input.kind !== "COMMISSION";
  const commissioned = input.kind !== "SALARY";
  const salary = salaried ? parse(() => Money.parse(input.monthlySalary ?? "")) : null;
  const rate = commissioned ? parse(() => Rate.parse(input.commissionRate ?? "")) : null;
  if (salary && salary.compare(Money.zero) <= 0) throw new ClientInputError("Salary above zero");
  if (rate && rate.hundredths === 0n) throw new ClientInputError("Commission above zero");
  if (!isDate(input.effectiveFrom)) throw new ClientInputError("A date is YYYY-MM-DD");
  const { rows } = await tx.execute<{ early: boolean; taken: boolean }>(sql`
    SELECT ${input.effectiveFrom}::date < date_trunc('month', baku_date())::date AS early,
           EXISTS (SELECT 1 FROM mechanic_pay_schemes
                    WHERE user_id = ${userId} AND effective_from = ${input.effectiveFrom}::date) AS taken`);
  if (rows[0]!.early || rows[0]!.taken) {
    throw new PaySchemeDateError("This month or later, one scheme per day");
  }
  await withReason(tx, "audit.paySchemeSet", () =>
    tx.insert(mechanicPaySchemes).values({
      userId,
      kind: input.kind,
      monthlySalary: salary?.toDb() ?? null,
      commissionRate: rate?.toDb() ?? null,
      effectiveFrom: input.effectiveFrom,
    }),
  );
}

/**
 * The admin's split of a service between its ustas, in percent adding up to 100 (U2);
 * `null` goes back to equal shares.
 */
export async function setServiceSplit(
  tx: Tx,
  serviceId: string,
  shares: Record<string, string> | null,
): Promise<void> {
  await requirePermission(tx, "SET_PAY");
  const active = await tx
    .select({ id: serviceMechanics.id, mechanicId: serviceMechanics.mechanicId })
    .from(serviceMechanics)
    .where(and(eq(serviceMechanics.plannedServiceId, serviceId), isNull(serviceMechanics.endedAt)));
  if (active.length === 0) throw new ClientInputError("The service has no ustas");
  const parsed = new Map<string, Rate>();
  if (shares) {
    for (const a of active) {
      const rate = parse(() => Rate.parse(shares[a.mechanicId] ?? ""));
      if (rate.hundredths === 0n) throw new ClientInputError("Every usta gets a share");
      parsed.set(a.mechanicId, rate);
    }
    const total = [...parsed.values()].reduce((sum, r) => sum + r.hundredths, 0n);
    if (total !== 100_00n) throw new ClientInputError("Shares add up to 100");
  }
  await withReason(tx, "audit.serviceSplitSet", async () => {
    for (const a of active) {
      await tx
        .update(serviceMechanics)
        .set({ share: parsed.get(a.mechanicId)?.toDb() ?? null })
        .where(eq(serviceMechanics.id, a.id));
    }
  });
}

export interface PayScheme {
  kind: PayKind;
  monthlySalary: string | null;
  commissionRate: string | null;
  effectiveFrom: string;
}

export interface FinishedService {
  serviceId: string;
  jobId: string;
  jobNumber: string;
  description: string;
  /** The day the job first reached HAZIR (U5), Baku time. */
  doneOn: string;
  /** The admin's share in percent, or null while the ustas share equally. */
  share: string | null;
  ustas: number;
  /** The usta's commission rate on `doneOn` (U4), or null if his scheme then had none. */
  rate: string | null;
  /** Priced with the estimate (milestone 5); until then null, and so is the commission. */
  netPrice: string | null;
  commission: string | null;
}

export interface UstaMonth {
  id: string;
  name: string;
  /** Newest first; the first one dated on or before the month's end is in force. */
  schemes: PayScheme[];
  inForce: PayScheme | null;
  services: FinishedService[];
}

/**
 * Every usta with his pay schemes and the services he finished in `month` (YYYY-MM),
 * including an usta who has since left. A live view: months are not closed yet (U8).
 * Reads are for management's screens, which check SET_PAY themselves (U6).
 */
export async function payOverview(db: Db | Tx, month: string): Promise<UstaMonth[]> {
  if (!isMonth(month)) throw new ClientInputError("A month is YYYY-MM");
  const start = `${month}-01`;
  const { rows: schemes } = await db.execute<{
    user_id: string;
    kind: PayKind;
    monthly_salary: string | null;
    commission_rate: string | null;
    effective_from: string;
  }>(sql`
    SELECT user_id, kind, monthly_salary, commission_rate, effective_from::text AS effective_from
      FROM mechanic_pay_schemes ORDER BY effective_from DESC`);
  const { rows: done } = await db.execute<{
    mechanic_id: string;
    service_id: string;
    job_id: string;
    job_number: string;
    description: string;
    done_on: string;
    share: string | null;
    ustas: number;
  }>(sql`
    WITH finished AS (
      SELECT e.job_order_id, baku_date(min(e.at)) AS done_on
        FROM job_status_events e WHERE e.to_status = 'HAZIR' GROUP BY e.job_order_id
    )
    SELECT m.mechanic_id, s.id AS service_id, j.id AS job_id, j.number AS job_number,
           s.description, f.done_on::text AS done_on, m.share,
           (SELECT count(*)::int FROM service_mechanics x
             WHERE x.planned_service_id = s.id AND x.ended_at IS NULL) AS ustas
      FROM service_mechanics m
      JOIN planned_services s ON s.id = m.planned_service_id
      JOIN job_orders j ON j.id = s.job_order_id
      JOIN finished f ON f.job_order_id = j.id
     WHERE m.ended_at IS NULL AND j.status <> 'LEGV'
       AND f.done_on >= ${start}::date AND f.done_on < (${start}::date + interval '1 month')
     ORDER BY f.done_on, j.number`);
  const staff = await mechanics(db);
  const departed = [...new Set(done.map((d) => d.mechanic_id))].filter(
    (id) => !staff.some((u) => u.id === id),
  );
  if (departed.length > 0) {
    staff.push(
      ...(await db
        .select({ id: users.id, name: users.fullName })
        .from(users)
        .where(inArray(users.id, departed))
        .orderBy(users.fullName)),
    );
  }

  const monthEnd = lastDay(month);
  return staff.map((u) => {
    const own = schemes
      .filter((s) => s.user_id === u.id)
      .map((s) => ({
        kind: s.kind,
        monthlySalary: s.monthly_salary,
        commissionRate: s.commission_rate,
        effectiveFrom: s.effective_from,
      }));
    return {
      id: u.id,
      name: u.name,
      schemes: own,
      inForce: own.find((s) => s.effectiveFrom <= monthEnd) ?? null,
      services: done
        .filter((d) => d.mechanic_id === u.id)
        .map((d) => ({
          serviceId: d.service_id,
          jobId: d.job_id,
          jobNumber: d.job_number,
          description: d.description,
          doneOn: d.done_on,
          share: d.share,
          ustas: d.ustas,
          rate: own.find((s) => s.effectiveFrom <= d.done_on)?.commissionRate ?? null,
          netPrice: null,
          commission: null,
        })),
    };
  });
}

export interface SplitRow {
  serviceId: string;
  jobId: string;
  jobNumber: string;
  description: string;
  ustas: { id: string; name: string; share: string | null }[];
  splitSet: boolean;
}

/**
 * Services with more than one usta on jobs not cancelled that are open or moved in the
 * last 60 days, the ones still without a split first (U2).
 */
export async function servicesToSplit(db: Db | Tx): Promise<SplitRow[]> {
  const { rows } = await db.execute<{
    service_id: string;
    job_id: string;
    job_number: string;
    description: string;
    ustas: { id: string; name: string; share: string | null }[];
  }>(sql`
    SELECT s.id AS service_id, j.id AS job_id, j.number AS job_number, s.description,
           json_agg(json_build_object('id', u.id, 'name', u.full_name, 'share', m.share)
                    ORDER BY u.full_name) AS ustas
      FROM planned_services s
      JOIN job_orders j ON j.id = s.job_order_id
      JOIN service_mechanics m ON m.planned_service_id = s.id AND m.ended_at IS NULL
      JOIN users u ON u.id = m.mechanic_id
     WHERE j.status <> 'LEGV'
       AND (j.status NOT IN ('BAGLANDI', 'TEHVIL_VERILDI', 'ODENILDI')
            OR (SELECT max(e.at) FROM job_status_events e WHERE e.job_order_id = j.id)
               > now() - interval '60 days')
     GROUP BY s.id, j.id
    HAVING count(*) > 1
     ORDER BY bool_and(m.share IS NOT NULL), j.number DESC, s.created_at`);
  return rows.map((r) => ({
    serviceId: r.service_id,
    jobId: r.job_id,
    jobNumber: r.job_number,
    description: r.description,
    // json_agg gives numerics as numbers; keep the database's decimal form.
    ustas: r.ustas.map((x) => ({
      ...x,
      share: x.share === null ? null : Rate.parse(String(x.share)).toDb(),
    })),
    splitSet: r.ustas.every((x) => x.share !== null),
  }));
}

/** YYYY-MM with a real month. */
export function isMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** YYYY-MM-DD that is a real calendar day. */
function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function lastDay(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const day = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, "0")}`;
}

/** Money.parse and Rate.parse throw RangeError on bad input; on a form that is the client's. */
function parse<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof RangeError || e instanceof TypeError) {
      throw new ClientInputError(e.message);
    }
    throw e;
  }
}
