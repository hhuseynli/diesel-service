// Plan 04c, P4: bays and lifts and which car stands on each (migrations 0036-0037).
// Plan 04d, W3 (D2, D3): two cars swap bays; a car goes on its bay as intake saves.
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bayAssignments, workshopBays } from "@/db/schema";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import { AssignmentChangedError, ReasonRequiredError } from "@/lib/intake";
import { boardData } from "@/lib/intake/panel";
import { cancelJob } from "@/lib/jobs";
import { PermissionError } from "@/lib/permissions";
import {
  addBay,
  assignBay,
  BayTakenError,
  receiveOntoBay,
  releaseBay,
  setBayInUse,
  swapBays,
} from "@/lib/workshop";
import { createUser } from "./fixtures";
import { createTestDb, sqlstateOf, type TestDb } from "./helpers";
import { intakeInput, newClient, newJob, newVehicle, PATH_TO, walk } from "./jobs-fixtures";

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
    expect(board.thresholds.work).toEqual({ amberHours: 8, redHours: 24 });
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

describe("two cars swap bays (plan 04d, D2)", () => {
  let l2: string;
  let l3: string;
  beforeAll(async () => {
    l2 = await as(manager, (tx) =>
      addBay(tx, { code: "L2", name: "Lift 2", kind: "LIFT", col: 1, row: 2 }),
    );
    l3 = await as(manager, (tx) =>
      addBay(tx, { code: "L3", name: "Lift 3", kind: "LIFT", col: 2, row: 2 }),
    );
  });

  /** Every row a car ever had, oldest first: its bay, and how it ended. */
  async function historyOf(jobId: string) {
    const { rows } = await t.db.execute<{ bay: string; reason: string | null; by: string | null }>(
      sql`SELECT bay_id AS bay, end_reason AS reason, ended_by AS by FROM bay_assignments
           WHERE job_order_id = ${jobId} ORDER BY created_at, ended_at NULLS LAST`,
    );
    return rows;
  }

  it("moves both cars in one go, ending and re-inserting rows, with the actor and reason", async () => {
    const a = await jobAt("TEMIRDE", "SA");
    const b = await jobAt("BAXIS", "SB");
    await as(formen, (tx) => assignBay(tx, a.id, l2));
    await as(formen, (tx) => assignBay(tx, b.id, l3));

    await as(formen, (tx) => swapBays(tx, a.id, b.id, { a: l2, b: l3 }));
    expect(await bayOf(a.id)).toBe(l3);
    expect(await bayOf(b.id)).toBe(l2);

    // History is append-only: the old rows ended, by the formen, with the swap's reason.
    expect(await historyOf(a.id)).toEqual([
      { bay: l2, reason: "audit.baySwapped", by: formen },
      { bay: l3, reason: null, by: null },
    ]);
    expect(await historyOf(b.id)).toEqual([
      { bay: l3, reason: "audit.baySwapped", by: formen },
      { bay: l2, reason: null, by: null },
    ]);
    // The audit trail names the formen and the reason on each of the four writes.
    const { rows } = await t.db.execute<{ action: string; user: string; reason: string }>(sql`
      SELECT action, user_id AS user, reason FROM audit_log
       WHERE table_name = 'bay_assignments' AND reason = 'audit.baySwapped'
         AND coalesce(after, before) ->> 'job_order_id' IN (${a.id}, ${b.id})
       ORDER BY id`);
    expect(rows.map((r) => r.action).sort()).toEqual(["INSERT", "INSERT", "UPDATE", "UPDATE"]);
    expect(new Set(rows.map((r) => r.user))).toEqual(new Set([formen]));
  });

  it("is refused when either car moved since the formen looked, and nothing changes", async () => {
    const a = await jobAt("TEMIRDE", "SC");
    const b = await jobAt("TEMIRDE", "SD");
    await as(formen, (tx) => assignBay(tx, a.id, l2));
    await as(formen, (tx) => assignBay(tx, b.id, l3));
    // The screen showed A on L3 (stale), or B on L2 (stale), or A on no bay.
    for (const shown of [
      { a: l3, b: l3 },
      { a: l2, b: l2 },
      { a: null, b: l3 },
    ]) {
      await expect(as(formen, (tx) => swapBays(tx, a.id, b.id, shown))).rejects.toThrow(
        AssignmentChangedError,
      );
    }
    // B was taken off meanwhile: the swap the formen saw no longer exists.
    await as(formen, (tx) => releaseBay(tx, b.id, "Test sürüşünə çıxdı"));
    await expect(as(formen, (tx) => swapBays(tx, a.id, b.id, { a: l2, b: l3 }))).rejects.toThrow(
      AssignmentChangedError,
    );
    expect(await bayOf(a.id)).toBe(l2);
    expect(await bayOf(b.id)).toBeNull();
  });

  it("a car with no bay takes an occupied one; the other car goes outside", async () => {
    const a = await jobAt("QEBUL", "SE");
    const b = await jobAt("TEMIRDE", "SF");
    await as(formen, (tx) => assignBay(tx, b.id, l2));
    await as(manager, (tx) => swapBays(tx, a.id, b.id, { a: null, b: l2 }));
    expect(await bayOf(a.id)).toBe(l2);
    expect(await bayOf(b.id)).toBeNull();
    expect(await historyOf(b.id)).toEqual([{ bay: l2, reason: "audit.baySwapped", by: manager }]);
  });

  it("two tablets swapping the same pair at once: one wins, the other is refused, no deadlock", async () => {
    const a = await jobAt("TEMIRDE", "SG");
    const b = await jobAt("TEMIRDE", "SH");
    await as(formen, (tx) => assignBay(tx, a.id, l2));
    await as(formen, (tx) => assignBay(tx, b.id, l3));
    const results = await Promise.allSettled([
      as(formen, (tx) => swapBays(tx, a.id, b.id, { a: l2, b: l3 })),
      as(manager, (tx) => swapBays(tx, b.id, a.id, { a: l3, b: l2 })),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(AssignmentChangedError);
    expect(await bayOf(a.id)).toBe(l3);
    expect(await bayOf(b.id)).toBe(l2);
  });

  it("only the formen or management swap", async () => {
    const a = await jobAt("TEMIRDE", "SK");
    const b = await jobAt("TEMIRDE", "SJ");
    await as(formen, (tx) => assignBay(tx, a.id, l2));
    await as(formen, (tx) => assignBay(tx, b.id, l3));
    await expect(as(cashier, (tx) => swapBays(tx, a.id, b.id, { a: l2, b: l3 }))).rejects.toThrow(
      PermissionError,
    );
    expect(await bayOf(a.id)).toBe(l2);
  });
});

describe("the bay chosen at intake (plan 04d, D3)", () => {
  let l4: string;
  beforeAll(async () => {
    l4 = await as(manager, (tx) =>
      addBay(tx, { code: "L4", name: "Lift 4", kind: "LIFT", col: 3, row: 2 }),
    );
  });

  const receive = (prefix: string, bayId: string | null) =>
    (async () => {
      const car = await newVehicle(t.db, owner, prefix);
      return as(formen, async (tx) =>
        receiveOntoBay(
          tx,
          await intakeInput(tx, formen, { vehicleId: car.id, contragentId: client }),
          bayId,
        ),
      );
    })();

  it("puts the car on the bay in the same transaction as the job opens", async () => {
    const r = await receive("NA", l4);
    expect(r.bay).toBe("placed");
    expect(await bayOf(r.jobId)).toBe(l4);
    // One transaction: the job's and the bay's audit rows carry the same transaction id.
    const { rows } = await t.db.execute<{ n: number; tables: number }>(sql`
      SELECT count(DISTINCT txid)::int AS n, count(DISTINCT table_name)::int AS tables
        FROM audit_log
       WHERE action = 'INSERT'
         AND ((table_name = 'job_orders' AND record_id = ${r.jobId})
              OR (table_name = 'bay_assignments' AND after ->> 'job_order_id' = ${r.jobId}))`);
    expect(rows[0]).toEqual({ n: 1, tables: 2 });
  });

  it("'Boksda yer yoxdur' or no choice writes no bay row", async () => {
    const r = await receive("NB", null);
    expect(r.bay).toBeNull();
    expect(await historyOfJob(r.jobId)).toBe(0);
  });

  it("a bay taken meanwhile still opens the job, without a bay, and says so", async () => {
    // Taken by a car the formen did not see on his screen.
    const other = await jobAt("TEMIRDE", "NG");
    await as(formen, (tx) => assignBay(tx, other.id, l4));
    const r = await receive("NC", l4);
    expect(r.bay).toBe("taken");
    expect(await bayOf(r.jobId)).toBeNull();
    const { rows } = await t.db.execute<{ status: string }>(
      sql`SELECT status FROM job_orders WHERE id = ${r.jobId}`,
    );
    expect(rows[0]!.status).toBe("QEBUL");
  });

  it("another tablet takes the bay at the same moment: the intake waits, then opens without it", async () => {
    const free = await as(manager, (tx) =>
      addBay(tx, { code: "B9", name: "Boks 9", kind: "BAY", col: 4, row: 2 }),
    );
    const other = await jobAt("TEMIRDE", "ND");
    let commit!: () => void;
    const held = new Promise<void>((resolve) => (commit = resolve));
    const first = as(formen, async (tx) => {
      await assignBay(tx, other.id, free);
      await held;
    });
    await new Promise((r) => setTimeout(r, 150));
    const second = receive("NE", free);
    await new Promise((r) => setTimeout(r, 300));
    commit();
    await first;
    const r = await second;
    expect(r.bay).toBe("taken");
    expect(await bayOf(other.id)).toBe(free);
    expect(await bayOf(r.jobId)).toBeNull();
  });

  it("a bay taken out of use meanwhile: the job opens without it", async () => {
    const spare = await as(manager, (tx) =>
      addBay(tx, { code: "B8", name: "Boks 8", kind: "BAY", col: 5, row: 2 }),
    );
    await as(manager, (tx) => setBayInUse(tx, spare, false));
    const r = await receive("NF", spare);
    expect(r.bay).toBe("taken");
    expect(await bayOf(r.jobId)).toBeNull();
  });

  it("bays are added and taken out of use by management only", async () => {
    await expect(
      as(formen, (tx) => addBay(tx, { code: "X1", name: "X", kind: "BAY", col: 9, row: 9 })),
    ).rejects.toThrow(PermissionError);
    await expect(as(formen, (tx) => setBayInUse(tx, l4, false))).rejects.toThrow(PermissionError);
  });

  async function historyOfJob(jobId: string) {
    const { rows } = await t.db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM bay_assignments WHERE job_order_id = ${jobId}`,
    );
    return rows[0]!.n;
  }
});
