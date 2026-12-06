import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import {
  attachments,
  contragents,
  documentSignatures,
  inspectionFindingAttachments,
  inspectionFindings,
  intakeConfirmations,
  intakePhotos,
  INTAKE_PHOTO_SLOTS,
  jobOrders,
  odometerReadings,
  partsRequests,
  plannedServices,
  qrStickers,
  qualityChecks,
  removedParts,
  serviceMechanics,
  vehicles,
} from "@/db/schema";
import { withReason } from "@/lib/audit";
import type { Db, Tx } from "@/lib/db/types";
import { isUuid } from "@/lib/db/uuid";
import { createDraft, submitDocument } from "@/lib/documents";
import {
  moveJob,
  openJob,
  type ContractCheck,
  type JobStatus,
  type OpenJobInput,
} from "@/lib/jobs";
import { Quantity } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";
import { formenMoves, type MoveId } from "@/lib/jobs/board";
import { sameUstas, serviceUstas, ustaChange } from "@/lib/jobs/ustas";

// The formen's work on the tablet (spec 01; plan 04): receiving a car, inspection, and
// the workshop steps up to handover. The database enforces the preconditions of each
// status (job_orders_intake_guard); these functions are the normal way to meet them.

export type IntakeSlot = (typeof INTAKE_PHOTO_SLOTS)[number];
/** The six intake photo slots, in screen order (spec 01, 3.4). */
export const INTAKE_SLOTS = INTAKE_PHOTO_SLOTS;

export class OwnerQuestionRequiredError extends Error {
  constructor(readonly lastClientId: string) {
    super("The client differs from the last visit: ask whether the owner changed");
  }
}

/** Input the formen can correct (a malformed value), as opposed to a refused rule. */
export class ClientInputError extends Error {}

export class OdometerReasonRequiredError extends Error {
  constructor(readonly previousKm: number) {
    super(`The odometer is below the last reading (${previousKm} km): a reason is required`);
  }
}

/** Each intake photo is evidence for one job only: six distinct, unused attachments. */
export class IntakePhotoReusedError extends Error {}

/** A service without an usta: it has one or more (plan 04b, U1). */
export class UstaRequiredError extends ClientInputError {}

/** A change that takes something away (an usta off a service) without saying why. */
export class ReasonRequiredError extends ClientInputError {}

/** A VÖEN that is not 10 digits; an individual may leave it empty. */
export class InvalidVoenError extends ClientInputError {}

/**
 * What the formen's screen showed is no longer so: another tablet changed the usta or the
 * bay meanwhile (plan 04d, D6). Nothing is written; the board refreshes.
 */
export class AssignmentChangedError extends ClientInputError {}

/** Services and parts belong to a finding: without "Nə tapıldı?" nothing is saved (C1). */
export class FindingRequiredError extends ClientInputError {}

/** A finding needs at least one photo or video (R2). */
export class FindingPhotoRequiredError extends ClientInputError {}

/** An old part is returned, disposed of or claimed: the formen says which (R7). */
export class DispositionRequiredError extends ClientInputError {}

/** A failed quality check says what failed, so the usta knows what to fix (plan 04d, D9). */
export class CheckNotesRequiredError extends ClientInputError {}

/** The intake's "Usta sonra" chip: no usta yet, said on purpose (plan 04d, B1). */
export const USTA_LATER = "later";

/**
 * The usta chosen at intake: an usta, or "later" said on purpose. Nothing is preselected,
 * so an empty choice is refused rather than defaulted (plan 04d, B1).
 */
export function intakeUsta(value: string): string | undefined {
  if (value === USTA_LATER) return undefined;
  if (!isUuid(value)) throw new UstaRequiredError("Choose the usta, or say it comes later");
  return value;
}

/** How the car was matched to its VIN (3.2; R8). */
export type VinCheck = "LAST6_CONFIRMED" | "NEW_VEHICLE";

