// Plan 04d, W3: when a press becomes a drag, what is under the finger, and where the arrow
// keys go on the bay map.
import { describe, expect, it } from "vitest";
import { hitTest, LONG_PRESS, nextCell, pressPhase, slopStep, type Cell, type Zone } from ".";

const rect = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

describe("hit test", () => {
  const lanes: Zone<string>[] = [
    { id: "intake", rect: rect(0, 100, 300, 800) },
    { id: "waiting", rect: rect(310, 100, 610, 800) },
  ];

  it("on the board, finds the lane by x alone, as before (plan 04c)", () => {
    expect(hitTest(lanes, 400, 50, "x")).toBe("waiting");
    expect(hitTest(lanes, 400, 900, "x")).toBe("waiting");
    expect(hitTest(lanes, 305, 300, "x")).toBeNull();
  });

  it("on the bay map, needs x and y inside the target", () => {
    const bays: Zone<string>[] = [
      { id: "L1", rect: rect(0, 0, 200, 150) },
      { id: "L2", rect: rect(210, 0, 410, 150) },
      { id: "B1", rect: rect(0, 160, 410, 310) },
      { id: "list", rect: rect(430, 0, 670, 790) },
    ];
    expect(hitTest(bays, 100, 100, "xy")).toBe("L1");
    expect(hitTest(bays, 300, 200, "xy")).toBe("B1");
    expect(hitTest(bays, 500, 700, "xy")).toBe("list");
    // Between tiles, or below the grid: nothing, so the car flies back.
    expect(hitTest(bays, 205, 100, "xy")).toBeNull();
    expect(hitTest(bays, 100, 400, "xy")).toBeNull();
  });

  it("picks the smallest target when targets nest", () => {
    const nested: Zone<string>[] = [
      { id: "outer", rect: rect(0, 0, 500, 500) },
      { id: "inner", rect: rect(100, 100, 200, 200) },
    ];
    expect(hitTest(nested, 150, 150, "xy")).toBe("inner");
    expect(hitTest(nested, 300, 300, "xy")).toBe("outer");
  });
});

describe("the board's slop (unchanged)", () => {
  it("starts on a sideways move past the slop, and lets a vertical swipe scroll", () => {
    expect(slopStep(3, 2, false)).toBe("wait");
    expect(slopStep(7, 0, false)).toBe("start");
    expect(slopStep(0, 7, false)).toBe("start");
    expect(slopStep(10, 0, true)).toBe("wait");
    expect(slopStep(14, 2, true)).toBe("start");
    expect(slopStep(2, 14, true)).toBe("cancel");
  });
});

describe("long press on the bay map", () => {
  it("shows nothing at first, then the pressed tint, then lifts at 300 ms", () => {
    expect(LONG_PRESS).toEqual({ ms: 300, tolerance: 8, tintAfter: 120 });
    expect(pressPhase(50, 0, 0)).toBe("wait");
    expect(pressPhase(150, 2, 3)).toBe("tint");
    expect(pressPhase(300, 4, 4)).toBe("lift");
  });

  it("is cancelled by more than 8 px of movement before the lift", () => {
    expect(pressPhase(100, 6, 6)).toBe("cancel");
    expect(pressPhase(250, 0, 9)).toBe("cancel");
    expect(pressPhase(250, 8, 0)).toBe("tint");
  });
});

describe("arrow keys on the bay map", () => {
  // L1 L2 L3 L4 | list
  // B1----  B2----
  const cells: Cell<string>[] = [
    { id: "L1", col: 1, row: 1, colSpan: 1, rowSpan: 1 },
    { id: "L2", col: 2, row: 1, colSpan: 1, rowSpan: 1 },
    { id: "L3", col: 3, row: 1, colSpan: 1, rowSpan: 1 },
    { id: "L4", col: 4, row: 1, colSpan: 1, rowSpan: 1 },
    { id: "B1", col: 1, row: 2, colSpan: 2, rowSpan: 1 },
    { id: "B2", col: 3, row: 2, colSpan: 2, rowSpan: 1 },
    { id: "list", col: 5, row: 1, colSpan: 1, rowSpan: 2 },
  ];

  it("move by row and column, spans included", () => {
    expect(nextCell(cells, "L1", "right")).toBe("L2");
    expect(nextCell(cells, "L1", "down")).toBe("B1");
    expect(nextCell(cells, "L4", "down")).toBe("B2");
    expect(nextCell(cells, "B1", "right")).toBe("B2");
    expect(nextCell(cells, "B2", "up")).toMatch(/L3|L4/);
    expect(nextCell(cells, "L4", "right")).toBe("list");
    expect(nextCell(cells, "list", "left")).toMatch(/L4|B2/);
  });

  it("stop at the edge, and start at the first cell", () => {
    expect(nextCell(cells, "L1", "left")).toBeNull();
    expect(nextCell(cells, "L2", "up")).toBeNull();
    expect(nextCell(cells, null, "right")).toBe("L1");
  });
});
