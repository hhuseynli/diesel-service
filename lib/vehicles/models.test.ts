import { describe, expect, it } from "vitest";
import { atProvider, canonicalModel, truckAtProvider } from "./models";

// The owner's fleet list (2026-12-06) and what CarImagesAPI does with it (plan 04e).

describe("canonicalModel", () => {
  it("names the Hyundai Mighty by its export names", () => {
    for (const m of ["HD35", "HD45", "H45", "HD 65", "hd72", "HD78", "EX8", "EX9"]) {
      expect(canonicalModel("Hyundai", m)).toBe("Mighty");
    }
    expect(canonicalModel("Hyundai", "HD120")).toBe("HD120");
    expect(canonicalModel("Hyundai", "H-100")).toBe("H100");
  });

  it("reads the workshop's spellings", () => {
    expect(canonicalModel("Mercedes-Benz", "Ateko 1218")).toBe("Atego");
    expect(canonicalModel("Mercedes", "Aksur 1840")).toBe("Axor");
    expect(canonicalModel("Mercedes-Benz", "e class")).toBe("E-Class");
    expect(canonicalModel("Ford", "Custom")).toBe("Transit Custom");
    expect(canonicalModel("Ford", "Connect")).toBe("Transit Connect");
    expect(canonicalModel("Lada", "Larguse")).toBe("Largus");
    expect(canonicalModel("Mitsubishi", "R200")).toBe("L200");
  });

  it("leaves other models as written", () => {
    expect(canonicalModel("Toyota", " Land Cruiser Prado ")).toBe("Land Cruiser Prado");
    expect(canonicalModel("Kia", "HD78")).toBe("HD78");
  });
});

describe("atProvider", () => {
  it("never sends what the provider lacks or would picture wrongly", () => {
    expect(atProvider("Isuzu", "NPR 66")).toBe(false);
    expect(atProvider("Isuzu", "NKR55")).toBe(false);
    expect(atProvider("Isuzu", "NQR")).toBe(false);
    expect(atProvider("Isuzu", "NMR85")).toBe(false);
    expect(atProvider("Mitsubishi", "Canter")).toBe(false);
    expect(atProvider("Mercedes-Benz", "Atego")).toBe(false);
    expect(atProvider("Mercedes-Benz", "Axor")).toBe(false);
    expect(atProvider("Hyundai", "HD120")).toBe(false);
    expect(atProvider("Hyundai", "County")).toBe(false);
  });

  it("sends the cars and vans it has", () => {
    for (const [make, model] of [
      ["Mercedes-Benz", "Sprinter"],
      ["Ford", "Transit"],
      ["Hyundai", "H100"],
      ["Toyota", "Camry"],
      ["Lada", "Largus"],
      ["Infiniti", "FX37"],
    ]) {
      expect(atProvider(make!, model!)).toBe(true);
    }
    expect(truckAtProvider("Hyundai", "Mighty")).toBe(true);
    expect(truckAtProvider("Isuzu", "NPR")).toBe(false);
  });
});
