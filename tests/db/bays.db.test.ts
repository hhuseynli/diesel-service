// Plan 04c, P4: bays and lifts and which car stands on each (migrations 0036-0037).
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bayAssignments, workshopBays } from "@/db/schema";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import { ReasonRequiredError } from "@/lib/intake";
import { boardData } from "@/lib/intake/panel";
import { cancelJob } from "@/lib/jobs";
import { assignBay, BayTakenError, releaseBay } from "@/lib/workshop";
import { createUser } from "./fixtures";
import { createTestDb, sqlstateOf, type TestDb } from "./helpers";
import { newClient, newJob, newVehicle, PATH_TO, walk } from "./jobs-fixtures";

let t: TestDb;
let owner: string;
let formen: string;
let manager: string;
let cashier: string;
let client: string;
let lift: string;
let bay: string;

beforeAll(async () => {
  t = await createTestDb();
  owner = await createUser(t.migratorPool, { roles: ["FORMEN", "OWNER"] });
  formen = await createUser(t.migratorPool, { roles: ["FORMEN"] });
  manager = await createUser(t.migratorPool, { roles: ["MANAGEMENT"] });
  cashier = await createUser(t.migratorPool, { roles: ["CASHIER"] });
  await createUser(t.migratorPool, { roles: ["MECHANIC"] });
  client = await newClient(t.db, owner);
  const rows = await as(manager, (tx) =>
    tx
      .insert(workshopBays)
      .values([
        { code: "L1", name: "Lift 1", kind: "LIFT", col: 1, row: 1 },
        { code: "B1", name: "Boks 1", kind: "BAY", col: 2, row: 1, colSpan: 2 },
      ])
      .returning({ id: workshopBays.id }),
  );
  lift = rows[0]!.id;
  bay = rows[1]!.id;
});
afterAll(() => t.close());

// Each test starts with free bays.
beforeEach(async () => {
  const { rows } = await t.db.execute<{ job: string }>(
    sql`SELECT job_order_id AS job FROM bay_assignments WHERE ended_at IS NULL`,
  );
  for (const r of rows) await as(formen, (tx) => releaseBay(tx, r.job, "test"));
});

const as = <T>(userId: string, fn: (tx: Tx) => Promise<T>) =>
  withActor(t.db, { userId, reason: "test" }, fn);

async function jobAt(status: keyof typeof PATH_TO, prefix: string) {
  const car = await newVehicle(t.db, owner, prefix);
  const job = await newJob(t.db, owner, { vehicleId: car.id, contragentId: client });
  await walk(t.db, owner, job.id, PATH_TO[status]);
  return job;
}

async function bayOf(jobId: string) {
  const [row] = await t.db
    .select({ bayId: bayAssignments.bayId })
    .from(bayAssignments)
    .where(and(eq(bayAssignments.jobOrderId, jobId), isNull(bayAssignments.endedAt)));
  return row?.bayId ?? null;
}

