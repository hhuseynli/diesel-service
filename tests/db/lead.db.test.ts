// Plan 04d, P3 (W2, D1): the job's usta is its lead. Every record defaults to him; other
// ustas are added per service, checked against what the panel showed, with a reason when
// one comes off and the split cleared; a lead change takes along, on request, the services
// he did alone, and can be undone exactly.
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  inspectionFindings,
  jobOrders,
  plannedServices,
  qualityChecks,
  removedParts,
  serviceMechanics,
} from "@/db/schema";
import { withActor } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import {
  addPlannedService,
  AssignmentChangedError,
  changeLead,
  qualityCheck,
  ReasonRequiredError,
  recordRemovedPart,
  saveFinding,
  setServiceMechanics,
  UstaRequiredError,
} from "@/lib/intake";
import { setServiceSplit } from "@/lib/payroll";
import { createUser } from "./fixtures";
import { createTestDb, type TestDb } from "./helpers";
import { fakeAttachment, newClient, newJob, newVehicle, PATH_TO, walk } from "./jobs-fixtures";

let t: TestDb;
let formen: string;
let manager: string;
let vuqar: string; // the lead
let farhad: string; // an apprentice
let rustam: string;
let sabir: string;
let client: string;

beforeAll(async () => {
  t = await createTestDb();
  formen = await createUser(t.migratorPool, { roles: ["FORMEN", "OWNER"] });
  manager = await createUser(t.migratorPool, { roles: ["MANAGEMENT"] });
  vuqar = await createUser(t.migratorPool, { fullName: "Vüqar", roles: ["MECHANIC"] });
  farhad = await createUser(t.migratorPool, { fullName: "Fərhad", roles: ["MECHANIC"] });
  rustam = await createUser(t.migratorPool, { fullName: "Rüstəm", roles: ["MECHANIC"] });
  sabir = await createUser(t.migratorPool, { fullName: "Sabir", roles: ["MECHANIC"] });
  client = await newClient(t.db, formen);
});
afterAll(() => t.close());

const as = <T>(fn: (tx: Tx) => Promise<T>, userId = formen) => withActor(t.db, { userId }, fn);

async function jobAt(status: keyof typeof PATH_TO, prefix: string, mechanicId?: string) {
  const car = await newVehicle(t.db, formen, prefix);
  const job = await newJob(t.db, formen, { vehicleId: car.id, contragentId: client, mechanicId });
  await walk(t.db, formen, job.id, PATH_TO[status]);
  return job;
}

const service = (jobId: string, description: string, mechanicIds: string[]) =>
  as((tx) => addPlannedService(tx, jobId, { description, mechanicIds }));

async function ustasOn(serviceId: string) {
  const rows = await t.db
    .select({ id: serviceMechanics.mechanicId, share: serviceMechanics.share })
    .from(serviceMechanics)
    .where(and(eq(serviceMechanics.plannedServiceId, serviceId), isNull(serviceMechanics.endedAt)))
    .orderBy(serviceMechanics.createdAt);
  return rows;
}
const idsOn = async (serviceId: string) => (await ustasOn(serviceId)).map((r) => r.id).sort();

async function leadOf(jobId: string) {
  const [row] = await t.db
    .select({ id: jobOrders.mechanicId })
    .from(jobOrders)
    .where(eq(jobOrders.id, jobId));
  return row!.id;
}

