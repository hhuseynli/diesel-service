import { describe, expect, it } from "vitest";
import { JOB_TRANSITIONS } from "@/lib/permissions";
import {
  cardFlags,
  dropMove,
  formenMoves,
  inWorkshop,
  LANE_OF,
  LANES,
  laneThresholds,
  matches,
  primaryAction,
  STEP_OF,
  STEP_STATUSES,
  STEPS,
  thresholdsOf,
  timerTone,
  ustaCanWork,
  waitingOn,
  type FlagState,
} from "./board";
import { JOB_STATUSES, type JobStatus } from "./types";

// The lifecycle the database allows (plan 02, job_orders_guard), forward and back.
const EDGES: Record<JobStatus, JobStatus[]> = {
  QEBUL: ["BAXIS", "LEGV"],
  BAXIS: ["QIYMETLENDIRME", "LEGV"],
  QIYMETLENDIRME: ["TESDIQ_GOZLEYIR", "LEGV"],
  TESDIQ_GOZLEYIR: ["TESDIQLENDI", "QIYMETLENDIRME", "LEGV"],
  TESDIQLENDI: ["HISSE_GOZLEYIR", "TEMIRDE", "LEGV"],
  HISSE_GOZLEYIR: ["TEMIRDE", "LEGV"],
  TEMIRDE: ["HAZIR", "HISSE_GOZLEYIR", "LEGV"],
  HAZIR: ["TEMIRDE", "ODENILDI", "TEHVIL_VERILDI", "LEGV"],
  ODENILDI: ["TEHVIL_VERILDI", "BAGLANDI"],
  TEHVIL_VERILDI: ["ODENILDI", "BAGLANDI"],
  BAGLANDI: [],
  LEGV: [],
};

const card = (status: JobStatus, findings = 1) => ({ status, findings });

describe("the formen's moves (plan 04c, K4)", () => {
  it("are edges the database allows, into statuses the formen may trigger", () => {
    for (const status of JOB_STATUSES) {
      for (const move of formenMoves(card(status))) {
        expect(EDGES[status]).toContain(move.to);
        const roles = JOB_TRANSITIONS[move.to as keyof typeof JOB_TRANSITIONS];
        expect(roles).toContain("FORMEN");
      }
    }
  });

  it("sends to the warehouse only once a finding is recorded", () => {
    expect(formenMoves(card("QEBUL", 0))).toEqual([]);
    expect(formenMoves(card("QEBUL", 2)).map((m) => m.id)).toEqual(["sendToWarehouse"]);
    expect(primaryAction(card("QEBUL", 0))).toEqual({ kind: "addFinding" });
  });

  it("offers nothing while the job is held for management (plan 02, C3)", () => {
    for (const status of JOB_STATUSES) {
      expect(formenMoves({ status, findings: 1, held: true })).toEqual([]);
      expect(dropMove({ status, findings: 1, held: true }, "work")).toBeNull();
    }
    expect(primaryAction({ status: "QEBUL", findings: 1, held: true })).toEqual({
      kind: "wait",
      on: "management",
    });
    // Before the first finding too: the panel says it is held, not "Tapıntı əlavə et" (D9).
    expect(primaryAction({ status: "QEBUL", findings: 0, held: true })).toEqual({
      kind: "wait",
      on: "management",
    });
  });

  it("never moves another person's step", () => {
    for (const status of [
      "BAXIS",
      "QIYMETLENDIRME",
      "TESDIQ_GOZLEYIR",
      "TEHVIL_VERILDI",
    ] as const) {
      expect(formenMoves(card(status))).toEqual([]);
    }
    expect(primaryAction(card("TESDIQ_GOZLEYIR"))).toEqual({ kind: "wait", on: "client" });
    expect(primaryAction(card("BAXIS"))).toEqual({ kind: "wait", on: "warehouse" });
    expect(primaryAction(card("TEHVIL_VERILDI"))).toEqual({ kind: "wait", on: "payment" });
  });

  it("takes the quality check and the handover on their screens, and a step back with a reason", () => {
    const [check, parts] = formenMoves(card("TEMIRDE"));
    expect(check).toMatchObject({ to: "HAZIR", kind: "form", screen: "yoxlama" });
    expect(parts).toMatchObject({ to: "HISSE_GOZLEYIR", kind: "reason" });
    const [hand, back] = formenMoves(card("HAZIR"));
    expect(hand).toMatchObject({ to: "TEHVIL_VERILDI", kind: "form", screen: "tehvil" });
    expect(back).toMatchObject({ to: "TEMIRDE", kind: "reason", back: true });
  });
});

