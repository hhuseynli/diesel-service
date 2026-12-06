import { describe, expect, it } from "vitest";
import { isValidVin, normalizeVin, vinProblem } from "./vin";

describe("VIN", () => {
  it("normalizes case and whitespace", () => {
    expect(normalizeVin(" wdb 9634031l123456 ")).toBe("WDB9634031L123456");
  });

  it("accepts 17 characters without I, O or Q", () => {
    expect(isValidVin("WDB9634031L123456")).toBe(true);
    expect(isValidVin("XTC65115RE1234567")).toBe(true);
  });

  it("rejects wrong length and the letters I, O, Q", () => {
    expect(isValidVin("WDB9634031L12345")).toBe(false);
    expect(isValidVin("WDB9634031L1234567")).toBe(false);
    expect(isValidVin("WDB9634031I123456")).toBe(false);
    expect(isValidVin("WDB9634031O123456")).toBe(false);
    expect(isValidVin("WDB9634031Q123456")).toBe(false);
    expect(isValidVin("wdb9634031l123456")).toBe(false);
  });
});

describe("vinProblem (plan 04d, B4)", () => {
  it("is null for a valid VIN", () => {
    expect(vinProblem("WDB9634031L123456")).toBeNull();
  });

  it("names I, O and Q with their positions, and reads them as digits", () => {
    expect(vinProblem("WDB9634O31L12345I")).toEqual({
      kind: "letters",
      found: [
        { char: "O", position: 8 },
        { char: "I", position: 17 },
      ],
      fixed: "WDB9634031L123451",
    });
  });

  it("names characters a VIN never has before anything else", () => {
    expect(vinProblem("WDB-9634031L1234Ə")).toEqual({ kind: "chars", chars: ["-", "Ə"] });
  });

  it("gives the length when only that is wrong", () => {
    expect(vinProblem("WDB9634031L12345")).toEqual({ kind: "length", length: 16 });
    // A wrong length with an O: the O is named first, and the fix is still offered.
    expect(vinProblem("WDB9634O31L12345")).toMatchObject({ kind: "letters" });
  });
});