export interface ReceiveInput extends Omit<OpenJobInput, "ownerChanged"> {
  /** Required only when the client differs from the vehicle's last job. */
  ownerChanged?: boolean;
  photos: Record<IntakeSlot, string>;
  odometer: { valueKm: number; reason?: string };
  confirmation: { signerName: string; signerPhone: string; signatureAttachmentId: string };
  vinCheck: VinCheck;
}

export interface ReceiveResult {
  jobId: string;
  number: string;
  contractCheck: ContractCheck;
  belowPrevious: boolean;
  aboveDailyLimit: boolean;
  /** A new vehicle gets its first QR sticker, to print now. */
  newStickerToken: string | null;
}

/** The client of the vehicle's last job, if any (spec 00, section 3a). */
export async function lastClientOf(db: Db | Tx, vehicleId: string): Promise<string | null> {
  const [last] = await db
    .select({ contragentId: jobOrders.contragentId })
    .from(jobOrders)
    .where(eq(jobOrders.vehicleId, vehicleId))
    .orderBy(desc(jobOrders.createdAt))
    .limit(1);
  return last?.contragentId ?? null;
}

/**
 * The odometer at intake (3.4; R9): whole kilometres, and a reason when it is below the
 * vehicle's last reading. Checked on the photo step and again at "Saxla".
 */
export async function checkOdometer(
  db: Db | Tx,
  vehicleId: string,
  odometer: { valueKm: number; reason?: string },
): Promise<void> {
  if (!Number.isSafeInteger(odometer.valueKm) || odometer.valueKm < 0) {
    throw new ClientInputError("The odometer is a whole number of kilometres");
  }
  const [previous] = await db
    .select({ valueKm: odometerReadings.valueKm })
    .from(odometerReadings)
    .where(eq(odometerReadings.vehicleId, vehicleId))
    .orderBy(desc(odometerReadings.createdAt))
    .limit(1);
  if (previous && odometer.valueKm < previous.valueKm && !odometer.reason?.trim()) {
    throw new OdometerReasonRequiredError(previous.valueKm);
  }
}

/**
 * "Saxla" at the end of intake (spec 01, 3.2-3.5): opens the job in QEBUL with its six
 * photos, the odometer reading and the confirmation, all in one transaction.
 */
