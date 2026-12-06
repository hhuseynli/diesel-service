import { describe, expect, it } from "vitest";
import { safeReturnPath } from "./return-path";

const JOB = "3c86b409-4568-4d63-b17c-0dbb5671440e";

describe("safeReturnPath (plan 04d, D5)", () => {
  it("lets the tablet's own screens through, with their query", () => {
    expect(safeReturnPath(`/isler?id=${JOB}`)).toBe(`/isler?id=${JOB}`);
    expect(safeReturnPath(`/is/${JOB}/tapinti`)).toBe(`/is/${JOB}/tapinti`);
    expect(safeReturnPath(`/is/${JOB}/ustalar?s=${JOB}&e=reasonRequired`)).not.toBeNull();
    expect(safeReturnPath(`/qebul?v=${JOB}&ok=1&go=1&c=${JOB}&p=a.b&km=120000`)).not.toBeNull();
    expect(safeReturnPath("/stiker/yeni?v=x&back=%2Fisler")).not.toBeNull();
  });

  it("refuses other sites, scheme tricks and odd characters", () => {
    for (const bad of [
      "https://evil.example/isler",
      "//evil.example/isler",
      "/\\evil.example",
      "javascript:alert(1)",
      "/isler#x",
      "/isler?x=<script>",
      "/isler/../giris",
      "isler",
      "",
      null,
      undefined,
    ]) {
      expect(safeReturnPath(bad)).toBeNull();
    }
  });

  it("refuses sign-in, the PIN screen and the office screens", () => {
    expect(safeReturnPath("/pin")).toBeNull();
    expect(safeReturnPath("/giris")).toBeNull();
    expect(safeReturnPath("/idare/ustalar")).toBeNull();
    expect(safeReturnPath("/fayl/" + JOB)).toBeNull();
    expect(safeReturnPath(`/is/${JOB}/unknown`)).toBeNull();
  });
});