describe("bays (K9)", () => {
  it("are set up by management only, and keep their code", async () => {
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx
            .insert(workshopBays)
            .values({ code: "L9", name: "Lift 9", kind: "LIFT", col: 9, row: 1 }),
        ),
      ),
    ).toBe("DM007");
    expect(
      await sqlstateOf(
        as(manager, (tx) =>
          tx.update(workshopBays).set({ code: "LX" }).where(eq(workshopBays.id, lift)),
        ),
      ),
    ).toBe("DM005");
    expect(
      await sqlstateOf(t.db.delete(workshopBays).where(eq(workshopBays.id, lift))),
    ).toBeDefined();
  });

  it("take one car each, and a car stands on one bay; moving it ends the old row", async () => {
    const a = await jobAt("TEMIRDE", "BA");
    const b = await jobAt("BAXIS", "BB");
    await as(formen, (tx) => assignBay(tx, a.id, lift));
    expect(await bayOf(a.id)).toBe(lift);

    // The lift is taken.
    await expect(as(formen, (tx) => assignBay(tx, b.id, lift))).rejects.toThrow(BayTakenError);

    // Moving the car frees the lift; its old row stays, ended by the formen.
    await as(formen, (tx) => assignBay(tx, a.id, bay));
    expect(await bayOf(a.id)).toBe(bay);
    await as(formen, (tx) => assignBay(tx, b.id, lift));
    const rows = await t.db
      .select({ endedBy: bayAssignments.endedBy, reason: bayAssignments.endReason })
      .from(bayAssignments)
      .where(and(eq(bayAssignments.jobOrderId, a.id), eq(bayAssignments.bayId, lift)));
    expect(rows).toEqual([{ endedBy: formen, reason: "audit.bayMoved" }]);

    // Taking a car off a bay needs a reason.
    await expect(as(formen, (tx) => releaseBay(tx, b.id, " "))).rejects.toThrow(
      ReasonRequiredError,
    );
    await as(formen, (tx) => releaseBay(tx, b.id, "Test sürüşünə çıxdı"));
    expect(await bayOf(b.id)).toBeNull();
  });

  it("a moved-off row is never changed again, and only its end columns change", async () => {
    const job = await jobAt("TEMIRDE", "BC");
    await as(formen, (tx) => assignBay(tx, job.id, lift));
    const [row] = await t.db
      .select({ id: bayAssignments.id })
      .from(bayAssignments)
      .where(and(eq(bayAssignments.jobOrderId, job.id), isNull(bayAssignments.endedAt)));
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx.update(bayAssignments).set({ bayId: bay }).where(eq(bayAssignments.id, row!.id)),
        ),
      ),
    ).toBe("DM005");
    await as(formen, (tx) => releaseBay(tx, job.id, "Çölə çıxarıldı"));
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx
            .update(bayAssignments)
            .set({ endReason: "başqa" })
            .where(eq(bayAssignments.id, row!.id)),
        ),
      ),
    ).toBe("DM001");
  });

  it("only the formen or management put cars on bays, and only cars in the workshop", async () => {
    const job = await jobAt("HAZIR", "BD");
    expect(
      await sqlstateOf(
        as(cashier, (tx) => tx.insert(bayAssignments).values({ jobOrderId: job.id, bayId: lift })),
      ),
    ).toBe("DM007");
    const cancelled = await jobAt("BAXIS", "BE");
    await as(manager, (tx) => cancelJob(tx, cancelled.id, "test"));
    expect(await sqlstateOf(as(formen, (tx) => assignBay(tx, cancelled.id, lift)))).toBe("DM001");
  });

  it("a car that leaves the workshop frees its bay in the same transaction", async () => {
    const job = await jobAt("HAZIR", "BF");
    await as(formen, (tx) => assignBay(tx, job.id, bay));
    expect(await bayOf(job.id)).toBe(bay);
    // Handover releases the car (0017), which frees the bay.
    await walk(t.db, owner, job.id, ["TEHVIL_VERILDI"]);
    expect(await bayOf(job.id)).toBeNull();
    const { rows } = await t.db.execute<{ reason: string }>(
      sql`SELECT end_reason AS reason FROM bay_assignments WHERE job_order_id = ${job.id}`,
    );
    expect(rows).toEqual([{ reason: "audit.carLeftWorkshop" }]);
  });

  it("an inactive bay takes no car, and a bay with a car stays in use", async () => {
    const job = await jobAt("TEMIRDE", "BG");
    await as(formen, (tx) => assignBay(tx, job.id, bay));
    expect(
      await sqlstateOf(
        as(manager, (tx) =>
          tx.update(workshopBays).set({ isActive: false }).where(eq(workshopBays.id, bay)),
        ),
      ),
    ).toBe("DM005");
    await as(formen, (tx) => releaseBay(tx, job.id, "test"));
    await as(manager, (tx) =>
      tx.update(workshopBays).set({ isActive: false }).where(eq(workshopBays.id, bay)),
    );
    expect(await sqlstateOf(as(formen, (tx) => assignBay(tx, job.id, bay)))).toBe("DM005");
  });

  it("the board reads bays, thresholds and each card's bay", async () => {
    const job = await jobAt("TEMIRDE", "BH");
    await as(formen, (tx) => assignBay(tx, job.id, lift));
    const board = await boardData(t.db);
    expect(board.thresholds).toEqual({ amberHours: 24, redHours: 48 });
    expect(board.cards.find((c) => c.id === job.id)?.bay).toBe("L1");
    expect(board.bays.find((b) => b.id === lift)?.jobId).toBe(job.id);
    expect(board.bays.some((b) => b.id === bay)).toBe(false);
  });

  it("history is never written by hand, and only the formen or management end a row (0038)", async () => {
    const job = await jobAt("TEMIRDE", "BK");
    expect(
      await sqlstateOf(
        as(formen, (tx) =>
          tx.insert(bayAssignments).values({
            jobOrderId: job.id,
            bayId: lift,
            endedAt: new Date("2026-01-01T00:00:00Z"),
            endedBy: manager,
            endReason: "uydurma",
          }),
        ),
      ),
    ).toBe("DM005");
    await as(formen, (tx) => assignBay(tx, job.id, lift));
    expect(
      await sqlstateOf(
        as(cashier, (tx) =>
          tx
            .update(bayAssignments)
            .set({ endedAt: sql`now()`, endedBy: sql`current_actor()`, endReason: "x" })
            .where(eq(bayAssignments.jobOrderId, job.id)),
        ),
      ),
    ).toBe("DM007");
    // Management may move cars too (PLACE_CAR).
    await as(manager, (tx) => releaseBay(tx, job.id, "Rəhbərlik çıxardı"));
    expect(await bayOf(job.id)).toBeNull();
  });

  it("a cancelled job frees its bay, as whoever cancelled it", async () => {
    const job = await jobAt("BAXIS", "BL");
    await as(formen, (tx) => assignBay(tx, job.id, lift));
    await as(manager, (tx) => cancelJob(tx, job.id, "Müştəri imtina etdi"));
    expect(await bayOf(job.id)).toBeNull();
  });
});
