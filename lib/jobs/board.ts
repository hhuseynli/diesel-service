import type { JobStatus } from "./types";

// The formen panel's workflow (plan 04c): the seven steps on the board, the moves the
// formen makes himself (K4), what each card waits on, its flags (K6) and timer (K5).
// Pure, so the board's drag, its buttons and its keyboard path share one definition.
// The database still decides: every move goes through lib/jobs.moveJob and its guards.

/** Qəbul, Baxış, Təsdiq, Təmir, Hazır, Təhvil, Bağlandı (`job.progress.p0`–`p6`). */
export const STEPS = [0, 1, 2, 3, 4, 5, 6] as const;
export type Step = (typeof STEPS)[number];

export const STEP_OF: Record<JobStatus, Step> = {
  QEBUL: 0,
  BAXIS: 1,
  QIYMETLENDIRME: 1,
  TESDIQ_GOZLEYIR: 2,
  TESDIQLENDI: 3,
  HISSE_GOZLEYIR: 3,
  TEMIRDE: 3,
  HAZIR: 4,
  ODENILDI: 5,
  TEHVIL_VERILDI: 5,
  BAGLANDI: 6,
  LEGV: 1,
};

/** The statuses on each step, in lifecycle order (LEGV is never on the board). */
export const STEP_STATUSES: Record<Step, JobStatus[]> = {
  0: ["QEBUL"],
  1: ["BAXIS", "QIYMETLENDIRME"],
  2: ["TESDIQ_GOZLEYIR"],
  3: ["TESDIQLENDI", "HISSE_GOZLEYIR", "TEMIRDE"],
  4: ["HAZIR"],
  5: ["ODENILDI", "TEHVIL_VERILDI"],
  6: ["BAGLANDI"],
};

export type MoveId =
  "sendToWarehouse" | "startWork" | "waitForParts" | "qualityCheck" | "handOver" | "backToRepair";

/**
 * How a move happens: `direct` at once from the board; `reason` after a short reason;
 * `form` on its recording screen (the quality check's photo, the handover's signature).
 */
export type MoveKind = "direct" | "reason" | "form";

export interface Move {
  id: MoveId;
  to: JobStatus;
  kind: MoveKind;
  /** The recording screen under /is/[id]/ for a `form` move. */
  screen?: "yoxlama" | "tehvil";
  /** A step back on the board (Hazır → Təmir). */
  back?: boolean;
}

const MOVES: Record<MoveId, Move> = {
  sendToWarehouse: { id: "sendToWarehouse", to: "BAXIS", kind: "direct" },
  startWork: { id: "startWork", to: "TEMIRDE", kind: "direct" },
  waitForParts: { id: "waitForParts", to: "HISSE_GOZLEYIR", kind: "reason" },
  qualityCheck: { id: "qualityCheck", to: "HAZIR", kind: "form", screen: "yoxlama" },
  handOver: { id: "handOver", to: "TEHVIL_VERILDI", kind: "form", screen: "tehvil" },
  backToRepair: { id: "backToRepair", to: "TEMIRDE", kind: "reason", back: true },
};

export interface CardState {
  status: JobStatus;
  findings: number;
}

/** The moves the formen can make on a card now, most likely first. */
export function formenMoves(card: CardState): Move[] {
  switch (card.status) {
    case "QEBUL":
      return card.findings > 0 ? [MOVES.sendToWarehouse] : [];
    case "TESDIQLENDI":
    case "HISSE_GOZLEYIR":
      return [MOVES.startWork];
    case "TEMIRDE":
      return [MOVES.qualityCheck, MOVES.waitForParts];
    case "HAZIR":
      return [MOVES.handOver, MOVES.backToRepair];
    case "ODENILDI":
      return [MOVES.handOver];
    default:
      return [];
  }
}

/** The move a card dropped on another column means, or null when that column refuses it. */
export function dropMove(card: CardState, onto: Step): Move | null {
  if (onto === STEP_OF[card.status]) return null;
  return formenMoves(card).find((m) => STEP_OF[m.to] === onto) ?? null;
}

/** Who a card waits on when the next step is not the formen's. */
export type WaitOn = "warehouse" | "client" | "parts" | "payment" | "closed";

export type Primary =
  { kind: "addFinding" } | { kind: "move"; move: Move } | { kind: "wait"; on: WaitOn; then?: Move };

/** The one main action of a card (K4, K8): what the formen does next, or whom it waits on. */
export function primaryAction(card: CardState): Primary {
  if (card.status === "QEBUL" && card.findings === 0) return { kind: "addFinding" };
  if (card.status === "HISSE_GOZLEYIR") return { kind: "wait", on: "parts", then: MOVES.startWork };
  const [first] = formenMoves(card);
  if (first) return { kind: "move", move: first };
  switch (card.status) {
    case "BAXIS":
    case "QIYMETLENDIRME":
      return { kind: "wait", on: "warehouse" };
    case "TESDIQ_GOZLEYIR":
      return { kind: "wait", on: "client" };
    case "TEHVIL_VERILDI":
      return { kind: "wait", on: "payment" };
    default:
      return { kind: "wait", on: "closed" };
  }
}

export interface Thresholds {
  amberHours: number;
  redHours: number;
}

export type Tone = "calm" | "amber" | "red" | "none";

/** Whether the car is still on site: not handed over, closed or cancelled. */
export function inWorkshop(status: JobStatus, carReleased: boolean): boolean {
  return !carReleased && !["TEHVIL_VERILDI", "BAGLANDI", "LEGV"].includes(status);
}

/** The timer's colour, like a restaurant table's (K5); no timer once the car has left. */
export function timerTone(minutes: number, onSite: boolean, t: Thresholds): Tone {
  if (!onSite) return "none";
  if (minutes >= t.redHours * 60) return "red";
  if (minutes >= t.amberHours * 60) return "amber";
  return "calm";
}

export type Flag =
  | "noFinding"
  | "atWarehouse"
  | "clientApproval"
  | "waitingParts"
  | "noUsta"
  | "held"
  | "awaitingPayment"
  | "late"
  | "checked";

export interface FlagState extends CardState {
  hasUsta: boolean;
  held: boolean;
  checked: boolean;
  tone: Tone;
}

/** A card's flags from its data (K6), most urgent first. */
export function cardFlags(c: FlagState): Flag[] {
  const flags: Flag[] = [];
  if (c.tone === "red") flags.push("late");
  if (c.held) flags.push("held");
  if (c.status === "QEBUL" && c.findings === 0) flags.push("noFinding");
  if (c.status === "BAXIS" || c.status === "QIYMETLENDIRME") flags.push("atWarehouse");
  if (c.status === "TESDIQ_GOZLEYIR") flags.push("clientApproval");
  if (c.status === "HISSE_GOZLEYIR") flags.push("waitingParts");
  if (c.status === "TEHVIL_VERILDI") flags.push("awaitingPayment");
  if (!c.hasUsta && STEP_OF[c.status] < 4) flags.push("noUsta");
  if (c.checked && c.status === "HAZIR") flags.push("checked");
  return flags;
}

/** The status strip's filters (K7). */
export const FILTERS = [
  "all",
  "clientApproval",
  "waitingParts",
  "atWarehouse",
  "noUsta",
  "late",
] as const;
export type Filter = (typeof FILTERS)[number];

export function matches(flags: Flag[], filter: Filter): boolean {
  return filter === "all" || flags.includes(filter);
}
