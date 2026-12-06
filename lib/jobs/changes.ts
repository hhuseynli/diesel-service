import type { JobStatus } from "./types";

// "What changed" on the board (plan 04d, D9): what is different about a car since the
// formen last looked at it, from another tablet or another person. Pure, so the board
// compares two readings of the same card on the tablet; nothing new is stored on the server.

/** What the formen saw of a card: the parts of it another tablet may change. */
export interface Seen {
  status: JobStatus;
  /** The lead usta's name, or null for none. */
  mechanic: string | null;
  /** The bay's code, or null for none. */
  bay: string | null;
  findings: number;
  held: boolean;
  checked: boolean;
  qcFailed: boolean;
}

export type Change =
  | { kind: "new" }
  | { kind: "status"; from: JobStatus; to: JobStatus }
  | { kind: "usta"; from: string | null; to: string | null }
  | { kind: "bay"; from: string | null; to: string | null }
  | { kind: "findings"; added: number }
  | { kind: "held"; on: boolean }
  | { kind: "checked" }
  | { kind: "qcFailed" };

/** The parts of a card the formen sees, in the form `changesSince` compares. */
export function seenOf(card: Seen): Seen {
  const { status, mechanic, bay, findings, held, checked, qcFailed } = card;
  return { status, mechanic, bay, findings, held, checked, qcFailed };
}

/**
 * The changes between what the formen saw (`before`; undefined: a car he has not seen)
 * and the card now, most telling first. Equal readings give none.
 */
export function changesSince(before: Seen | undefined, now: Seen): Change[] {
  if (!before) return [{ kind: "new" }];
  const out: Change[] = [];
  if (before.status !== now.status)
    out.push({ kind: "status", from: before.status, to: now.status });
  if (now.qcFailed && !before.qcFailed) out.push({ kind: "qcFailed" });
  if (now.checked && !before.checked) out.push({ kind: "checked" });
  if (before.held !== now.held) out.push({ kind: "held", on: now.held });
  if (before.mechanic !== now.mechanic) {
    out.push({ kind: "usta", from: before.mechanic, to: now.mechanic });
  }
  if (before.bay !== now.bay) out.push({ kind: "bay", from: before.bay, to: now.bay });
  if (now.findings > before.findings) {
    out.push({ kind: "findings", added: now.findings - before.findings });
  }
  return out;
}

/** Whether two readings differ in anything `changesSince` reports. */
export function changed(before: Seen | undefined, now: Seen): boolean {
  return changesSince(before, now).length > 0;
}
