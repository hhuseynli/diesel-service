// Plan 04e, P2: the decoders' answers mapped, as the providers really send them (shapes
// checked live on 2026-12-06: vPIC, and Vincario's published 3.2 sample). No provider is
// called: fetch is a fake.
import { describe, expect, it } from "vitest";
import {
  decodeSource,
  decoderChain,
  DecodeTimeoutError,
  EMPTY_DECODE,
  fakeDecoder,
  FAKE_DECODE,
  litres,
  makeFromManufacturer,
  mapVincario,
  mapVpic,
  mergeDecodes,
  vincarioControlSum,
  vincarioDecoder,
  vpicDecoder,
  withTimeout,
} from "./decode";

const vpic = (r: Record<string, string>) => ({
  Count: 1,
  Message: "Results returned successfully.",
  Results: [r],
});

// A US pickup: decoded in full; only the check digit is flagged (code 1), which is ignored.
const FORD = vpic({
  Make: "FORD",
  Model: "F-150",
  ModelYear: "2013",
  EngineModel: "",
  DisplacementL: "3.5",
  FuelTypePrimary: "Gasoline",
  BodyClass: "Pickup",
  VehicleType: "TRUCK",
  Axles: "",
  ErrorCode: "1",
  Manufacturer: "FORD MOTOR COMPANY",
});

// A Mercedes-Benz Actros VIN: vPIC knows the manufacturer only, and guesses a year from
// position 10, which European trucks do not use (codes 1 and 8).
const ACTROS = vpic({
  Make: "",
  Model: "",
  ModelYear: "2001",
  EngineModel: "",
  DisplacementL: "",
  FuelTypePrimary: "",
  BodyClass: "",
  VehicleType: "PASSENGER CAR",
  ErrorCode: "1,8",
  Manufacturer: "MERCEDES-BENZ CARS",
});

// A DAF VIN: nothing at all (not registered with NHTSA).
const DAF = vpic({
  Make: "",
  Model: "",
  ModelYear: "",
  ErrorCode: "1,7,11,400",
  Manufacturer: "",
  VehicleType: "",
});

// Vincario's own sample (api-code-sample, Swagger 3.2), cut down, plus truck labels as its
// DAF sample page shows them.
const VINCARIO = {
  price: 0,
  price_currency: "CZK",
  balance: { "API Decode": 17 },
  decode: [
    { label: "VIN", value: "XLRTE47MS0E968675" },
    { label: "Make", value: "DAF", id: 30 },
    { label: "Model", value: "XF", id: 17779 },
    { label: "Model Year", value: 2013 },
    { label: "Product Type", value: "Truck", id: 4 },
    { label: "Body", value: "Truck", id: 5 },
    { label: "Engine Code", value: "MX340U4" },
    { label: "Engine Displacement (ccm)", value: "12,902" },
    { label: "Fuel Type - Primary", value: "Diesel" },
    { label: "Number of Axles", value: 2 },
    { label: "Wheel Size Array", value: ["315/60 R 22.5"] },
    { label: "Something New", value: "kept only in the raw answer" },
  ],
};

describe("vPIC", () => {
  it("maps a full decode, ignoring the check digit", () => {
    expect(mapVpic(FORD)).toEqual({
      make: "Ford",
      model: "F-150",
      year: 2013,
      engineCode: null,
      displacementCc: 3500,
      fuel: "PETROL",
      body: "PICKUP",
      axles: null,
    });
  });

  it("takes the make from the manufacturer, and drops a year it only guessed", () => {
    expect(mapVpic(ACTROS)).toEqual({ ...EMPTY_DECODE, make: "Mercedes-Benz" });
  });

  it("maps errors and unknown VINs to nothing, never to a refusal", () => {
    expect(mapVpic(DAF)).toEqual(EMPTY_DECODE);
    expect(mapVpic({})).toEqual(EMPTY_DECODE);
    expect(mapVpic(null)).toEqual(EMPTY_DECODE);
    expect(mapVpic({ Results: [] })).toEqual(EMPTY_DECODE);
  });

  it("asks the documented URL and refuses an answer without Results", async () => {
    const urls: string[] = [];
    const ok = vpicDecoder(async (url) => {
      urls.push(String(url));
      return Response.json(FORD);
    });
    expect(await ok.fetchRaw("1FTFW1ET5DFC10312", AbortSignal.timeout(1000))).toEqual(FORD);
    expect(urls).toEqual([
      "https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/1FTFW1ET5DFC10312?format=json",
    ]);
    const broken = vpicDecoder(async () => Response.json({ Message: "?" }));
    await expect(broken.fetchRaw("1FTFW1ET5DFC10312", AbortSignal.timeout(1000))).rejects.toThrow();
    const down = vpicDecoder(async () => new Response("", { status: 503 }));
    await expect(down.fetchRaw("1FTFW1ET5DFC10312", AbortSignal.timeout(1000))).rejects.toThrow();
  });
});

