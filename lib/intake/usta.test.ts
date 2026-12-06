import { describe, expect, it } from "vitest";
import { intakeUsta, USTA_LATER, UstaRequiredError } from "./index";

describe("intakeUsta (plan 04d, B1)", () => {
  it("takes an usta, or 'later' said on purpose", () => {
    const id = "3c86b409-4568-4d63-b17c-0dbb5671440e";
    expect(intakeUsta(id)).toBe(id);
    expect(intakeUsta(USTA_LATER)).toBeUndefined();
  });

  it("refuses an empty choice instead of defaulting", () => {
    expect(() => intakeUsta("")).toThrow(UstaRequiredError);
    expect(() => intakeUsta("Fərhad")).toThrow(UstaRequiredError);
  });
});