export async function receiveVehicle(tx: Tx, input: ReceiveInput): Promise<ReceiveResult> {
  for (const slot of INTAKE_PHOTO_SLOTS) {
    if (!input.photos[slot]) throw new Error(`The ${slot} photo is missing`);
  }
  const photoIds = INTAKE_PHOTO_SLOTS.map((slot) => input.photos[slot]);
  if (new Set(photoIds).size !== photoIds.length) {
    throw new IntakePhotoReusedError("The six intake photos must be different files");
  }
  // Taken for this intake: uploaded by this formen today, and not on another job.
  const [fresh] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(attachments)
    .where(
      and(
        inArray(attachments.id, photoIds),
        sql`${attachments.createdBy} = current_actor()`,
        sql`${attachments.createdAt} > now() - interval '1 day'`,
      ),
    );
  const [used] = await tx
    .select({ id: intakePhotos.id })
    .from(intakePhotos)
    .where(inArray(intakePhotos.attachmentId, photoIds))
    .limit(1);
  if (fresh!.n !== photoIds.length || used) {
    throw new IntakePhotoReusedError("Intake photos are taken for this intake, by this formen");
  }

  const lastClient = await lastClientOf(tx, input.vehicleId);
  const asked = lastClient !== null && lastClient !== input.contragentId;
  if (asked && input.ownerChanged === undefined) throw new OwnerQuestionRequiredError(lastClient);

  await checkOdometer(tx, input.vehicleId, input.odometer);

  const job = await openJob(tx, { ...input, ownerChanged: asked ? input.ownerChanged : undefined });
  await tx.insert(intakePhotos).values(
    INTAKE_PHOTO_SLOTS.map((slot) => ({
      jobOrderId: job.id,
      slot,
      attachmentId: input.photos[slot],
    })),
  );
  const [reading] = await tx
    .insert(odometerReadings)
    .values({
      vehicleId: input.vehicleId,
      jobOrderId: job.id,
      valueKm: input.odometer.valueKm,
      photoId: input.photos.ODOMETER,
      reason: input.odometer.reason?.trim() || null,
    })
    .returning({
      belowPrevious: odometerReadings.belowPrevious,
      aboveDailyLimit: odometerReadings.aboveDailyLimit,
    });
  await tx.insert(intakeConfirmations).values({
    jobOrderId: job.id,
    method: "SIGNATURE",
    signerName: input.confirmation.signerName.trim(),
    signerPhone: input.confirmation.signerPhone.trim(),
    signatureAttachmentId: input.confirmation.signatureAttachmentId,
    vinCheck: input.vinCheck,
  });

  const [sticker] = await tx
    .select({ id: qrStickers.id })
    .from(qrStickers)
    .where(eq(qrStickers.vehicleId, input.vehicleId))
    .limit(1);
  let newStickerToken: string | null = null;
  if (!sticker) {
    const [v] = await tx
      .select({ qrToken: vehicles.qrToken })
      .from(vehicles)
      .where(eq(vehicles.id, input.vehicleId));
    await tx.insert(qrStickers).values({ vehicleId: input.vehicleId, qrToken: v!.qrToken });
    newStickerToken = v!.qrToken;
  }

  return {
    jobId: job.id,
    number: job.number,
    contractCheck: job.contractCheck,
    belowPrevious: reading!.belowPrevious,
    aboveDailyLimit: reading!.aboveDailyLimit,
    newStickerToken,
  };
}

// --- Inspection (spec 01, 3.6) -----------------------------------------------------
// Rows are added from intake until the work is done; the database refuses them on a
// closed job and marks them additional once the estimate is with the client (0028).

export async function addFinding(
  tx: Tx,
  jobId: string,
  input: { mechanicId: string; description: string; attachmentIds: string[] },
): Promise<string> {
  await requirePermission(tx, "RECORD_INSPECTION");
  if (input.attachmentIds.length === 0) {
    throw new Error("A finding needs at least one photo or video (R2)");
  }
  const [finding] = await tx
    .insert(inspectionFindings)
    .values({
      jobOrderId: jobId,
      mechanicId: input.mechanicId,
      description: input.description.trim(),
    })
    .returning({ id: inspectionFindings.id });
  await tx
    .insert(inspectionFindingAttachments)
    .values(input.attachmentIds.map((attachmentId) => ({ findingId: finding!.id, attachmentId })));
  return finding!.id;
}

/**
 * A correction to a finding once inspection is over (3.6): a new row pointing at the one
 * it corrects, with the reason. The original stays as it was.
 */
export async function correctFinding(
  tx: Tx,
  findingId: string,
  input: { description: string; mechanicId: string; attachmentIds: string[] },
  reason: string,
): Promise<string> {
  await requirePermission(tx, "RECORD_INSPECTION");
  if (reason.trim() === "") throw new ClientInputError("A correction needs a reason");
  const [original] = await tx
    .select({ jobId: inspectionFindings.jobOrderId })
    .from(inspectionFindings)
    .where(eq(inspectionFindings.id, findingId));
  if (!original) throw new ClientInputError("No such finding");
  const [row] = await withReason(tx, reason.trim(), () =>
    tx
      .insert(inspectionFindings)
      .values({
        jobOrderId: original.jobId,
        mechanicId: input.mechanicId,
        description: input.description.trim(),
        correctsId: findingId,
        correctionReason: reason.trim(),
      })
      .returning({ id: inspectionFindings.id }),
  );
  await tx
    .insert(inspectionFindingAttachments)
    .values(input.attachmentIds.map((attachmentId) => ({ findingId: row!.id, attachmentId })));
  return row!.id;
}

