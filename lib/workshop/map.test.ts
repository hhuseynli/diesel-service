// Plan 04d, D2 and D3: what a drop on the bay map means, and the map right after a move.
import { describe, expect, it } from "vitest";
import type { Bay } from "@/lib/intake/panel";
import { bayDrop, moveOnMap, OFF_BAYS, swapChanges } from "./map";

const bay = (id: string, jobId: string | null): Bay => ({
  id,
  code: id.toUpperCase(),
  name: id,
  kind: "LIFT",
  col: 1,
  row: 1,
  colSpan: 1,
  rowSpan: 1,
  jobId,
});
const bays = [bay("l1", "a"), bay("l2", "b"), bay("b1", null)];
const cards = [
  { id: "a", bay: "L1" },
  { id: "b", bay: "L2" },
  { id: "c", bay: null },
];

describe("a drop on the bay map", () => {
  it("places on a free bay, asks to swap on an occupied one, does nothing on its own", () => {
    expect(bayDrop(bays, "a", "b1")).toBe("place");
    expect(bayDrop(bays, "a", "l2")).toBe("swap");
    expect(bayDrop(bays, "a", "l1")).toBe("same");
    expect(bayDrop(bays, "c", "l1")).toBe("swap");
    expect(bayDrop(bays, "c", "b1")).toBe("place");
  });

  it("on the list takes a car off its bay; a car already off stays where it is", () => {
    expect(bayDrop(bays, "a", OFF_BAYS)).toBe("release");
    expect(bayDrop(bays, "c", OFF_BAYS)).toBe("same");
  });
});

describe("the map right after a move", () => {
  it("places, moves and takes off", () => {
    let m = moveOnMap(bays, cards, [{ jobId: "c", to: "b1" }]);
    expect(m.bays.map((b) => b.jobId)).toEqual(["a", "b", "c"]);
    expect(m.cards.find((c) => c.id === "c")?.bay).toBe("B1");
    m = moveOnMap(m.bays, m.cards, [{ jobId: "a", to: null }]);
    expect(m.bays.map((b) => b.jobId)).toEqual([null, "b", "c"]);
    expect(m.cards.find((c) => c.id === "a")?.bay).toBeNull();
  });

  it("swaps two cars without ever showing both on one bay", () => {
    const m = moveOnMap(bays, cards, swapChanges(bays, "a", "b"));
    expect(m.bays.map((b) => b.jobId)).toEqual(["b", "a", null]);
    expect(m.cards.map((c) => c.bay)).toEqual(["L2", "L1", null]);
  });

  it("a car with no bay swapped onto an occupied one sends that car off the bays", () => {
    expect(swapChanges(bays, "c", "a")).toEqual([
      { jobId: "c", to: "l1" },
      { jobId: "a", to: null },
    ]);
    const m = moveOnMap(bays, cards, swapChanges(bays, "c", "a"));
    expect(m.bays.map((b) => b.jobId)).toEqual(["c", "b", null]);
    expect(m.cards.map((c) => c.bay)).toEqual([null, "L2", "L1"]);
  });
});
