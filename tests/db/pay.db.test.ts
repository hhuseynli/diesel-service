// Plan 04b, P5: several ustas per service, the admin's split, pay schemes and the
// monthly overview (migrations 0032-0033).
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mechanicPaySchemes, serviceMechanics } from "@/db/schema";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import {
  addPlannedService,
  ClientInputError,
  ReasonRequiredError,
  setServiceMechanics,
  UstaRequiredError,
} from "@/lib/intake";
import { cancelJob } from "@/lib/jobs";
import {
  payOverview,
  PaySchemeDateError,
  servicesToSplit,
  setPayScheme,
  setServiceSplit,
} from "@/lib/payroll";
import { PermissionError } from "@/lib/permissions";
import { createUser } from "./fixtures";
import { asActor, createTestDb, sqlstateOf, SYSTEM_USER_ID, type TestDb } from "./helpers";
import { newClient, newJob, newVehicle, PATH_TO, walk } from "./jobs-fixtures";

let t: TestDb;
let owner: string; // walks jobs through every step
let formen: string;
let manager: string;
let vuqar: string;
let sabir: string;
let natiq: string;
let client: string;
let thisMonth: string; // YYYY-MM, Baku
let monthStart: string;
let lastMonthStart: string;

beforeAll(async () => {
  t = await createTestDb();
  owner = await createUser(t.migratorPool, { roles: ["FORMEN", "OWNER"] });
  formen = await createUser(t.migratorPool, { roles: ["FORMEN"] });
  manager = await createUser(t.migratorPool, { roles: ["MANAGEMENT"] });
  vuqar = await createUser(t.migratorPool, { fullName: "Vüqar", roles: ["MECHANIC"] });
  sabir = await createUser(t.migratorPool, { fullName: "Sabir", roles: ["MECHANIC"] });
  natiq = await createUser(t.migratorPool, { fullName: "Natiq", roles: ["MECHANIC"] });
  client = await newClient(t.db, owner);
  const { rows } = await t.db.execute<{ m: string; start: string; prev: string }>(sql`
    SELECT to_char(baku_date(), 'YYYY-MM') AS m,
           date_trunc('month', baku_date())::date::text AS start,
           (date_trunc('month', baku_date()) - interval '1 month')::date::text AS prev`);
  thisMonth = rows[0]!.m;
  monthStart = rows[0]!.start;
  lastMonthStart = rows[0]!.prev;
});
afterAll(() => t.close());

const as = <T>(userId: string, fn: (tx: Tx) => Promise<T>) =>
  withActor(t.db, { userId, reason: "test" }, fn);

async function jobAt(status: keyof typeof PATH_TO, prefix: string) {
  const car = await newVehicle(t.db, owner, prefix);
  const job = await newJob(t.db, owner, { vehicleId: car.id, contragentId: client });
  await walk(t.db, owner, job.id, PATH_TO[status]);
  return job;
}

async function active(serviceId: string) {
  return t.db
    .select({ mechanicId: serviceMechanics.mechanicId, share: serviceMechanics.share })
    .from(serviceMechanics)
    .where(and(eq(serviceMechanics.plannedServiceId, serviceId), isNull(serviceMechanics.endedAt)))
    .orderBy(serviceMechanics.createdAt);
}

async function sharesOf(serviceId: string) {
  return Object.fromEntries((await active(serviceId)).map((r) => [r.mechanicId, r.share]));
}