/**
 * The job's lead usta, chosen at intake or later (3.6, "Select the mechanic"; plan 04d, D1):
 * every record on the job defaults to him (findings, services, old parts, the check). `expected` is
 * the mechanic the formen's screen showed (null: none). If another tablet changed it since,
 * the change is refused instead of overwriting theirs (plan 04d, D6).
 */
export async function assignMechanic(
  tx: Tx,
  jobId: string,
  mechanicId: string,
  expected?: string | null,
): Promise<void> {
  await requirePermission(tx, "RECORD_INSPECTION");
  if (expected !== undefined) {
    const [job] = await tx
      .select({ mechanicId: jobOrders.mechanicId })
      .from(jobOrders)
      .where(eq(jobOrders.id, jobId))
      .for("update");
    const current = job?.mechanicId ?? null;
    // Someone else chose the same usta: nothing to change, nothing to refuse.
    if (current === mechanicId) return;
    if (current !== expected) {
      throw new AssignmentChangedError("The job's usta changed since the screen was drawn");
    }
  }
  await withReason(tx, "audit.mechanicAssigned", () =>
    tx.update(jobOrders).set({ mechanicId }).where(eq(jobOrders.id, jobId)),
  );
}

/** A planned service and the ustas who do it (plan 04b, U1); the split comes later (U2). */
export async function addPlannedService(
  tx: Tx,
  jobId: string,
  input: { description: string; mechanicIds: string[] },
): Promise<string> {
  await requirePermission(tx, "RECORD_INSPECTION");
  const ustas = [...new Set(input.mechanicIds)];
  if (ustas.length === 0) throw new UstaRequiredError("A service has one or more ustas");
  const [row] = await tx
    .insert(plannedServices)
    .values({ jobOrderId: jobId, description: input.description.trim() })
    .returning({ id: plannedServices.id });
  await tx
    .insert(serviceMechanics)
    .values(ustas.map((mechanicId) => ({ plannedServiceId: row!.id, mechanicId })));
  return row!.id;
}

/**
 * The ustas on a service from now on (U1): new ones are added, ones left out are taken off
 * with the reason. Any change clears the service's split for management to set again.
 * `expected` is the set the formen's screen showed: if another tablet changed the service
 * since, the change is refused rather than written over theirs (plan 04d, D6). The same
 * set chosen on two tablets is not a conflict.
 */
export async function setServiceMechanics(
  tx: Tx,
  serviceId: string,
  mechanicIds: string[],
  reason: string,
  expected?: string[],
): Promise<void> {
  await requirePermission(tx, "RECORD_INSPECTION");
  const wanted = new Set(mechanicIds);
  if (wanted.size === 0) throw new UstaRequiredError("A service keeps one or more ustas");
  // Changes to one service are serialised on its row (0035), so the check below holds.
  await tx
    .select({ id: plannedServices.id })
    .from(plannedServices)
    .where(eq(plannedServices.id, serviceId))
    .for("update");
  const active = await tx
    .select({ id: serviceMechanics.id, mechanicId: serviceMechanics.mechanicId })
    .from(serviceMechanics)
    .where(and(eq(serviceMechanics.plannedServiceId, serviceId), isNull(serviceMechanics.endedAt)));
  const current = active.map((a) => a.mechanicId);
  if (sameUstas(current, [...wanted])) return;
  if (expected !== undefined && !sameUstas(current, expected)) {
    throw new AssignmentChangedError("The service's ustas changed since the screen was drawn");
  }
  const { joining, leaving } = ustaChange(current, [...wanted]);
  if (leaving.length > 0 && reason.trim() === "") {
    throw new ReasonRequiredError("Taking an usta off a service needs a reason");
  }
  await withReason(tx, reason.trim() || "audit.serviceMechanicsChanged", async () => {
    for (const row of active.filter((a) => leaving.includes(a.mechanicId))) {
      await tx
        .update(serviceMechanics)
        .set({ endedAt: sql`now()`, endedBy: sql`current_actor()`, endReason: reason.trim() })
        .where(eq(serviceMechanics.id, row.id));
    }
    if (joining.length > 0) {
      await tx
        .insert(serviceMechanics)
        .values(joining.map((mechanicId) => ({ plannedServiceId: serviceId, mechanicId })));
    }
    await tx
      .update(serviceMechanics)
      .set({ share: null })
      .where(
        and(
          eq(serviceMechanics.plannedServiceId, serviceId),
          isNull(serviceMechanics.endedAt),
          isNotNull(serviceMechanics.share),
        ),
      );
  });
}

