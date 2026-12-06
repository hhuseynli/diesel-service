import { describe, expect, it } from "vitest";
import { changed, changesSince, seenOf, type Seen } from "./changes";

const seen: Seen = {
  status: "BAXIS",
  mechanic: "Vüqar Həsənov",
  bay: null,
  findings: 2,
  held: false,
  checked: false,
  qcFailed: false,
};

describe("what changed since the formen last looked (plan 04d, D9)", () => {
  it("finds nothing in the same reading", () => {
    expect(changesSince(seen, { ...seen })).toEqual([]);
    expect(changed(seen, { ...seen })).toBe(false);
  });

  it("names a car he has not seen yet as new", () => {
    expect(changesSince(undefined, seen)).toEqual([{ kind: "new" }]);
  });

  it("lists the status, the usta, the bay and new findings", () => {
    expect(
      changesSince(seen, {
        ...seen,
        status: "QIYMETLENDIRME",
        mechanic: "Sabir Quliyev",
        bay: "L2",
        findings: 3,
      }),
    ).toEqual([
      { kind: "status", from: "BAXIS", to: "QIYMETLENDIRME" },
      { kind: "usta", from: "Vüqar Həsənov", to: "Sabir Quliyev" },
      { kind: "bay", from: null, to: "L2" },
      { kind: "findings", added: 1 },
    ]);
  });

  it("says when a car is taken off its bay or its usta is cleared", () => {
    expect(changesSince({ ...seen, bay: "L1" }, { ...seen, mechanic: null })).toEqual([
      { kind: "usta", from: "Vüqar Həsənov", to: null },
      { kind: "bay", from: "L1", to: null },
    ]);
  });

  it("puts a failed check, a passed check and a hold before the rest", () => {
    const work = { ...seen, status: "TEMIRDE" as const };
    expect(changesSince(work, { ...work, qcFailed: true, bay: "L3" })).toEqual([
      { kind: "qcFailed" },
      { kind: "bay", from: null, to: "L3" },
    ]);
    expect(changesSince(work, { ...work, status: "HAZIR", checked: true })).toEqual([
      { kind: "status", from: "TEMIRDE", to: "HAZIR" },
      { kind: "checked" },
    ]);
    expect(changesSince(seen, { ...seen, held: true })).toEqual([{ kind: "held", on: true }]);
    expect(changesSince({ ...seen, held: true }, seen)).toEqual([{ kind: "held", on: false }]);
  });

  it("does not report a failed check that was already seen, or fewer findings", () => {
    const failed = { ...seen, qcFailed: true };
    expect(changesSince(failed, failed)).toEqual([]);
    expect(changesSince(seen, { ...seen, findings: 1 })).toEqual([]);
  });

  it("reads only what it compares from a card", () => {
    const card = { ...seen, id: "x", vin: "WDB", minutesInStatus: 5 };
    expect(seenOf(card)).toEqual(seen);
  });
});