describe("several ustas per service (U1)", () => {
  it("a service has one or more ustas, and only mechanics", async () => {
    const job = await jobAt("QEBUL", "PAYA");
    const service = await as(formen, (tx) =>
      addPlannedService(tx, job.id, { description: "Mühərrik", mechanicIds: [vuqar, sabir] }),
    );
    expect((await active(service)).map((r) => r.mechanicId).sort()).toEqual([vuqar, sabir].sort());
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          addPlannedService(tx, job.id, { description: "x", mechanicIds: [formen] }),
        ),
      ),
    ).toBe("DM005");
  });

  it("an usta comes off with a reason, once; the row stays", async () => {
    const job = await jobAt("TEMIRDE", "PAYB");
    const service = await as(formen, (tx) =>
      addPlannedService(tx, job.id, { description: "Karobka", mechanicIds: [vuqar, sabir] }),
    );
    await expect(
      as(formen, (tx) => setServiceMechanics(tx, service, [vuqar], " ")),
    ).rejects.toThrow(ReasonRequiredError);
    await as(formen, (tx) =>
      setServiceMechanics(tx, service, [vuqar, natiq], "Sabir başqa işdədir"),
    );
    expect((await active(service)).map((r) => r.mechanicId)).toEqual([vuqar, natiq]);

    const [ended] = await t.db
      .select()
      .from(serviceMechanics)
      .where(
        and(eq(serviceMechanics.plannedServiceId, service), eq(serviceMechanics.mechanicId, sabir)),
      );
    expect(ended).toMatchObject({ endedBy: formen, endReason: "Sabir başqa işdədir" });
    expect(ended!.endedAt).not.toBeNull();
    // An ended row is not changed again, not even its share.
    expect(
      await sqlstateOf(
        as(manager, (tx) =>
          tx
            .update(serviceMechanics)
            .set({ share: "100" })
            .where(eq(serviceMechanics.id, ended!.id)),
        ),
      ),
    ).toBe("DM001");
    // Only the share and the end columns change.
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx
            .update(serviceMechanics)
            .set({ mechanicId: sabir })
            .where(
              and(
                eq(serviceMechanics.plannedServiceId, service),
                eq(serviceMechanics.mechanicId, natiq),
              ),
            ),
        ),
      ),
    ).toBe("DM005");
  });
});

describe("the admin's split (U2)", () => {
  it("management sets shares adding up to 100; the formen cannot; changing ustas clears them", async () => {
    const job = await jobAt("TEMIRDE", "PAYC");
    const service = await as(formen, (tx) =>
      addPlannedService(tx, job.id, {
        description: "Silindr başlığı",
        mechanicIds: [vuqar, sabir],
      }),
    );
    expect((await servicesToSplit(t.db)).find((s) => s.serviceId === service)?.splitSet).toBe(
      false,
    );

    await expect(
      as(formen, (tx) => setServiceSplit(tx, service, { [vuqar]: "70", [sabir]: "30" })),
    ).rejects.toThrow(PermissionError);
    await expect(
      as(manager, (tx) => setServiceSplit(tx, service, { [vuqar]: "60", [sabir]: "30" })),
    ).rejects.toThrow(ClientInputError);
    await as(manager, (tx) => setServiceSplit(tx, service, { [vuqar]: "70", [sabir]: "30" }));
    expect(await sharesOf(service)).toEqual({ [vuqar]: "70.00", [sabir]: "30.00" });
    expect((await servicesToSplit(t.db)).find((s) => s.serviceId === service)?.splitSet).toBe(true);

    // The database itself: shares add up to 100 at commit, and only management sets one.
    const row = (mechanicId: string) =>
      and(
        eq(serviceMechanics.plannedServiceId, service),
        eq(serviceMechanics.mechanicId, mechanicId),
      );
    expect(
      await sqlstateOf(
        as(manager, (tx) => tx.update(serviceMechanics).set({ share: "60" }).where(row(vuqar))),
      ),
    ).toBe("DM005");
    expect(
      await sqlstateOf(
        as(formen, async (tx) => {
          await tx.update(serviceMechanics).set({ share: "50" }).where(row(vuqar));
          await tx.update(serviceMechanics).set({ share: "50" }).where(row(sabir));
        }),
      ),
    ).toBe("DM007");

    // A new usta on the service: the split is cleared for management to set again.
    await as(formen, (tx) => setServiceMechanics(tx, service, [vuqar, sabir, natiq], ""));
    expect(await sharesOf(service)).toEqual({ [vuqar]: null, [sabir]: null, [natiq]: null });

    // The split can still be set after the work is done.
    await walk(t.db, owner, job.id, ["HAZIR"]);
    await as(manager, (tx) =>
      setServiceSplit(tx, service, { [vuqar]: "50", [sabir]: "25", [natiq]: "25" }),
    );
    expect(await sharesOf(service)).toEqual({
      [vuqar]: "50.00",
      [sabir]: "25.00",
      [natiq]: "25.00",
    });
  });
});