/**
 * Changes the job's lead usta from the panel (plan 04d, D1), checked against the lead the
 * panel showed (`expected`, null: none). `follow` lists the services that move with him:
 * each must still have the old lead as its only usta, or nothing is written. Returns the
 * services that moved, so an undo can move exactly those back. `to` null takes the lead
 * off (an undo back to "no usta yet").
 */
export async function changeLead(
  tx: Tx,
  jobId: string,
  to: string | null,
  expected: string | null,
  follow: string[] = [],
): Promise<string[]> {
  await requirePermission(tx, "RECORD_INSPECTION");
  const [job] = await tx
    .select({ mechanicId: jobOrders.mechanicId })
    .from(jobOrders)
    .where(eq(jobOrders.id, jobId))
    .for("update");
  if (!job) throw new ClientInputError("No such job");
  const current = job.mechanicId ?? null;
  // Another tablet made the same change: nothing to change, nothing to refuse.
  if (current === to) return [];
  if (current !== expected) {
    throw new AssignmentChangedError("The job's lead changed since the screen was drawn");
  }
  if (follow.length > 0 && (to === null || expected === null)) {
    throw new ClientInputError("Services follow from one lead to another");
  }
  await withReason(tx, "audit.mechanicAssigned", () =>
    tx.update(jobOrders).set({ mechanicId: to }).where(eq(jobOrders.id, jobId)),
  );
  const moved = [...new Set(follow)];
  if (moved.length > 0) {
    const own = await tx
      .select({ id: plannedServices.id })
      .from(plannedServices)
      .where(and(eq(plannedServices.jobOrderId, jobId), inArray(plannedServices.id, moved)));
    if (own.length !== moved.length) throw new ClientInputError("A service of another job");
    for (const serviceId of moved) {
      // Refused (changed elsewhere) unless the old lead is still alone on it.
      await setServiceMechanics(tx, serviceId, [to!], "audit.leadFollowed", [expected!]);
    }
  }
  return moved;
}

export async function addPartsRequest(
  tx: Tx,
  jobId: string,
  input: { description: string; quantity: string; unitHint?: string },
): Promise<string> {
  await requirePermission(tx, "RECORD_INSPECTION");
  const [row] = await tx
    .insert(partsRequests)
    .values({
      jobOrderId: jobId,
      description: input.description.trim(),
      quantity: Quantity.parse(input.quantity).toDb(),
      unitHint: input.unitHint?.trim() || null,
    })
    .returning({ id: partsRequests.id });
  return row!.id;
}

/** One "Saxla" on the finding form (4.1): the finding with its evidence, its work, its parts. */
export interface FindingInput {
  /** Who found it; empty means the job's lead (plan 04d, D1). */
  mechanicId?: string;
  description: string;
  attachmentIds: string[];
  /** A correction of an earlier finding, with the reason (3.6). */
  corrects?: { findingId: string; reason: string };
  /** The work it needs and the ustas on it; none ticked means the finding's usta. */
  service?: { description: string; mechanicIds: string[] };
  parts?: { description: string; quantity: string; unitHint?: string }[];
}

/**
 * Saves a finding (or its correction), then the service and parts it needs, all or
 * nothing. A service or parts without a finding are refused: on their own they would be
 * invisible on the job card and to the warehouse (plan 04d, C1).
 */
