// Plan 04d, P3 (W1): assignments checked against what the formen saw (D6); a finding's
// service and parts never saved without it (C1); an old part's fate never defaulted (C5).
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  bayAssignments,
  inspectionFindings,
  jobOrders,
  partsRequests,
  plannedServices,
  serviceMechanics,
  workshopBays,
} from "@/db/schema";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import {
  AssignmentChangedError,
  assignMechanic,
  DispositionRequiredError,
  FindingPhotoRequiredError,
  FindingRequiredError,
  recordRemovedPart,
  saveFinding,
  type Disposition,
} from "@/lib/intake";
import { assignBay } from "@/lib/workshop";
import { createUser } from "./fixtures";
import { createTestDb, type TestDb } from "./helpers";
import { fakeAttachment, newClient, newJob, newVehicle, PATH_TO, walk } from "./jobs-fixtures";

let t: TestDb;
let formen: string;
let manager: string;
let vuqar: string;
let natiq: string;
let sabir: string;
let client: string;
let b1: string;
let b2: string;

beforeAll(async () => {
  t = await createTestDb();
  formen = await createUser(t.migratorPool, { roles: ["FORMEN", "OWNER"] });
  manager = await createUser(t.migratorPool, { roles: ["MANAGEMENT"] });
  vuqar = await createUser(t.migratorPool, { roles: ["MECHANIC"] });
  natiq = await createUser(t.migratorPool, { roles: ["MECHANIC"] });
  sabir = await createUser(t.migratorPool, { roles: ["MECHANIC"] });
  client = await newClient(t.db, formen);
  const rows = await as(
    (tx) =>
      tx
        .insert(workshopBays)
        .values([
          { code: "B1", name: "Boks 1", kind: "BAY", col: 1, row: 1 },
          { code: "B2", name: "Boks 2", kind: "BAY", col: 2, row: 1 },
        ])
        .returning({ id: workshopBays.id }),
    manager,
  );
  b1 = rows[0]!.id;
  b2 = rows[1]!.id;
});
afterAll(() => t.close());

const as = <T>(fn: (tx: Tx) => Promise<T>, userId = formen) => withActor(t.db, { userId }, fn);

async function jobAt(status: keyof typeof PATH_TO, prefix: string, mechanicId?: string) {
  const car = await newVehicle(t.db, formen, prefix);
  const job = await newJob(t.db, formen, { vehicleId: car.id, contragentId: client, mechanicId });
  await walk(t.db, formen, job.id, PATH_TO[status]);
  return job;
}

async function ustaOf(jobId: string) {
  const [row] = await t.db
    .select({ id: jobOrders.mechanicId })
    .from(jobOrders)
    .where(eq(jobOrders.id, jobId));
  return row!.id;
}

async function bayOf(jobId: string) {
  const [row] = await t.db
    .select({ bayId: bayAssignments.bayId })
    .from(bayAssignments)
    .where(and(eq(bayAssignments.jobOrderId, jobId), isNull(bayAssignments.endedAt)));
  return row?.bayId ?? null;
}

describe("assignments check what the formen saw (D6)", () => {
  it("an usta change is refused when another tablet changed it since, and nothing is written", async () => {
    const job = await jobAt("QEBUL", "NLA", vuqar);
    // Tablet B: Vüqar → Natiq.
    await as((tx) => assignMechanic(tx, job.id, natiq, vuqar));
    // Tablet A still shows Vüqar and picks Sabir.
    await expect(as((tx) => assignMechanic(tx, job.id, sabir, vuqar))).rejects.toThrow(
      AssignmentChangedError,
    );
    expect(await ustaOf(job.id)).toBe(natiq);
    // Refreshed, it shows Natiq: the change goes through.
    await as((tx) => assignMechanic(tx, job.id, sabir, natiq));
    expect(await ustaOf(job.id)).toBe(sabir);
  });

  it("'no usta' is a value too; the same choice made twice is not a conflict", async () => {
    const job = await jobAt("QEBUL", "NLB");
    expect(await ustaOf(job.id)).toBeNull();
    await as((tx) => assignMechanic(tx, job.id, vuqar, null));
    await expect(as((tx) => assignMechanic(tx, job.id, natiq, null))).rejects.toThrow(
      AssignmentChangedError,
    );
    // Both tablets wanted Vüqar: nothing to refuse.
    await as((tx) => assignMechanic(tx, job.id, vuqar, null));
    expect(await ustaOf(job.id)).toBe(vuqar);
    // Without an expected value (older callers) the change is unconditional, as before.
    await as((tx) => assignMechanic(tx, job.id, natiq));
    expect(await ustaOf(job.id)).toBe(natiq);
  });

  it("a bay move is refused when the car moved since, and the car stays where it is", async () => {
    const job = await jobAt("TEMIRDE", "NLC");
    await as((tx) => assignBay(tx, job.id, b1, null));
    // Another tablet moves it to B2; this one still shows it outside and picks B1 again.
    await as((tx) => assignBay(tx, job.id, b2, b1));
    await expect(as((tx) => assignBay(tx, job.id, b1, null))).rejects.toThrow(
      AssignmentChangedError,
    );
    expect(await bayOf(job.id)).toBe(b2);
    await as((tx) => assignBay(tx, job.id, b1, b2));
    expect(await bayOf(job.id)).toBe(b1);
  });
});