describe("every record defaults to the lead (D1)", () => {
  it("a finding with no usta named is the lead's, and so is its service", async () => {
    const job = await jobAt("QEBUL", "LDA", vuqar);
    await as(async (tx) =>
      saveFinding(tx, job.id, {
        description: "Əyləc diski yeyilib",
        attachmentIds: [await fakeAttachment(tx)],
        service: { description: "Əyləc diskinin dəyişdirilməsi", mechanicIds: [] },
      }),
    );
    const [finding] = await t.db
      .select({ mechanicId: inspectionFindings.mechanicId })
      .from(inspectionFindings)
      .where(eq(inspectionFindings.jobOrderId, job.id));
    expect(finding!.mechanicId).toBe(vuqar);
    const [svc] = await t.db
      .select({ id: plannedServices.id })
      .from(plannedServices)
      .where(eq(plannedServices.jobOrderId, job.id));
    expect(await idsOn(svc!.id)).toEqual([vuqar]);
  });

  it("another finder takes the service along unless its ustas are ticked (C3)", async () => {
    const job = await jobAt("QEBUL", "LDB", vuqar);
    await as(async (tx) =>
      saveFinding(tx, job.id, {
        mechanicId: rustam,
        description: "Kardan xaçı boşdur",
        attachmentIds: [await fakeAttachment(tx)],
        service: { description: "Kardan xaçının dəyişdirilməsi", mechanicIds: [] },
      }),
    );
    const [svc] = await t.db
      .select({ id: plannedServices.id })
      .from(plannedServices)
      .where(eq(plannedServices.jobOrderId, job.id));
    expect(await idsOn(svc!.id)).toEqual([rustam]);
  });

  it("with no lead yet, the formen has to name the usta (R3)", async () => {
    const job = await jobAt("QEBUL", "LDC");
    await expect(
      as(async (tx) =>
        saveFinding(tx, job.id, {
          description: "Fara çatlayıb",
          attachmentIds: [await fakeAttachment(tx)],
        }),
      ),
    ).rejects.toThrow(UstaRequiredError);
  });

  it("an old part and the quality check are the lead's; after a lead change, the new lead's (C4)", async () => {
    const job = await jobAt("TEMIRDE", "LDD", vuqar);
    await as(async (tx) =>
      recordRemovedPart(tx, job.id, {
        description: "Köhnə disk",
        photoId: await fakeAttachment(tx),
        disposition: "DISPOSED",
      }),
    );
    await as((tx) => changeLead(tx, job.id, sabir, vuqar));
    await as(async (tx) =>
      qualityCheck(tx, job.id, {
        items: {},
        dashboardPhotoId: await fakeAttachment(tx),
        failed: true,
        notes: "Əyləc pedalı yenə yumşaqdır",
      }),
    );
    const [part] = await t.db
      .select({ mechanicId: removedParts.mechanicId })
      .from(removedParts)
      .where(eq(removedParts.jobOrderId, job.id));
    const [check] = await t.db
      .select({ mechanicId: qualityChecks.mechanicId })
      .from(qualityChecks)
      .where(eq(qualityChecks.jobOrderId, job.id));
    expect(part!.mechanicId).toBe(vuqar);
    expect(check!.mechanicId).toBe(sabir);
  });
});

describe("the ustas on one service, from the panel (D1, D6)", () => {
  it("an apprentice joins one service, checked against the set the panel showed", async () => {
    const job = await jobAt("TEMIRDE", "LDE", vuqar);
    const brakes = await service(job.id, "Əyləc", [vuqar]);
    const oil = await service(job.id, "Yağ", [vuqar]);
    await as((tx) => setServiceMechanics(tx, brakes, [vuqar, farhad], "", [vuqar]));
    expect(await idsOn(brakes)).toEqual([vuqar, farhad].sort());
    // The other service is untouched.
    expect(await idsOn(oil)).toEqual([vuqar]);
  });

  it("is refused when another tablet changed the service since, and nothing is written", async () => {
    const job = await jobAt("TEMIRDE", "LDF", vuqar);
    const brakes = await service(job.id, "Əyləc", [vuqar]);
    // Tablet B adds Rüstəm.
    await as((tx) => setServiceMechanics(tx, brakes, [vuqar, rustam], "", [vuqar]));
    // Tablet A still shows Vüqar alone and adds Fərhad.
    await expect(
      as((tx) => setServiceMechanics(tx, brakes, [vuqar, farhad], "", [vuqar])),
    ).rejects.toThrow(AssignmentChangedError);
    expect(await idsOn(brakes)).toEqual([vuqar, rustam].sort());
    // Both tablets wanting the same set is not a conflict.
    await as((tx) => setServiceMechanics(tx, brakes, [vuqar, rustam], "", [vuqar]));
    expect(await idsOn(brakes)).toEqual([vuqar, rustam].sort());
  });

  it("taking one off needs the reason, which is kept with the ended row", async () => {
    const job = await jobAt("TEMIRDE", "LDG", vuqar);
    const brakes = await service(job.id, "Əyləc", [vuqar, farhad]);
    await expect(
      as((tx) => setServiceMechanics(tx, brakes, [vuqar], " ", [vuqar, farhad])),
    ).rejects.toThrow(ReasonRequiredError);
    expect(await idsOn(brakes)).toEqual([vuqar, farhad].sort());
    await as((tx) =>
      setServiceMechanics(tx, brakes, [vuqar], "Başqa maşına keçdi", [vuqar, farhad]),
    );
    expect(await idsOn(brakes)).toEqual([vuqar]);
    const [ended] = await t.db
      .select({ endReason: serviceMechanics.endReason, endedBy: serviceMechanics.endedBy })
      .from(serviceMechanics)
      .where(
        and(eq(serviceMechanics.plannedServiceId, brakes), eq(serviceMechanics.mechanicId, farhad)),
      );
    expect(ended).toEqual({ endReason: "Başqa maşına keçdi", endedBy: formen });
  });

  it("changing the ustas clears management's split (plan 04b)", async () => {
    const job = await jobAt("TEMIRDE", "LDH", vuqar);
    const brakes = await service(job.id, "Əyləc", [vuqar, farhad]);
    await as((tx) => setServiceSplit(tx, brakes, { [vuqar]: "70", [farhad]: "30" }), manager);
    const shares = async () =>
      Object.fromEntries((await ustasOn(brakes)).map((r) => [r.id, r.share]));
    expect(await shares()).toEqual({ [vuqar]: "70.00", [farhad]: "30.00" });
    await as((tx) => setServiceMechanics(tx, brakes, [vuqar, farhad, rustam], "", [vuqar, farhad]));
    expect(await shares()).toEqual({ [vuqar]: null, [farhad]: null, [rustam]: null });
  });
});

