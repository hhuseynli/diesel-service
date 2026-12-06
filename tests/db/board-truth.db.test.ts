// Plan 04d, W4 (D4, D9): the board tells the truth about who waits on whom. Each lane's
// thresholds come from one setting; the reason typed for "Hissə gözlənilir" and a failed
// check's notes reach the card and the panel; Ustalar counts only the cars an usta can work
// on; "Bu gün təhvil" opens the same cars the board counts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import {
  assignMechanic,
  CheckNotesRequiredError,
  qualityCheck,
  qualityChecklist,
  startWork,
  waitForParts,
} from "@/lib/intake";
import { boardData, jobHistoryList, jobPanel, ustaLoads } from "@/lib/intake/panel";
import { cancelJob } from "@/lib/jobs";
import { createUser } from "./fixtures";
import { asActor, createTestDb, SYSTEM_USER_ID, type TestDb } from "./helpers";
import { fakeAttachment, newClient, newJob, newVehicle, PATH_TO, walk } from "./jobs-fixtures";

let t: TestDb;
let owner: string;
let formen: string;
let mechanic: string;
let client: string;

beforeAll(async () => {
  t = await createTestDb();
  owner = await createUser(t.migratorPool, { roles: ["FORMEN", "OWNER"] });
  formen = await createUser(t.migratorPool, { roles: ["FORMEN"] });
  mechanic = await createUser(t.migratorPool, { roles: ["MECHANIC"], fullName: "Ərşad Usta" });
  client = await newClient(t.db, owner);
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

const cardOf = async (jobId: string) => (await boardData(t.db)).cards.find((c) => c.id === jobId)!;

const passAll = async (tx: Tx) =>
  Object.fromEntries((await qualityChecklist(tx)).map((i) => [i, true]));

describe("lane thresholds (D4)", () => {
  it("come from job_board_lane_hours, one pair per lane", async () => {
    const board = await boardData(t.db);
    // The placeholders of migration 0039, until the client gives his own.
    expect(board.thresholds).toEqual({
      intake: { amberHours: 2, redHours: 4 },
      waiting: { amberHours: 24, redHours: 72 },
      work: { amberHours: 8, redHours: 24 },
      ready: { amberHours: 2, redHours: 8 },
    });
  });

  it("fall back to the old pair for a lane the setting leaves out", async () => {
    await asActor(t.migratorPool, { userId: SYSTEM_USER_ID, reason: "test" }, (c) =>
      c.query(
        `INSERT INTO settings (key, value, effective_from)
         VALUES ('job_board_lane_hours', '{"intake": [1, 3]}', now() - interval '1 second')`,
      ),
    );
    const { thresholds } = await boardData(t.db);
    expect(thresholds.intake).toEqual({ amberHours: 1, redHours: 3 });
    expect(thresholds.waiting).toEqual({ amberHours: 24, redHours: 48 });
    expect(thresholds.work).toEqual({ amberHours: 24, redHours: 48 });
    expect(thresholds.ready).toEqual({ amberHours: 24, redHours: 48 });
  });
});

describe("the waiting reason (D9)", () => {
  it("is on the card and in the panel's history while the car waits for parts", async () => {
    const job = await jobAt("TESDIQLENDI", "WR");
    await as(formen, (tx) => waitForParts(tx, job.id, "  Sinxronizator dəsti gəlməyib "));

    const card = await cardOf(job.id);
    expect(card.status).toBe("HISSE_GOZLEYIR");
    expect(card.statusReason).toBe("Sinxronizator dəsti gəlməyib");
    const panel = (await jobPanel(t.db, job.id))!;
    expect(panel.events.at(-1)).toMatchObject({
      to: "HISSE_GOZLEYIR",
      reason: "Sinxronizator dəsti gəlməyib",
    });
  });

  it("is not the system's own step name once work starts again", async () => {
    const job = await jobAt("HISSE_GOZLEYIR", "WS");
    await as(formen, (tx) => startWork(tx, job.id));
    const card = await cardOf(job.id);
    expect(card.status).toBe("TEMIRDE");
    expect(card.statusReason).toBeNull();
    const panel = (await jobPanel(t.db, job.id))!;
    // Stored as a translation key ("audit.workStarted"), which says no more than the status.
    expect(panel.events.at(-1)).toMatchObject({ to: "TEMIRDE", reason: null });
  });
});

describe("a failed quality check (D9)", () => {
  it("needs notes, and keeps nothing without them", async () => {
    const job = await jobAt("TEMIRDE", "CN");
    await expect(
      as(formen, async (tx) =>
        qualityCheck(tx, job.id, {
          items: await passAll(tx),
          dashboardPhotoId: await fakeAttachment(tx),
          mechanicId: mechanic,
          notes: "   ",
          failed: true,
        }),
      ),
    ).rejects.toBeInstanceOf(CheckNotesRequiredError);
    expect((await cardOf(job.id)).qcFailed).toBe(false);
    expect((await jobPanel(t.db, job.id))!.failedCheck).toBeNull();
  });

  it("shows its notes on the card and in the panel until a check passes", async () => {
    const job = await jobAt("TEMIRDE", "CF");
    const passed = await as(formen, async (tx) =>
      qualityCheck(tx, job.id, {
        items: { ...(await passAll(tx)), NO_WARNING_LIGHTS: false },
        dashboardPhotoId: await fakeAttachment(tx),
        mechanicId: mechanic,
        notes: " ABS lampası yanır ",
      }),
    );
    expect(passed).toBe(false);

    const card = await cardOf(job.id);
    expect(card).toMatchObject({ status: "TEMIRDE", qcFailed: true, qcNotes: "ABS lampası yanır" });
    const failed = (await jobPanel(t.db, job.id))!.failedCheck;
    expect(failed).toMatchObject({ notes: "ABS lampası yanır", usta: "Ərşad Usta" });
    expect(failed!.at).toEqual(expect.any(String));

    await walk(t.db, owner, job.id, ["HAZIR"]);
    expect(await cardOf(job.id)).toMatchObject({ qcFailed: false, qcNotes: null, checked: true });
    expect((await jobPanel(t.db, job.id))!.failedCheck).toBeNull();
  });
});

describe("Ustalar (D9)", () => {
  it("counts only the cars an usta can work on now, so he can be free", async () => {
    const usta = await createUser(t.migratorPool, { roles: ["MECHANIC"], fullName: "Zaur Boşdur" });
    const atWarehouse = await jobAt("BAXIS", "UW");
    await as(formen, (tx) => assignMechanic(tx, atWarehouse.id, usta, null));

    let load = (await ustaLoads(t.db)).find((u) => u.id === usta)!;
    expect(load.jobs).toEqual([]);
    expect(load.waiting.map((j) => j.id)).toEqual([atWarehouse.id]);

    const inWork = await jobAt("TEMIRDE", "UT");
    await as(formen, (tx) => assignMechanic(tx, inWork.id, usta, null));
    load = (await ustaLoads(t.db)).find((u) => u.id === usta)!;
    expect(load.jobs.map((j) => j.id)).toEqual([inWork.id]);
    expect(load.waiting.map((j) => j.id)).toEqual([atWarehouse.id]);
  });
});

describe("Bu gün təhvil (D9)", () => {
  it("lists the cars that left today, the same ones the board counts", async () => {
    const handed = await jobAt("TEHVIL_VERILDI", "TH");
    const cancelled = await jobAt("QEBUL", "TC");
    await as(owner, (tx) => cancelJob(tx, cancelled.id, "Səhv maşın"));

    const today = (await jobHistoryList(t.db, "", { today: true })).map((r) => r.id);
    expect(today).toContain(handed.id);
    expect(today).not.toContain(cancelled.id);
    // The whole history still has both.
    const all = (await jobHistoryList(t.db)).map((r) => r.id);
    expect(all).toEqual(expect.arrayContaining([handed.id, cancelled.id]));

    // The board's "Bu gün təhvil": cards that are no longer on site.
    const board = await boardData(t.db);
    const left = board.cards
      .filter((c) => c.carReleased || ["TEHVIL_VERILDI", "BAGLANDI"].includes(c.status))
      .map((c) => c.id);
    expect([...today].sort()).toEqual([...left].sort());
  });
});