export async function saveFinding(tx: Tx, jobId: string, input: FindingInput): Promise<string> {
  await requirePermission(tx, "RECORD_INSPECTION");
  if (input.description.trim() === "") {
    throw new FindingRequiredError("Services and parts are saved with their finding");
  }
  // The finder defaults to the lead; every finding still names its usta (R3).
  const mechanicId = await workMechanic(tx, jobId, input.mechanicId);
  if (!isUuid(mechanicId)) throw new UstaRequiredError("A finding names its usta (R3)");
  if (input.attachmentIds.length === 0) {
    throw new FindingPhotoRequiredError("A finding needs at least one photo or video (R2)");
  }
  const finding = { ...input, mechanicId };
  const id = input.corrects
    ? await correctFinding(tx, input.corrects.findingId, finding, input.corrects.reason)
    : await addFinding(tx, jobId, finding);
  const service = input.service?.description.trim();
  if (service) {
    await addPlannedService(tx, jobId, {
      description: service,
      mechanicIds: serviceUstas(mechanicId, input.service!.mechanicIds),
    });
  }
  for (const part of input.parts ?? []) {
    if (part.description.trim()) await addPartsRequest(tx, jobId, part);
  }
  return id;
}

/** "Anbara göndər": the parts list goes to the warehouse queue (BAXIS). */
export async function sendToWarehouse(tx: Tx, jobId: string): Promise<void> {
  await moveJob(tx, jobId, "BAXIS", "audit.sentToWarehouse");
}

// --- Workshop (spec 01, 3.7) -------------------------------------------------------

/** Start work (TEMIRDE). Until stock issues exist, every parts request must be settled (B8). */
export async function startWork(tx: Tx, jobId: string): Promise<void> {
  await moveJob(tx, jobId, "TEMIRDE", "audit.workStarted");
}

/** A move the board did not offer for the job as it stands now (plan 04c, K4). */
export class MoveNotOfferedError extends ClientInputError {}

/**
 * A move from the formen panel. The server decides what is offered, from the job as it
 * stands (status, findings, a hold), with the same rules as the board (lib/jobs/board);
 * the quality check and the handover are recorded on their own screens.
 */
export async function moveFromBoard(
  tx: Tx,
  jobId: string,
  move: MoveId,
  reason: string,
): Promise<void> {
  const { rows } = await tx.execute<{ status: JobStatus; findings: number; held: boolean }>(sql`
    SELECT j.status,
           (SELECT count(*) FROM inspection_findings f WHERE f.job_order_id = j.id)::int AS findings,
           coalesce(j.contract_decision = 'HOLD_FOR_MANAGEMENT', false) AS held
      FROM job_orders j WHERE j.id = ${jobId} FOR UPDATE`);
  const job = rows[0];
  const offered = job && formenMoves(job).find((m) => m.id === move);
  if (!offered || offered.kind === "form") throw new MoveNotOfferedError(`${move} is not offered`);
  if (move === "sendToWarehouse") return sendToWarehouse(tx, jobId);
  if (move === "startWork") return startWork(tx, jobId);
  if (move === "waitForParts") return waitForParts(tx, jobId, reason);
  if (move === "backToRepair") return backToRepair(tx, jobId, reason);
  throw new MoveNotOfferedError(`${move} is not a board move`);
}

/** "Hissə gözlənilir" from the board (plan 04c, K4): a part turned out missing during work. */
export async function waitForParts(tx: Tx, jobId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new ReasonRequiredError("Waiting for parts needs a reason");
  await moveJob(tx, jobId, "HISSE_GOZLEYIR", reason.trim());
}

/** "Təmirə qaytar" (plan 04c, K4): a ready car goes back to work, with the reason. */
export async function backToRepair(tx: Tx, jobId: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new ReasonRequiredError("A step back needs a reason");
  await moveJob(tx, jobId, "TEMIRDE", reason.trim());
}

