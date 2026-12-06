"use server";

import { NotSignedInError } from "@/lib/auth";
import { peekSessionUser, withSessionActor } from "@/lib/auth/context";
import { getDb } from "@/lib/db/client";
import { DbGuardError } from "@/lib/db/errors";
import type { Tx } from "@/lib/db/types";
import { isUuid } from "@/lib/db/uuid";
import {
  assignMechanic,
  ClientInputError,
  moveFromBoard,
  MoveNotOfferedError,
  ReasonRequiredError,
} from "@/lib/intake";
import { boardData, jobPanel, type BoardData, type JobPanel } from "@/lib/intake/panel";
import type { MoveId } from "@/lib/jobs/board";
import { PermissionError } from "@/lib/permissions";
import { assignBay, BayTakenError, releaseBay } from "@/lib/workshop";

// Server actions for the formen panel (plan 04c). Unlike the recording screens' actions
// they return a result instead of redirecting: the board moves a card at once and rolls
// it back when the database refuses (K10). Each runs as the signed-in user.

export type Why =
  | "notPermitted"
  | "reasonRequired"
  | "conditionsMissing"
  | "changed"
  | "bayTaken"
  | "signedOut"
  | "generic";
export type Result = { ok: true } | { ok: false; why: Why };

function why(e: unknown): Why {
  if (e instanceof NotSignedInError) return "signedOut";
  if (e instanceof PermissionError) return "notPermitted";
  if (e instanceof ReasonRequiredError) return "reasonRequired";
  // The job changed on another device since the board was drawn.
  if (e instanceof MoveNotOfferedError) return "changed";
  if (e instanceof BayTakenError) return "bayTaken";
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

export async function setUsta(jobId: string, mechanicId: string): Promise<Result> {
  if (!isUuid(jobId) || !isUuid(mechanicId)) return { ok: false, why: "generic" };
  return run((tx) => assignMechanic(tx, jobId, mechanicId));
}

export async function setBay(jobId: string, bayId: string): Promise<Result> {
  if (!isUuid(jobId) || !isUuid(bayId)) return { ok: false, why: "generic" };
  return run((tx) => assignBay(tx, jobId, bayId));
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