describe("a lead change, and whether the services follow (D1)", () => {
  it("moves the lead and, on request, the services he did alone; an undo moves exactly those back", async () => {
    const job = await jobAt("TEMIRDE", "LDP", vuqar);
    const brakes = await service(job.id, "Əyləc", [vuqar]);
    const cardan = await service(job.id, "Kardan", [vuqar, farhad]);
    const shock = await service(job.id, "Amortizator", [rustam]);

    const moved = await as((tx) => changeLead(tx, job.id, sabir, vuqar, [brakes]));
    expect(moved).toEqual([brakes]);
    expect(await leadOf(job.id)).toBe(sabir);
    expect(await idsOn(brakes)).toEqual([sabir]);
    expect(await idsOn(cardan)).toEqual([vuqar, farhad].sort());
    expect(await idsOn(shock)).toEqual([rustam]);
    const [ended] = await t.db
      .select({ endReason: serviceMechanics.endReason })
      .from(serviceMechanics)
      .where(
        and(eq(serviceMechanics.plannedServiceId, brakes), eq(serviceMechanics.mechanicId, vuqar)),
      );
    expect(ended!.endReason).toBe("audit.leadFollowed");

    // "Geri al": checked against what the change left, and only the services it moved.
    await as((tx) => changeLead(tx, job.id, vuqar, sabir, moved));
    expect(await leadOf(job.id)).toBe(vuqar);
    expect(await idsOn(brakes)).toEqual([vuqar]);
    expect(await idsOn(cardan)).toEqual([vuqar, farhad].sort());
  });

  it("'no' leaves the services as they were", async () => {
    const job = await jobAt("QEBUL", "LDJ", vuqar);
    const brakes = await service(job.id, "Əyləc", [vuqar]);
    expect(await as((tx) => changeLead(tx, job.id, sabir, vuqar))).toEqual([]);
    expect(await leadOf(job.id)).toBe(sabir);
    expect(await idsOn(brakes)).toEqual([vuqar]);
  });

  it("is refused when the lead or a following service changed elsewhere, and nothing is written", async () => {
    const job = await jobAt("TEMIRDE", "LDK", vuqar);
    const brakes = await service(job.id, "Əyləc", [vuqar]);
    // Another tablet changed the lead.
    await as((tx) => changeLead(tx, job.id, rustam, vuqar));
    await expect(as((tx) => changeLead(tx, job.id, sabir, vuqar, [brakes]))).rejects.toThrow(
      AssignmentChangedError,
    );
    expect(await leadOf(job.id)).toBe(rustam);
    expect(await idsOn(brakes)).toEqual([vuqar]);

    // The lead is as shown, but an apprentice joined the service meanwhile: it no longer
    // follows, and the lead stays too (one transaction).
    await as((tx) => changeLead(tx, job.id, vuqar, rustam));
    await as((tx) => setServiceMechanics(tx, brakes, [vuqar, farhad], "", [vuqar]));
    await expect(as((tx) => changeLead(tx, job.id, sabir, vuqar, [brakes]))).rejects.toThrow(
      AssignmentChangedError,
    );
    expect(await leadOf(job.id)).toBe(vuqar);
    expect(await idsOn(brakes)).toEqual([vuqar, farhad].sort());
  });

  it("a service of another job never follows", async () => {
    const job = await jobAt("QEBUL", "LDL", vuqar);
    const other = await jobAt("QEBUL", "LDM", vuqar);
    const theirs = await service(other.id, "Əyləc", [vuqar]);
    await expect(as((tx) => changeLead(tx, job.id, sabir, vuqar, [theirs]))).rejects.toThrow();
    expect(await leadOf(job.id)).toBe(vuqar);
    expect(await idsOn(theirs)).toEqual([vuqar]);
  });

  it("an undo back to 'no usta yet' takes the lead off", async () => {
    const job = await jobAt("QEBUL", "LDN");
    await as((tx) => changeLead(tx, job.id, vuqar, null));
    expect(await leadOf(job.id)).toBe(vuqar);
    await as((tx) => changeLead(tx, job.id, null, vuqar));
    expect(await leadOf(job.id)).toBeNull();
  });
});
