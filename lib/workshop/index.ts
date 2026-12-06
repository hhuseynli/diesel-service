import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { bayAssignments, workshopBays } from "@/db/schema";
import { withReason } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import { toGuardError } from "@/lib/db/errors";
import {
  AssignmentChangedError,
  ClientInputError,
  ReasonRequiredError,
  receiveVehicle,
  type ReceiveInput,
  type ReceiveResult,
} from "@/lib/intake";
import { requirePermission } from "@/lib/permissions";

// Which car stands on which bay (plan 04c, K9). The database enforces one car per bay and
// one bay per car, only while the car is in the workshop, and frees a bay when its car
// leaves (bay_assignments_guard, job_leaves_bay).

/** The bay already holds another car (two tablets at once, or a stale board). */
export class BayTakenError extends ClientInputError {}

function uniqueViolation(e: unknown): boolean {
  for (let x = e; x; x = (x as { cause?: unknown }).cause) {
    if ((x as { code?: string }).code === "23505") return true;
  }
  return false;
}

/**
 * Puts a car on a bay; a car already on another bay moves, ending that row. `expected` is
 * the bay the formen's screen showed for the car (null: none); if another tablet moved the
 * car since, the move is refused instead of undoing theirs (plan 04d, D6).
 */
export async function assignBay(
  tx: Tx,
  jobId: string,
  bayId: string,
  expected?: string | null,
): Promise<void> {
  await requirePermission(tx, "PLACE_CAR");
  const [current] = await tx
    .select({ id: bayAssignments.id, bayId: bayAssignments.bayId })
    .from(bayAssignments)
    .where(and(eq(bayAssignments.jobOrderId, jobId), isNull(bayAssignments.endedAt)))
    .for("update");
  if (current?.bayId === bayId) return;
  if (expected !== undefined && (current?.bayId ?? null) !== expected) {
    throw new AssignmentChangedError("The car's bay changed since the screen was drawn");
  }
  await withReason(tx, "audit.bayAssigned", async () => {
    if (current) await end(tx, current.id, "audit.bayMoved");
    try {
      await tx.insert(bayAssignments).values({ jobOrderId: jobId, bayId });
    } catch (e) {
      throw uniqueViolation(e) ? new BayTakenError("The bay already holds a car", { cause: e }) : e;
    }
  });
}

/**
 * Two cars change places (plan 04d, D2): A goes to B's bay and B to A's, or off the bays
 * when A stood on none. `expected` is what the formen's screen showed for each (A: its bay
 * or null; B: its bay); if either car moved since, nothing changes. Both open rows are
 * locked in bay-id order, so two tablets swapping the same pair the other way round wait
 * for each other instead of deadlocking. History stays append-only: both rows end with the
 * reason `audit.baySwapped` and new rows are inserted.
 */
export async function swapBays(
  tx: Tx,
  jobA: string,
  jobB: string,
  expected: { a: string | null; b: string },
): Promise<void> {
  await requirePermission(tx, "PLACE_CAR");
  if (jobA === jobB) throw new ClientInputError("A car does not swap with itself");
  const rows = await tx
    .select({
      id: bayAssignments.id,
      jobId: bayAssignments.jobOrderId,
      bayId: bayAssignments.bayId,
    })
    .from(bayAssignments)
    .where(and(inArray(bayAssignments.jobOrderId, [jobA, jobB]), isNull(bayAssignments.endedAt)))
    .orderBy(asc(bayAssignments.bayId))
    .for("update");
  const a = rows.find((r) => r.jobId === jobA);
  const b = rows.find((r) => r.jobId === jobB);
  if ((a?.bayId ?? null) !== expected.a || b?.bayId !== expected.b) {
    throw new AssignmentChangedError("A car moved since the screen was drawn");
  }
  await withReason(tx, "audit.baySwapped", async () => {
    if (a) await end(tx, a.id, "audit.baySwapped");
    await end(tx, b.id, "audit.baySwapped");
    try {
      await tx
        .insert(bayAssignments)
        .values([
          { jobOrderId: jobA, bayId: b.bayId },
          ...(a ? [{ jobOrderId: jobB, bayId: a.bayId }] : []),
        ]);
    } catch (e) {
      throw uniqueViolation(e) ? new BayTakenError("The bay already holds a car", { cause: e }) : e;
    }
  });
}

/**
 * "Saxla" at the end of intake with the bay chosen on its last step (plan 04d, D3): the job
 * opens and the car goes on the bay in one transaction. The bay is placed under a
 * savepoint: if another tablet took it (or management took it out of use) a moment ago,
 * the job still opens, without a bay, and `bay` says so; an intake is never lost to a bay.
 * `bayId` null is "Boksda yer yoxdur", or the step skipped: nothing is written for it.
 */
export async function receiveOntoBay(
  tx: Tx,
  input: ReceiveInput,
  bayId: string | null,
): Promise<ReceiveResult & { bay: "placed" | "taken" | null }> {
  const received = await receiveVehicle(tx, input);
  if (!bayId) return { ...received, bay: null };
  await requirePermission(tx, "PLACE_CAR");
  try {
    await tx.transaction((sp) => assignBay(sp, received.jobId, bayId, null));
    return { ...received, bay: "placed" };
  } catch (e) {
    // Taken by another car, or no longer in use (bay_assignments_guard): not this intake's fault.
    if (e instanceof BayTakenError || toGuardError(e)?.table === "bay_assignments") {
      return { ...received, bay: "taken" };
    }
    throw e;
  }
}

/** Takes a car off its bay, with the reason (it waits outside, it went for a test drive). */
export async function releaseBay(tx: Tx, jobId: string, reason: string): Promise<void> {
  await requirePermission(tx, "PLACE_CAR");
  if (!reason.trim()) throw new ReasonRequiredError("Taking a car off its bay needs a reason");
  const [current] = await tx
    .select({ id: bayAssignments.id })
    .from(bayAssignments)
    .where(and(eq(bayAssignments.jobOrderId, jobId), isNull(bayAssignments.endedAt)))
    .for("update");
  if (!current) return;
  await withReason(tx, reason.trim(), () => end(tx, current.id, reason.trim()));
}

function end(tx: Tx, id: string, reason: string) {
  return tx
    .update(bayAssignments)
    .set({ endedAt: sql`now()`, endedBy: sql`current_actor()`, endReason: reason })
    .where(eq(bayAssignments.id, id));
}

// --- Setting the bays up (management; there is no setup screen yet, plan 04c K9) -------

export interface NewBay {
  code: string;
  name: string;
  kind: "LIFT" | "BAY";
  col: number;
  row: number;
  colSpan?: number;
  rowSpan?: number;
}

/** A new bay or lift at its place on the map. */
export async function addBay(tx: Tx, bay: NewBay): Promise<string> {
  await requirePermission(tx, "SET_UP_BAYS");
  const [row] = await tx
    .insert(workshopBays)
    .values({ ...bay, code: bay.code.trim(), name: bay.name.trim() })
    .returning({ id: workshopBays.id });
  return row!.id;
}

/** A bay taken out of use, or back in; one with a car on it stays in use (0037). */
export async function setBayInUse(tx: Tx, bayId: string, inUse: boolean): Promise<void> {
  await requirePermission(tx, "SET_UP_BAYS");
  await withReason(tx, inUse ? "audit.bayInUse" : "audit.bayOutOfUse", () =>
    tx.update(workshopBays).set({ isActive: inUse }).where(eq(workshopBays.id, bayId)),
  );
}