describe("a finding's service and parts are saved only with it (C1)", () => {
  const counts = async (jobId: string) => ({
    findings: (
      await t.db
        .select({ id: inspectionFindings.id })
        .from(inspectionFindings)
        .where(eq(inspectionFindings.jobOrderId, jobId))
    ).length,
    services: (
      await t.db
        .select({ id: plannedServices.id })
        .from(plannedServices)
        .where(eq(plannedServices.jobOrderId, jobId))
    ).length,
    parts: (
      await t.db
        .select({ id: partsRequests.id })
        .from(partsRequests)
        .where(eq(partsRequests.jobOrderId, jobId))
    ).length,
  });
  const extras = {
    service: { description: "Karter araqatının dəyişdirilməsi", mechanicIds: [] },
    parts: [{ description: "Karter araqatı", quantity: "1", unitHint: "əd" }],
  };

  it("an empty finding saves nothing, not even its service and parts", async () => {
    const job = await jobAt("QEBUL", "NLD", vuqar);
    await expect(
      as(async (tx) =>
        saveFinding(tx, job.id, {
          mechanicId: vuqar,
          description: "  ",
          attachmentIds: [await fakeAttachment(tx)],
          ...extras,
        }),
      ),
    ).rejects.toThrow(FindingRequiredError);
    await expect(
      as((tx) =>
        saveFinding(tx, job.id, {
          mechanicId: vuqar,
          description: "Karter sızır",
          attachmentIds: [],
          ...extras,
        }),
      ),
    ).rejects.toThrow(FindingPhotoRequiredError);
    expect(await counts(job.id)).toEqual({ findings: 0, services: 0, parts: 0 });
  });

  it("a finding saves its service, with the finding's usta when none is ticked, and its parts", async () => {
    const job = await jobAt("QEBUL", "NLE", vuqar);
    await as(async (tx) =>
      saveFinding(tx, job.id, {
        mechanicId: natiq,
        description: "Karter sızır",
        attachmentIds: [await fakeAttachment(tx)],
        ...extras,
        // An empty row is the form's spare line, not a part.
        parts: [...extras.parts, { description: " ", quantity: "1" }],
      }),
    );
    expect(await counts(job.id)).toEqual({ findings: 1, services: 1, parts: 1 });
    const ustas = await t.db
      .select({ id: serviceMechanics.mechanicId })
      .from(serviceMechanics)
      .innerJoin(plannedServices, eq(plannedServices.id, serviceMechanics.plannedServiceId))
      .where(eq(plannedServices.jobOrderId, job.id));
    expect(ustas).toEqual([{ id: natiq }]);
  });
});

describe("an old part's fate is the formen's answer (C5)", () => {
  it("is refused when not given", async () => {
    const job = await jobAt("TEMIRDE", "NLF", vuqar);
    await expect(
      as(async (tx) =>
        recordRemovedPart(tx, job.id, {
          description: "Köhnə disk",
          photoId: await fakeAttachment(tx),
          disposition: "" as Disposition,
        }),
      ),
    ).rejects.toThrow(DispositionRequiredError);
  });
});
