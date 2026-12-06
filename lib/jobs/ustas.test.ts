import { describe, expect, it } from "vitest";
import { followFinder, sameUstas, serviceUstas, soleLeadServices, ustaChange } from "./ustas";

// Plan 04d, D1: the lead and the ustas per service.

describe("sameUstas and ustaChange", () => {
  it("compares sets, whatever the order or repeats", () => {
    expect(sameUstas(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameUstas(["a", "a"], ["a"])).toBe(true);
    expect(sameUstas(["a"], ["a", "b"])).toBe(false);
    expect(sameUstas([], [])).toBe(true);
  });

  it("says who joins and who leaves", () => {
    expect(ustaChange(["lead"], ["lead", "apprentice"])).toEqual({
      joining: ["apprentice"],
      leaving: [],
    });
    expect(ustaChange(["lead", "apprentice"], ["apprentice"])).toEqual({
      joining: [],
      leaving: ["lead"],
    });
  });
});

describe("serviceUstas: a new service's ustas", () => {
  it("are the ones ticked, else the usta who found it", () => {
    expect(serviceUstas("finder", [])).toEqual(["finder"]);
    expect(serviceUstas("finder", ["lead", "apprentice", "lead"])).toEqual(["lead", "apprentice"]);
  });
});

describe("followFinder: the finding form's two choices are linked (C3)", () => {
  it("the service follows the finder until changed by hand", () => {
    expect(followFinder("rustam", ["vuqar"], false)).toEqual(["rustam"]);
    expect(followFinder(null, ["vuqar"], false)).toEqual([]);
    expect(followFinder("rustam", ["vuqar", "farhad"], true)).toEqual(["vuqar", "farhad"]);
  });
});

describe("soleLeadServices: what follows a lead change", () => {
  const services = [
    { id: "brakes", ustas: [{ id: "vuqar" }] },
    { id: "cardan", ustas: [{ id: "vuqar" }, { id: "farhad" }] },
    { id: "shock", ustas: [{ id: "rustam" }] },
  ];

  it("only services the old lead does alone", () => {
    expect(soleLeadServices(services, "vuqar").map((s) => s.id)).toEqual(["brakes"]);
  });

  it("nothing when there was no lead", () => {
    expect(soleLeadServices(services, null)).toEqual([]);
  });
});