/**
 * The usta for a record (R3): the one the formen chose, else the job's lead (plan 04d, D1).
 * A finding, a quality check or a removed part always names one; with no lead yet the
 * formen has to choose.
 */
async function workMechanic(tx: Tx, jobId: string, chosen?: string): Promise<string> {
  if (chosen) return chosen;
  const [job] = await tx
    .select({ mechanicId: jobOrders.mechanicId })
    .from(jobOrders)
    .where(eq(jobOrders.id, jobId));
  if (!job?.mechanicId) throw new UstaRequiredError("Choose the usta: the job has no lead yet");
  return job.mechanicId;
}

/** What happens to an old part (R7), in screen order. */
export const DISPOSITIONS = ["RETURNED_TO_CLIENT", "DISPOSED", "WARRANTY_CLAIM"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];

export async function recordRemovedPart(
  tx: Tx,
  jobId: string,
  input: {
    description: string;
    photoId: string;
    disposition: Disposition;
    mechanicId?: string;
  },
): Promise<string> {
  await requirePermission(tx, "RECORD_INSPECTION");
  // Nothing is preselected on the form, so a missing answer is the formen's to give (C5).
  if (!DISPOSITIONS.includes(input.disposition)) {
    throw new DispositionRequiredError("Say what happens to the old part");
  }
  const mechanicId = await workMechanic(tx, jobId, input.mechanicId);
  const [row] = await tx
    .insert(removedParts)
    .values({ jobOrderId: jobId, ...input, mechanicId, description: input.description.trim() })
    .returning({ id: removedParts.id });
  return row!.id;
}

/** The checklist items from the `quality_checklist` setting (plan 04, B10). */
export async function qualityChecklist(db: Db | Tx): Promise<string[]> {
  return (
    (await getSetting<string[]>(db, "quality_checklist")) ?? [
      "TEST_DRIVE",
      "NO_WARNING_LIGHTS",
      "FLUIDS_CHECKED",
      "CAR_CLEAN",
    ]
  );
}

/**
 * The quality check (spec 01, 3.7). When every item passes, the job moves to HAZIR;
 * otherwise it stays in work, and the notes say what failed (plan 04d, D9). Returns
 * whether it passed.
 */
export async function qualityCheck(
  tx: Tx,
  jobId: string,
  input: {
    items: Record<string, boolean>;
    dashboardPhotoId: string;
    mechanicId?: string;
    notes?: string;
    /** "Uğursuz: təmirdə qalsın": the formen fails the check whatever is ticked. */
    failed?: boolean;
  },
): Promise<boolean> {
  await requirePermission(tx, "RECORD_INSPECTION");
  const checklist = await qualityChecklist(tx);
  const passed = !input.failed && checklist.every((item) => input.items[item] === true);
  if (!passed && !input.notes?.trim()) {
    throw new CheckNotesRequiredError("A failed quality check needs notes");
  }
  await tx.insert(qualityChecks).values({
    jobOrderId: jobId,
    mechanicId: await workMechanic(tx, jobId, input.mechanicId),
    itemsChecked: input.items,
    passed,
    dashboardPhotoId: input.dashboardPhotoId,
    notes: input.notes?.trim() || null,
  });
  if (passed) await moveJob(tx, jobId, "HAZIR", "audit.qualityPassed");
  return passed;
}

/**
 * Handover (spec 01, 3.7; plan 04, B11): the Təhvil-Təslim aktı is numbered, signed by
 * the person collecting the car, and the job moves to TEHVIL_VERILDI (or closes, if paid).
 */
