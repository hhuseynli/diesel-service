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

/**
 * The formen's board (plan 04c, K3 as revised): four lanes for what he does or waits on.
 * The warehouse's, the client's and the cashier's steps fold into "Gözləyir"; every card
 * still carries its own status as a tag. Cars that left (handed over, closed) are not on it.
 */
export const LANES = ["intake", "waiting", "work", "ready"] as const;
export type Lane = (typeof LANES)[number];

export const LANE_OF: Record<JobStatus, Lane | null> = {
  QEBUL: "intake",
  BAXIS: "waiting",
  QIYMETLENDIRME: "waiting",
  TESDIQ_GOZLEYIR: "waiting",
  HISSE_GOZLEYIR: "waiting",
  TESDIQLENDI: "work",
  TEMIRDE: "work",
  HAZIR: "ready",
  ODENILDI: "ready",
  TEHVIL_VERILDI: null,
  BAGLANDI: null,
  LEGV: null,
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
  /** Held for management (plan 02, C3): the database refuses every move but cancelling. */
  held?: boolean;
}

/** The moves the formen can make on a card now, most likely first. */
export function formenMoves(card: CardState): Move[] {
  if (card.held) return [];
  switch (card.status) {
    case "QEBUL":
      return card.findings > 0 ? [MOVES.sendToWarehouse] : [];
    case "TESDIQLENDI":
      return [MOVES.startWork, MOVES.waitForParts];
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

/** The move a card dropped on another lane means, or null when that lane refuses it. */
export function dropMove(card: CardState, onto: Lane): Move | null {
  if (onto === LANE_OF[card.status]) return null;
  return formenMoves(card).find((m) => LANE_OF[m.to] === onto) ?? null;
}

/** Who a card waits on when the next step is not the formen's. */
export type WaitOn = "warehouse" | "client" | "parts" | "payment" | "closed" | "management";

export type Primary =
  { kind: "addFinding" } | { kind: "move"; move: Move } | { kind: "wait"; on: WaitOn; then?: Move };

/**
 * Whom a car on site waits on, when its next step is not the formen's (plan 04d, D4, D9):
 * management for a held job, whatever its status; else the warehouse, the client, parts or
 * the cashier. Null when the next step is the formen's (or the job is over).
 */
export function waitingOn(card: CardState): Exclude<WaitOn, "closed"> | null {
  if (card.held) return "management";
  switch (card.status) {
    case "BAXIS":
    case "QIYMETLENDIRME":
      return "warehouse";
    case "TESDIQ_GOZLEYIR":
      return "client";
    case "HISSE_GOZLEYIR":
      return "parts";
    case "TEHVIL_VERILDI":
      return "payment";
    default:
      return null;
  }
}

/**
 * The one main action of a card (K4, K8): what the formen does next, or whom it waits on.
 * A held job says so before anything else, even before its first finding (plan 04d, D9).
 */
export function primaryAction(card: CardState): Primary {
  if (card.held) return { kind: "wait", on: "management" };
  if (card.status === "QEBUL" && card.findings === 0) return { kind: "addFinding" };
  if (card.status === "HISSE_GOZLEYIR") return { kind: "wait", on: "parts", then: MOVES.startWork };
  const [first] = formenMoves(card);
  if (first) return { kind: "move", move: first };
  return { kind: "wait", on: waitingOn(card) ?? "closed" };
}

/**
 * Whether an usta can work on the car now (plan 04d, D9): its inspection, or its repair
 * once approved. Not while it waits on the warehouse, the client, parts or management, and
 * not once the work is done. The Ustalar page counts only these, so someone can be free.
 */
export function ustaCanWork(status: JobStatus, held: boolean): boolean {
  return !held && (status === "QEBUL" || status === "TESDIQLENDI" || status === "TEMIRDE");
}

/** One lane's timer thresholds, in hours. */
export interface Thresholds {
  amberHours: number;
  redHours: number;
}

/** Each lane's thresholds (plan 04d, D4), from the setting `job_board_lane_hours`. */
export type LaneThresholds = Record<Lane, Thresholds>;

/**
 * `job_board_lane_hours` as stored, `{"intake": [amber, red], ...}`. A lane that is missing
 * or not two numbers with amber not above red takes `fallback`, the old pair of settings
 * (`job_board_amber_hours`, `job_board_red_hours`).
 */
export function laneThresholds(raw: unknown, fallback: Thresholds): LaneThresholds {
  const stored = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const one = (lane: Lane): Thresholds => {
    const pair = stored[lane];
    if (!Array.isArray(pair) || pair.length !== 2) return fallback;
    const [amber, red] = pair.map(Number) as [number, number];
    const ok = Number.isFinite(amber) && Number.isFinite(red) && amber >= 0 && amber <= red;
    return ok ? { amberHours: amber, redHours: red } : fallback;
  };
  return Object.fromEntries(LANES.map((lane) => [lane, one(lane)])) as LaneThresholds;
}

/** The thresholds a card's timer is judged by: its lane's (a car that left shows no timer). */
export function thresholdsOf(status: JobStatus, lanes: LaneThresholds): Thresholds {
  return lanes[LANE_OF[status] ?? "ready"];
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
  | "checked"
  | "noBay"
  | "qcFailed";

export interface FlagState extends CardState {
  hasUsta: boolean;
  held: boolean;
  checked: boolean;
  tone: Tone;
  /**
   * Whether the car stands on a bay; left out (or null) when no bays are set up, so the
   * "Boksda deyil" filter does not exist then (plan 04d, D3).
   */
  onBay?: boolean | null;
  carReleased?: boolean;
  /** The last quality check failed and none has passed since (plan 04d, D9). */
  qcFailed?: boolean;
}

/** A card's flags from its data (K6), most urgent first. */
export function cardFlags(c: FlagState): Flag[] {
  const flags: Flag[] = [];
  if (c.tone === "red") flags.push("late");
  if (c.held) flags.push("held");
  if (c.qcFailed) flags.push("qcFailed");
  if (c.status === "QEBUL" && c.findings === 0) flags.push("noFinding");
  if (c.status === "BAXIS" || c.status === "QIYMETLENDIRME") flags.push("atWarehouse");
  if (c.status === "TESDIQ_GOZLEYIR") flags.push("clientApproval");
  if (c.status === "HISSE_GOZLEYIR") flags.push("waitingParts");
  if (c.status === "TEHVIL_VERILDI") flags.push("awaitingPayment");
  if (!c.hasUsta && STEP_OF[c.status] < 4) flags.push("noUsta");
  if (c.checked && c.status === "HAZIR") flags.push("checked");
  if (c.onBay === false && inWorkshop(c.status, c.carReleased ?? false)) flags.push("noBay");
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
  // Cars on site with no bay; shown only when bays are set up (plan 04d, D3).
  "noBay",
] as const;
export type Filter = (typeof FILTERS)[number];

/** Flags that say no more than the card's status tag already does (K6). */
export const STATUS_FLAGS: readonly Flag[] = [
  "atWarehouse",
  "clientApproval",
  "waitingParts",
  "awaitingPayment",
];

export function matches(flags: Flag[], filter: Filter): boolean {
  return filter === "all" || flags.includes(filter);
}