describe("Vincario", () => {
  it("maps labels it knows and leaves the rest in the raw answer", () => {
    expect(mapVincario(VINCARIO)).toEqual({
      make: "DAF",
      model: "XF",
      year: 2013,
      engineCode: "MX340U4",
      displacementCc: 12_902,
      fuel: "DIESEL",
      body: "TRUCK",
      axles: 2,
    });
    expect(mapVincario({ error: "x" })).toEqual(EMPTY_DECODE);
    expect(mapVincario({ decode: [null, { label: 3 }, { value: "x" }] })).toEqual(EMPTY_DECODE);
  });

  it("signs the call with the first 10 hex characters of sha1(VIN|decode|key|secret)", async () => {
    // sha1("WF05XXGC055870807|decode|key|secret")
    const sum = vincarioControlSum("WF05XXGC055870807", "key", "secret");
    expect(sum).toMatch(/^[0-9a-f]{10}$/);
    const urls: string[] = [];
    const d = vincarioDecoder("key", "secret", async (url) => {
      urls.push(String(url));
      return Response.json(VINCARIO);
    });
    await d.fetchRaw("WF05XXGC055870807", AbortSignal.timeout(1000));
    expect(urls).toEqual([`https://api.vincario.com/3.2/key/${sum}/decode/WF05XXGC055870807.json`]);
  });

  it("never puts the key in an error", async () => {
    const d = vincarioDecoder("SECRETKEY", "s", async () => new Response("no", { status: 403 }));
    const e = await d.fetchRaw("WF05XXGC055870807", AbortSignal.timeout(1000)).catch((x) => x);
    expect(String(e.message)).not.toContain("SECRETKEY");
  });
});

describe("the chain", () => {
  it("Vincario first when its keys are set; vPIC first for North America", () => {
    const keys = { VINCARIO_API_KEY: "k", VINCARIO_SECRET: "s" };
    expect(decoderChain("XLRTE47MS0E968675", keys).map((d) => d.provider)).toEqual([
      "VINCARIO",
      "VPIC",
    ]);
    expect(decoderChain("1FTFW1ET5DFC10312", keys).map((d) => d.provider)).toEqual([
      "VPIC",
      "VINCARIO",
    ]);
    // Without its keys (or with one empty) Vincario is skipped.
    expect(decoderChain("XLRTE47MS0E968675", {}).map((d) => d.provider)).toEqual(["VPIC"]);
    expect(
      decoderChain("XLRTE47MS0E968675", { VINCARIO_API_KEY: "", VINCARIO_SECRET: "s" }).map(
        (d) => d.provider,
      ),
    ).toEqual(["VPIC"]);
    expect(
      decoderChain("XLRTE47MS0E968675", { VEHICLE_DECODER: "fake" }).map((d) => d.provider),
    ).toEqual(["FAKE"]);
    expect(decoderChain("XLRTE47MS0E968675", { VEHICLE_DECODER: "off" })).toEqual([]);
  });

  it("merges field by field, the first provider winning", () => {
    const merged = mergeDecodes([
      { provider: "VINCARIO", vehicle: { ...EMPTY_DECODE, make: "DAF", model: "XF" } },
      { provider: "VPIC", vehicle: { ...EMPTY_DECODE, make: "Daf", year: 2013 } },
      { provider: "OTHER", vehicle: EMPTY_DECODE },
    ]);
    expect(merged.vehicle).toEqual({ ...EMPTY_DECODE, make: "DAF", model: "XF", year: 2013 });
    expect(merged.sources).toEqual(["VINCARIO", "VPIC"]);
  });

  it("the fake answers a fixed truck for Mercedes-Benz VINs, nothing for others", async () => {
    const fake = fakeDecoder();
    const s = AbortSignal.timeout(1000);
    expect(fake.map(await fake.fetchRaw("WDB9634031L123456", s))).toEqual(FAKE_DECODE);
    expect(fake.map(await fake.fetchRaw("XLRTE47MS0E968675", s))).toEqual(EMPTY_DECODE);
  });

  it("gives up after the timeout, even when the provider ignores the signal", async () => {
    const started = Date.now();
    await expect(withTimeout(50, () => new Promise(() => undefined))).rejects.toBeInstanceOf(
      DecodeTimeoutError,
    );
    expect(Date.now() - started).toBeLessThan(1000);
    let aborted = false;
    await withTimeout(50, (signal) => {
      signal.addEventListener("abort", () => (aborted = true));
      return new Promise(() => undefined);
    }).catch(() => undefined);
    expect(aborted).toBe(true);
  });
});

describe("what is saved", () => {
  const decoded = { vehicle: { ...FAKE_DECODE }, sources: ["FAKE"] };

  it("names the provider when its values were kept, +MANUAL when the formen changed any", () => {
    expect(decodeSource(decoded, { make: "Mercedes-Benz", model: "Actros", year: 2016 })).toBe(
      "FAKE",
    );
    expect(decodeSource(decoded, { make: "Mercedes-Benz", model: "Arocs", year: 2016 })).toBe(
      "FAKE+MANUAL",
    );
    expect(decodeSource(null, { make: "MAN" })).toBe("MANUAL");
  });

  it("formats litres with a decimal comma", () => {
    expect(litres(12_809)).toBe("12,8");
    expect(litres(3500)).toBe("3,5");
  });

  it("cleans a manufacturer into a make", () => {
    expect(makeFromManufacturer("MERCEDES-BENZ CARS")).toBe("Mercedes-Benz");
    expect(makeFromManufacturer("FORD MOTOR COMPANY")).toBe("Ford");
    expect(makeFromManufacturer("DAF TRUCKS N.V, NL-5600 PT EINDHOVEN")).toBe("DAF");
    expect(makeFromManufacturer("")).toBeNull();
  });
});