describe("pay schemes (U3, U6)", () => {
  it("management sets them for mechanics, from this month on, valid per kind", async () => {
    await as(manager, (tx) =>
      setPayScheme(tx, vuqar, {
        kind: "SALARY_COMMISSION",
        monthlySalary: "600.00",
        commissionRate: "10",
        effectiveFrom: monthStart,
      }),
    );
    await expect(
      as(formen, (tx) =>
        setPayScheme(tx, sabir, {
          kind: "SALARY",
          monthlySalary: "500",
          effectiveFrom: monthStart,
        }),
      ),
    ).rejects.toThrow(PermissionError);
    await expect(
      as(manager, (tx) =>
        setPayScheme(tx, sabir, { kind: "COMMISSION", effectiveFrom: monthStart }),
      ),
    ).rejects.toThrow(ClientInputError);

    // Back-dated, or a second scheme for the same day: refused before the database.
    for (const effectiveFrom of [lastMonthStart, monthStart]) {
      await expect(
        as(manager, (tx) =>
          setPayScheme(tx, vuqar, { kind: "COMMISSION", commissionRate: "12", effectiveFrom }),
        ),
      ).rejects.toThrow(PaySchemeDateError);
    }

    const raw = (userId: string, values: Partial<typeof mechanicPaySchemes.$inferInsert>) =>
      as(userId, (tx) =>
        tx.insert(mechanicPaySchemes).values({
          userId: sabir,
          kind: "SALARY",
          monthlySalary: "500.00",
          effectiveFrom: monthStart,
          ...values,
        }),
      );
    expect(await sqlstateOf(raw(formen, {}))).toBe("DM007");
    expect(await sqlstateOf(raw(manager, { userId: formen }))).toBe("DM005");
    expect(await sqlstateOf(raw(manager, { effectiveFrom: lastMonthStart }))).toBe("DM005");
    expect(await sqlstateOf(raw(manager, { commissionRate: "5" }))).toBe("23514");
    await raw(manager, {});
    expect(await sqlstateOf(raw(manager, { monthlySalary: "550.00" }))).toBe("23505");
    // Never changed: a new scheme is a new row.
    await expect(
      as(manager, (tx) =>
        tx
          .update(mechanicPaySchemes)
          .set({ monthlySalary: "700.00" })
          .where(eq(mechanicPaySchemes.userId, sabir)),
      ),
    ).rejects.toThrow();
  });
});

describe("the monthly overview (U5)", () => {
  it("lists an usta's services finished this month, not unfinished or cancelled ones", async () => {
    const finished = await jobAt("TEMIRDE", "PAYD");
    const svc = await as(formen, (tx) =>
      addPlannedService(tx, finished.id, { description: "Su nasosu", mechanicIds: [natiq, sabir] }),
    );
    await walk(t.db, owner, finished.id, ["HAZIR"]);

    const open = await jobAt("TEMIRDE", "PAYE");
    const openSvc = await as(formen, (tx) =>
      addPlannedService(tx, open.id, { description: "Turbo", mechanicIds: [natiq] }),
    );

    const cancelled = await jobAt("TEMIRDE", "PAYF");
    const cancelledSvc = await as(formen, (tx) =>
      addPlannedService(tx, cancelled.id, { description: "Forsunka", mechanicIds: [natiq] }),
    );
    await walk(t.db, owner, cancelled.id, ["HAZIR"]);
    await as(owner, (tx) => cancelJob(tx, cancelled.id, "Müştəri ödəmədən imtina etdi"));

    const overview = await payOverview(t.db, thisMonth);
    const n = overview.find((u) => u.id === natiq)!;
    const ids = n.services.map((s) => s.serviceId);
    expect(ids).toContain(svc);
    expect(ids).not.toContain(openSvc);
    expect(ids).not.toContain(cancelledSvc);
    expect(n.services.find((s) => s.serviceId === svc)).toMatchObject({
      jobNumber: finished.number,
      ustas: 2,
      share: null,
      netPrice: null,
      commission: null,
    });
    expect(overview.find((u) => u.id === vuqar)!.inForce).toMatchObject({
      kind: "SALARY_COMMISSION",
      monthlySalary: "600.00",
      commissionRate: "10.00",
    });
  });
});