describe("lanes and drop targets", () => {
  it("accept only the formen's own move into another lane", () => {
    expect(dropMove(card("QEBUL"), "waiting")?.id).toBe("sendToWarehouse");
    expect(dropMove(card("QEBUL", 0), "waiting")).toBeNull();
    expect(dropMove(card("HISSE_GOZLEYIR"), "work")?.id).toBe("startWork");
    expect(dropMove(card("TEMIRDE"), "ready")?.id).toBe("qualityCheck");
    expect(dropMove(card("TEMIRDE"), "waiting")?.id).toBe("waitForParts");
    expect(dropMove(card("HAZIR"), "work")?.id).toBe("backToRepair");
    expect(dropMove(card("BAXIS"), "work")).toBeNull();
    expect(dropMove(card("TESDIQ_GOZLEYIR"), "work")).toBeNull();
    expect(dropMove(card("TEMIRDE"), "intake")).toBeNull();
  });

  it("are never the card's own lane", () => {
    for (const status of JOB_STATUSES) {
      const lane = LANE_OF[status];
      if (lane) expect(dropMove(card(status), lane)).toBeNull();
    }
  });

  it("put every car still in the workshop in a lane, and those that left in none", () => {
    for (const status of JOB_STATUSES) {
      const left = ["TEHVIL_VERILDI", "BAGLANDI", "LEGV"].includes(status);
      expect(LANE_OF[status] === null).toBe(left);
      expect(inWorkshop(status, false)).toBe(!left);
    }
    for (const lane of LANES) expect(Object.values(LANE_OF)).toContain(lane);
  });
});

describe("steps", () => {
  it("place every status on the board but LEGV, once", () => {
    const placed = STEPS.flatMap((s) => STEP_STATUSES[s]);
    expect(placed.sort()).toEqual(JOB_STATUSES.filter((s) => s !== "LEGV").sort());
    for (const s of STEPS) for (const status of STEP_STATUSES[s]) expect(STEP_OF[status]).toBe(s);
  });
});

describe("timer and flags (K5, K6)", () => {
  const t = { amberHours: 24, redHours: 48 };

  it("turns amber, then red, and stops once the car has left", () => {
    expect(timerTone(60, true, t)).toBe("calm");
    expect(timerTone(24 * 60, true, t)).toBe("amber");
    expect(timerTone(48 * 60, true, t)).toBe("red");
    expect(timerTone(72 * 60, false, t)).toBe("none");
  });

  const base: FlagState = {
    status: "TEMIRDE",
    findings: 1,
    hasUsta: true,
    held: false,
    checked: false,
    tone: "calm",
  };

  it("say whom the car waits on", () => {
    expect(cardFlags({ ...base, status: "TESDIQ_GOZLEYIR" })).toEqual(["clientApproval"]);
    expect(cardFlags({ ...base, status: "HISSE_GOZLEYIR" })).toEqual(["waitingParts"]);
    expect(cardFlags({ ...base, status: "QIYMETLENDIRME" })).toEqual(["atWarehouse"]);
    expect(cardFlags({ ...base, status: "QEBUL", findings: 0 })).toEqual(["noFinding"]);
    expect(cardFlags({ ...base, status: "TEHVIL_VERILDI" })).toEqual(["awaitingPayment"]);
  });

  it("put lateness first and drop 'no usta' once the work is done", () => {
    expect(cardFlags({ ...base, tone: "red", hasUsta: false, held: true })).toEqual([
      "late",
      "held",
      "noUsta",
    ]);
    expect(cardFlags({ ...base, status: "HAZIR", hasUsta: false, checked: true })).toEqual([
      "checked",
    ]);
  });

  it("say 'Boksda deyil' only for a car on site, and only once bays exist (plan 04d, D3)", () => {
    expect(cardFlags({ ...base, onBay: false })).toEqual(["noBay"]);
    expect(cardFlags({ ...base, onBay: true })).toEqual([]);
    // No bays set up: no such flag, so the filter has nothing to count.
    expect(cardFlags({ ...base, onBay: null })).toEqual([]);
    expect(cardFlags({ ...base })).toEqual([]);
    // A car that left stands on no bay, and is not waiting for one.
    expect(cardFlags({ ...base, status: "HAZIR", onBay: false, carReleased: true })).toEqual([]);
    expect(cardFlags({ ...base, status: "TEHVIL_VERILDI", onBay: false })).toEqual([
      "awaitingPayment",
    ]);
  });

  it("filter the board", () => {
    expect(matches(["late", "noUsta"], "noUsta")).toBe(true);
    expect(matches(["noBay"], "noBay")).toBe(true);
    expect(matches(["late"], "clientApproval")).toBe(false);
    expect(matches([], "all")).toBe(true);
  });
});

