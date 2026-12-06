import { and, eq, isNull, sql } from "drizzle-orm";
import { bayAssignments } from "@/db/schema";
import { withReason } from "@/lib/audit";
import type { Tx } from "@/lib/db/types";
import { AssignmentChangedError, ClientInputError, ReasonRequiredError } from "@/lib/intake";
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