export async function handOver(
  tx: Tx,
  jobId: string,
  signer: { signerName: string; signerPhone: string; signatureAttachmentId: string },
): Promise<{ documentId: string; number: string; status: JobStatus }> {
  const documentId = await createDraft(tx, { type: "TEHVIL_TESLIM", jobOrderId: jobId });
  await tx.insert(documentSignatures).values({
    documentId,
    signerName: signer.signerName.trim(),
    signerPhone: signer.signerPhone.trim(),
    signatureAttachmentId: signer.signatureAttachmentId,
  });
  const number = await submitDocument(tx, documentId);
  const status = await moveJob(tx, jobId, "TEHVIL_VERILDI", "audit.handedOver");
  return { documentId, number, status };
}

// --- QR stickers (spec 01, section 4; R8) -------------------------------------------

/** The vehicle a scanned sticker belongs to; a replaced sticker still resolves, with a warning. */
export async function findByQrToken(
  db: Db | Tx,
  token: string,
): Promise<{ vehicleId: string; replaced: boolean } | null> {
  const [sticker] = await db
    .select({ vehicleId: qrStickers.vehicleId, status: qrStickers.status })
    .from(qrStickers)
    .where(eq(qrStickers.qrToken, token.trim()));
  if (sticker) return { vehicleId: sticker.vehicleId, replaced: sticker.status === "REPLACED" };
  const [vehicle] = await db
    .select({ id: vehicles.id })
    .from(vehicles)
    .where(eq(vehicles.qrToken, token.trim()));
  return vehicle ? { vehicleId: vehicle.id, replaced: false } : null;
}

/** Reprints a lost or damaged sticker with a new token; the old one is marked REPLACED. */
export async function reprintSticker(tx: Tx, vehicleId: string, reason: string): Promise<string> {
  await requirePermission(tx, "PRINT_STICKER");
  if (reason.trim() === "") throw new Error("A reprint needs a reason");
  return withReason(tx, reason.trim(), async () => {
    const replaced = await tx
      .update(qrStickers)
      .set({ status: "REPLACED", replaceReason: reason.trim() })
      .where(and(eq(qrStickers.vehicleId, vehicleId), eq(qrStickers.status, "ACTIVE")))
      .returning({ id: qrStickers.id });
    const [current] = await tx
      .select({ qrToken: vehicles.qrToken })
      .from(vehicles)
      .where(eq(vehicles.id, vehicleId));
    if (!current) throw new ClientInputError("No such vehicle");
    if (replaced.length === 0) {
      // A label printed before stickers were recorded: keep its token as replaced, so a
      // scan of it still warns instead of finding nothing.
      await tx.insert(qrStickers).values({
        vehicleId,
        qrToken: current.qrToken,
        status: "REPLACED",
        replaceReason: reason.trim(),
      });
    }
    // 128 random bits (spec 01, section 4).
    const token = randomBytes(16).toString("hex");
    await tx.update(vehicles).set({ qrToken: token }).where(eq(vehicles.id, vehicleId));
    await tx.insert(qrStickers).values({ vehicleId, qrToken: token });
    return token;
  });
}

// --- Clients at intake (spec 01, 3.3) ------------------------------------------------

/**
 * A new client from the intake screen; a legal entity needs its 10-digit VÖEN. Spaces and
 * dashes are ignored, so "-" (written for "none") leaves an individual without one.
 */
export async function createClient(
  tx: Tx,
  input: { kind: "FIZIKI" | "HUQUQI"; name: string; voen?: string; phone?: string; email?: string },
): Promise<string> {
  await requirePermission(tx, "CREATE_JOB");
  const voen = input.voen?.replace(/[\s-]/g, "") || null;
  if (voen ? !/^\d{10}$/.test(voen) : input.kind === "HUQUQI") {
    throw new InvalidVoenError("A VÖEN is 10 digits; a legal entity needs one");
  }
  if (input.name.trim() === "") throw new ClientInputError("A client needs a name");
  const [row] = await tx
    .insert(contragents)
    .values({
      kind: input.kind,
      name: input.name.trim(),
      voen,
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      isCustomer: true,
    })
    .returning({ id: contragents.id });
  return row!.id;
}