describe("review rules (0035)", () => {
  it("a service keeps at least one usta, in lib and in the database", async () => {
    const job = await jobAt("TEMIRDE", "PAYG");
    await expect(
      as(formen, (tx) => addPlannedService(tx, job.id, { description: "x", mechanicIds: [] })),
    ).rejects.toThrow(UstaRequiredError);
    const service = await as(formen, (tx) =>
      addPlannedService(tx, job.id, { description: "Qaynaq", mechanicIds: [sabir] }),
    );
    await expect(
      as(formen, (tx) => setServiceMechanics(tx, service, [], "Heç kim")),
    ).rejects.toThrow(UstaRequiredError);
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx
            .update(serviceMechanics)
            .set({ endedAt: sql`now()`, endedBy: formen, endReason: "x" })
            .where(eq(serviceMechanics.plannedServiceId, service)),
        ),
      ),
    ).toBe("DM005");
  });

  it("after the work is done only management changes the split; the owner may too", async () => {
    const job = await jobAt("TEMIRDE", "PAYH");
    const service = await as(formen, (tx) =>
      addPlannedService(tx, job.id, { description: "Most", mechanicIds: [vuqar, sabir] }),
    );
    await walk(t.db, owner, job.id, ["HAZIR"]);
    await as(owner, (tx) => setServiceSplit(tx, service, { [vuqar]: "80", [sabir]: "20" }));
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx
            .update(serviceMechanics)
            .set({ share: null })
            .where(eq(serviceMechanics.plannedServiceId, service)),
        ),
      ),
    ).toBe("DM007");
    await as(manager, (tx) => setServiceSplit(tx, service, null));
    expect(await sharesOf(service)).toEqual({ [vuqar]: null, [sabir]: null });
  });

  it("splits, ustas taken off and pay schemes are audited with user and reason", async () => {
    const job = await jobAt("TEMIRDE", "PAYJ");
    const service = await as(formen, (tx) =>
      addPlannedService(tx, job.id, { description: "Elektrik", mechanicIds: [natiq, sabir] }),
    );
    await as(manager, (tx) => setServiceSplit(tx, service, { [natiq]: "60", [sabir]: "40" }));
    await as(formen, (tx) => setServiceMechanics(tx, service, [natiq], "Sabir xəstədir"));
    await as(owner, (tx) =>
      setPayScheme(tx, natiq, {
        kind: "COMMISSION",
        commissionRate: "22",
        effectiveFrom: monthStart,
      }),
    );
    const { rows } = await t.db.execute<{
      reason: string;
      user_id: string;
      action: string;
      before_share: string | null;
      after_share: string | null;
      end_reason: string | null;
    }>(sql`
      SELECT a.reason, a.user_id, a.action, a.before->>'share' AS before_share,
             a.after->>'share' AS after_share, a.after->>'end_reason' AS end_reason
        FROM audit_log a
       WHERE a.table_name = 'service_mechanics'
         AND a.record_id IN (SELECT id FROM service_mechanics WHERE planned_service_id = ${service})
       ORDER BY a.id`);
    expect(rows).toContainEqual(
      expect.objectContaining({
        reason: "audit.serviceSplitSet",
        user_id: manager,
        action: "UPDATE",
        before_share: null,
        after_share: "60.00",
      }),
    );
    expect(rows).toContainEqual(
      expect.objectContaining({
        reason: "Sabir xəstədir",
        user_id: formen,
        end_reason: "Sabir xəstədir",
      }),
    );
    const { rows: pay } = await t.db.execute<{ reason: string; user_id: string }>(sql`
      SELECT reason, user_id FROM audit_log
       WHERE table_name = 'mechanic_pay_schemes' AND after->>'user_id' = ${natiq}`);
    expect(pay).toEqual([{ reason: "audit.paySchemeSet", user_id: owner }]);
  });

  it("the overview keeps an usta who has left, and each service carries the rate of its day", async () => {
    const leaver = await createUser(t.migratorPool, {
      fullName: "Gedən Usta",
      roles: ["MECHANIC"],
    });
    const job = await jobAt("TEMIRDE", "PAYK");
    const service = await as(formen, (tx) =>
      addPlannedService(tx, job.id, { description: "Silindr", mechanicIds: [leaver, vuqar] }),
    );
    await walk(t.db, owner, job.id, ["HAZIR"]);
    await asActor(t.migratorPool, { userId: SYSTEM_USER_ID, reason: "işdən çıxıb" }, (c) =>
      c.query("UPDATE users SET is_active = false WHERE id = $1", [leaver]),
    );
    const overview = await payOverview(t.db, thisMonth);
    expect(overview.find((u) => u.id === leaver)?.services.map((s) => s.serviceId)).toEqual([
      service,
    ]);
    const done = overview
      .find((u) => u.id === vuqar)!
      .services.find((s) => s.serviceId === service);
    expect(done?.rate).toBe("10.00");
    await expect(payOverview(t.db, "2026-13")).rejects.toThrow(ClientInputError);
  });
});