describe("lane thresholds (plan 04d, D4)", () => {
  const fallback = { amberHours: 24, redHours: 48 };
  const stored = { intake: [2, 4], waiting: [24, 72], work: [8, 24], ready: [2, 8] };

  it("give every lane its own amber and red", () => {
    expect(laneThresholds(stored, fallback)).toEqual({
      intake: { amberHours: 2, redHours: 4 },
      waiting: { amberHours: 24, redHours: 72 },
      work: { amberHours: 8, redHours: 24 },
      ready: { amberHours: 2, redHours: 8 },
    });
  });

  it("fall back to the old pair for a lane that is missing or wrong", () => {
    const lanes = laneThresholds({ intake: [2, 4], work: [8], ready: [9, 3] }, fallback);
    expect(lanes.intake).toEqual({ amberHours: 2, redHours: 4 });
    expect(lanes.waiting).toEqual(fallback);
    expect(lanes.work).toEqual(fallback);
    // Amber after red is not a threshold.
    expect(lanes.ready).toEqual(fallback);
    for (const raw of [null, undefined, "x", 5, []]) {
      expect(Object.values(laneThresholds(raw, fallback))).toEqual(LANES.map(() => fallback));
    }
  });

  it("judge a card by its own lane's thresholds", () => {
    const lanes = laneThresholds(stored, fallback);
    const tone = (status: JobStatus, hours: number) =>
      timerTone(hours * 60, true, thresholdsOf(status, lanes));
    // Five hours: late in intake, nothing yet for a car at the warehouse.
    expect(tone("QEBUL", 5)).toBe("red");
    expect(tone("BAXIS", 5)).toBe("calm");
    expect(tone("TESDIQ_GOZLEYIR", 30)).toBe("amber");
    expect(tone("HISSE_GOZLEYIR", 72)).toBe("red");
    expect(tone("TEMIRDE", 9)).toBe("amber");
    expect(tone("TESDIQLENDI", 24)).toBe("red");
    expect(tone("ODENILDI", 3)).toBe("amber");
    // A car that left has no lane, and no timer either.
    expect(thresholdsOf("TEHVIL_VERILDI", lanes)).toEqual(lanes.ready);
  });
});

describe("who a car waits on (plan 04d, D4, D9)", () => {
  it("names the warehouse, the client, parts, the cashier or management", () => {
    expect(waitingOn(card("BAXIS"))).toBe("warehouse");
    expect(waitingOn(card("QIYMETLENDIRME"))).toBe("warehouse");
    expect(waitingOn(card("TESDIQ_GOZLEYIR"))).toBe("client");
    expect(waitingOn(card("HISSE_GOZLEYIR"))).toBe("parts");
    expect(waitingOn(card("TEHVIL_VERILDI"))).toBe("payment");
    for (const status of JOB_STATUSES) {
      expect(waitingOn({ status, findings: 0, held: true })).toBe("management");
    }
  });

  it("is nobody when the next step is the formen's", () => {
    for (const status of ["QEBUL", "TESDIQLENDI", "TEMIRDE", "HAZIR", "ODENILDI"] as const) {
      expect(waitingOn(card(status))).toBeNull();
    }
  });

  it("agrees with the panel's wait line", () => {
    for (const status of JOB_STATUSES) {
      const p = primaryAction(card(status));
      const on = waitingOn(card(status));
      if (on) expect(p).toMatchObject({ kind: "wait", on });
    }
  });
});

describe("what an usta can work on now (plan 04d, D9)", () => {
  it("is the inspection and the approved repair, never a held job", () => {
    const working = JOB_STATUSES.filter((s) => ustaCanWork(s, false));
    expect(working).toEqual(["QEBUL", "TESDIQLENDI", "TEMIRDE"]);
    expect(JOB_STATUSES.filter((s) => ustaCanWork(s, true))).toEqual([]);
  });
});

describe("a failed quality check (plan 04d, D9)", () => {
  it("is a flag on the card until a check passes", () => {
    const base: FlagState = {
      status: "TEMIRDE",
      findings: 1,
      hasUsta: true,
      held: false,
      checked: false,
      tone: "calm",
    };
    expect(cardFlags({ ...base, qcFailed: true })).toEqual(["qcFailed"]);
    expect(cardFlags({ ...base, qcFailed: false })).toEqual([]);
  });
});
