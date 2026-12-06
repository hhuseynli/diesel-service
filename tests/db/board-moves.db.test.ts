// Plan 04c (review): the server takes from the board only the moves the board offers for
// the job as it stands, whatever the client sends.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import { addFinding, moveFromBoard, MoveNotOfferedError } from "@/lib/intake";
import type { MoveId } from "@/lib/jobs/board";
import { createUser } from "./fixtures";
import { createTestDb, type TestDb } from "./helpers";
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
  mechanic = await createUser(t.migratorPool, { roles: ["MECHANIC"] });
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

const move = (jobId: string, id: MoveId, reason = "") =>
  as(formen, (tx) => moveFromBoard(tx, jobId, id, reason));

describe("moveFromBoard", () => {
  it("refuses a move the board would not offer from this status", async () => {
    const ready = await jobAt("HAZIR", "MA");
    // startWork and backToRepair both lead to TEMIRDE; only the step back, with its reason.
    await expect(move(ready.id, "startWork")).rejects.toThrow(MoveNotOfferedError);
    await expect(move(ready.id, "sendToWarehouse")).rejects.toThrow(MoveNotOfferedError);
    await expect(move(ready.id, "qualityCheck")).rejects.toThrow(MoveNotOfferedError);
    await expect(move(ready.id, "constructor" as MoveId)).rejects.toThrow(MoveNotOfferedError);
    await move(ready.id, "backToRepair", "Səs qalıb");
  });

  it("sends to the warehouse only once a finding is recorded", async () => {
    const job = await jobAt("QEBUL", "MB");
    await expect(move(job.id, "sendToWarehouse")).rejects.toThrow(MoveNotOfferedError);
    await as(owner, async (tx) =>
      addFinding(tx, job.id, {
        mechanicId: mechanic,
        description: "Əyləc",
        attachmentIds: [await fakeAttachment(tx)],
      }),
    );
    await move(job.id, "sendToWarehouse");
  });

  it("never moves another person's step", async () => {
    const waiting = await jobAt("TESDIQ_GOZLEYIR", "MC");
    for (const id of ["startWork", "waitForParts", "backToRepair", "sendToWarehouse"] as const) {
      await expect(move(waiting.id, id, "x")).rejects.toThrow(MoveNotOfferedError);
    }
  });
});
