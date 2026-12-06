"use server";

import { NotSignedInError } from "@/lib/auth";
import { peekSessionUser, withSessionActor } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { DbGuardError } from "@/lib/db/errors";
import type { Tx } from "@/lib/db/types";
import { isUuid } from "@/lib/db/uuid";
import {
  AssignmentChangedError,
  changeLead,
  ClientInputError,
  moveFromBoard,
  MoveNotOfferedError,
  ReasonRequiredError,
  setServiceMechanics,
  UstaRequiredError,
} from "@/lib/intake";
import { boardData, jobPanel, type BoardData, type JobPanel } from "@/lib/intake/panel";
import type { MoveId } from "@/lib/jobs/board";
import { PermissionError } from "@/lib/permissions";
import { assignBay, BayTakenError, releaseBay, swapBays } from "@/lib/workshop";

// Server actions for the formen panel (plan 04c). Unlike the recording screens' actions
// they return a result instead of redirecting: the board moves a card at once and rolls
// it back when the database refuses (K10). Each runs as the signed-in user.

export type Why =
  | "notPermitted"
  | "reasonRequired"
  | "conditionsMissing"
  | "changed"
  | "assignChanged"
  | "bayTaken"
  | "ustaRequired"
  | "signedOut"
  | "generic";
export type Result = { ok: true } | { ok: false; why: Why };

function why(e: unknown): Why {
  if (e instanceof NotSignedInError) return "signedOut";
  if (e instanceof PermissionError) return "notPermitted";
  if (e instanceof ReasonRequiredError) return "reasonRequired";
  // The job changed on another device since the board was drawn.
  if (e instanceof MoveNotOfferedError) return "changed";
  if (e instanceof AssignmentChangedError) return "assignChanged";
  if (e instanceof BayTakenError) return "bayTaken";
  if (e instanceof UstaRequiredError) return "ustaRequired";
  if (e instanceof DbGuardError || e instanceof ClientInputError) return "conditionsMissing";
  console.error(e);
  return "generic";
}

async function run(fn: (tx: Tx) => Promise<unknown>): Promise<Result> {
  try {
    await withSessionActor(fn);
    return { ok: true };
  } catch (e) {
    return { ok: false, why: why(e) };
  }
}

export async function moveCard(jobId: string, move: MoveId, reason = ""): Promise<Result> {
  if (!isUuid(jobId) || typeof move !== "string") return { ok: false, why: "generic" };
  return run((tx) => moveFromBoard(tx, jobId, move, reason));
}

/** A current value the panel showed: an id, or null for none (plan 04d, D6). */
const shown = (id: string | null) => id === null || isUuid(id);
const ids = (list: unknown) =>
  Array.isArray(list) && list.every((id) => typeof id === "string" && isUuid(id));

/**
 * The job's lead usta (plan 04d, D1). `expected` is the lead the panel showed; if another
 * tablet changed it since, the change is refused as "assignChanged" and the board
 * refreshes (D6). `follow` are the services that move with him (each still the old lead's
 * alone); the result names the ones that moved, for the undo. `mechanicId` null is the
 * undo back to "no usta yet".
 */
export async function setLead(
  jobId: string,
  mechanicId: string | null,
  expected: string | null,
  follow: string[] = [],
): Promise<Result & { moved?: string[] }> {
  if (!isUuid(jobId) || !shown(mechanicId) || !shown(expected) || !ids(follow)) {
    return { ok: false, why: "generic" };
  }
  let moved: string[] = [];
  const result = await run(async (tx) => {
    moved = await changeLead(tx, jobId, mechanicId, expected, follow);
  });
  return result.ok ? { ok: true, moved } : result;
}

/**
 * The ustas on one service, from its row in the panel (plan 04b, U1; plan 04d, D1).
 * `expected` is the set the panel showed (D6); taking one off needs the reason.
 */
export async function setServiceUstas(
  serviceId: string,
  mechanicIds: string[],
  expected: string[],
  reason = "",
): Promise<Result> {
  if (!isUuid(serviceId) || !ids(mechanicIds) || !ids(expected) || typeof reason !== "string") {
    return { ok: false, why: "generic" };
  }
  return run((tx) => setServiceMechanics(tx, serviceId, mechanicIds, reason, expected));
}

/** The car's bay; `expected` is the bay the panel showed, as for the usta (D6). */
export async function setBay(
  jobId: string,
  bayId: string,
  expected: string | null,
): Promise<Result> {
  if (!isUuid(jobId) || !isUuid(bayId) || !shown(expected)) return { ok: false, why: "generic" };
  return run((tx) => assignBay(tx, jobId, bayId, expected));
}

/**
 * Two cars change places (plan 04d, D2): `jobId` goes to `otherJobId`'s bay and that car to
 * `jobId`'s (or off the bays). `expected` and `expectedOther` are the bays the screen
 * showed for each; if either moved since, the swap is refused as "assignChanged".
 */
export async function swapBay(
  jobId: string,
  otherJobId: string,
  expected: string | null,
  expectedOther: string,
): Promise<Result> {
  if (!isUuid(jobId) || !isUuid(otherJobId) || !shown(expected) || !isUuid(expectedOther)) {
    return { ok: false, why: "generic" };
  }
  return run((tx) => swapBays(tx, jobId, otherJobId, { a: expected, b: expectedOther }));
}

export async function clearBay(jobId: string, reason: string): Promise<Result> {
  if (!isUuid(jobId)) return { ok: false, why: "generic" };
  return run((tx) => releaseBay(tx, jobId, reason));
}

/** The board again, for the 20-second refresh (K10). */
export async function loadBoard(): Promise<BoardData | null> {
  // A refresh is not the formen using the tablet: it must not hold off the idle lock.
  if (!(await peekSessionUser())) return null;
  return boardData(getDb());
}

export async function loadPanel(jobId: string): Promise<JobPanel | null> {
  if (!(await peekSessionUser())) return null;
  if (!isUuid(jobId)) return null;
  return jobPanel(getDb(), jobId);
}
