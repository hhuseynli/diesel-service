import { createHash } from "node:crypto";

// VIN decoding (plan 04e, V1; R19): a chain of providers behind one interface. Each answer
// is kept raw in `vin_decodes` (lib/vehicles/decodes.ts) and mapped here, defensively: a
// label we do not know stays in the raw JSON. Decoding only prefills the new-vehicle form;
// a VIN is never refused or flagged for its check digit (European VINs often fail it).

export type Fuel = "DIESEL" | "PETROL" | "ELECTRIC" | "HYBRID" | "GAS";
export type BodyKind = "TRUCK" | "BUS" | "VAN" | "PICKUP" | "CAR";

/** What a decoder knew about a VIN; null where it knew nothing. */
export interface DecodedVehicle {
  make: string | null;
  model: string | null;
  year: number | null;
  engineCode: string | null;
  displacementCc: number | null;
  fuel: Fuel | null;
  body: BodyKind | null;
  axles: number | null;
}

export const DECODED_FIELDS = [
  "make",
  "model",
  "year",
  "engineCode",
  "displacementCc",
  "fuel",
  "body",
  "axles",
] as const satisfies readonly (keyof DecodedVehicle)[];

export const EMPTY_DECODE: DecodedVehicle = {
  make: null,
  model: null,
  year: null,
  engineCode: null,
  displacementCc: null,
  fuel: null,
  body: null,
  axles: null,
};

/** One provider. `fetchRaw` throws on any failure; `map` never throws. */
export interface VinDecoder {
  /** Stored as `vin_decodes.provider` and `vehicles.decode_source`. */
  readonly provider: string;
  fetchRaw(vin: string, signal: AbortSignal): Promise<unknown>;
  map(raw: unknown): DecodedVehicle;
}

type Fetch = typeof fetch;

// --- Mapping helpers --------------------------------------------------------------------

function str(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const s = value.trim();
  return s === "" || /^(n\/?a|null|not applicable|-)$/i.test(s) ? null : s.slice(0, 60);
}

/** A whole number from 12902, "12902", "12,902" or "12 902". */
function int(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? Math.round(value) : null;
  const s = str(value)?.replace(/[\s,]/g, "");
  return s && /^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s)) : null;
}

function year(value: unknown): number | null {
  const y = int(value);
  return y !== null && y >= 1950 && y <= 2100 ? y : null;
}

function between(n: number | null, min: number, max: number): number | null {
  return n !== null && n >= min && n <= max ? n : null;
}

export function fuelOf(value: unknown): Fuel | null {
  const s = str(value)?.toLowerCase() ?? "";
  if (/hybrid/.test(s)) return "HYBRID";
  if (/diesel/.test(s)) return "DIESEL";
  if (/gasoline|petrol|benzin/.test(s)) return "PETROL";
  if (/electric/.test(s)) return "ELECTRIC";
  if (/lpg|cng|lng|natural gas|propane|methane/.test(s)) return "GAS";
  return null;
}

/** A body kind from the provider's own words (product type, body class, vehicle type). */
export function bodyOf(...values: unknown[]): BodyKind | null {
  const s = values
    .map((v) => str(v) ?? "")
    .join(" ")
    .toLowerCase();
  if (/pickup|pick-up/.test(s)) return "PICKUP";
  if (/bus|coach/.test(s)) return "BUS";
  if (/truck|tractor|lorry|tipper|chassis cab|incomplete/.test(s)) return "TRUCK";
  if (/van|mpv|minivan|cargo/.test(s)) return "VAN";
  if (/car|sedan|saloon|hatchback|wagon|suv|sport utility|coupe|convertible|cabrio/.test(s)) {
    return "CAR";
  }
  return null;
}

/** "MERCEDES-BENZ CARS" → "Mercedes-Benz"; short words stay upper case (DAF, MAN, BMW). */
export function makeFromManufacturer(value: unknown): string | null {
  const s = str(value)?.split(",")[0];
  if (!s) return null;
  const words = s
    .replace(/\(.*?\)/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const SUFFIX =
    /^(cars?|trucks?|vans?|bus(es)?|ag|gmbh|inc\.?|corp\.?|corporation|company|co\.?|ltd\.?|limited|llc|s\.?a\.?|s\.?p\.?a\.?|n\.?v\.?|b\.?v\.?|motors?|motor|group|automobiles?|international|industries|manufacturing|holding|ab|oy|plc|kg)$/i;
  while (words.length > 1 && SUFFIX.test(words.at(-1)!)) words.pop();
  if (words.length === 0) return null;
  return words.map(titleWord).join(" ");
}

function titleWord(word: string): string {
  if (word.length <= 3 && /^[A-Z]+$/.test(word)) return word;
  return word
    .toLowerCase()
    .replace(/(^|[-/])(\p{L})/gu, (_, sep: string, c: string) => sep + c.toUpperCase());
}

/** "FORD" → "Ford", "MERCEDES-BENZ" → "Mercedes-Benz"; mixed case stays as written. */
function makeName(value: unknown): string | null {
  const s = str(value);
  if (!s) return null;
  return s === s.toUpperCase() ? s.split(/\s+/).map(titleWord).join(" ") : s;
}

// --- vPIC (NHTSA) -----------------------------------------------------------------------

/**
 * vPIC's codes that mean it did not really decode the year: 8 (no detailed data) and 11
 * (position 10 is not a model year). Code 1, the check digit, is ignored (plan 04e, V1).
 */
const VPIC_YEAR_UNSURE = ["8", "11"];

export function mapVpic(raw: unknown): DecodedVehicle {
  const r = (raw as { Results?: Record<string, unknown>[] } | null)?.Results?.[0];
  if (!r || typeof r !== "object") return { ...EMPTY_DECODE };
  const codes = (str(r.ErrorCode) ?? "").split(/[,\s]+/);
  const model = str(r.Model);
  const litres = Number((str(r.DisplacementL) ?? "").replace(",", "."));
  return {
    make: makeName(r.Make) ?? makeFromManufacturer(r.Manufacturer),
    model,
    // Outside North America position 10 is often not a year: kept only with a model.
    year: model && !codes.some((c) => VPIC_YEAR_UNSURE.includes(c)) ? year(r.ModelYear) : null,
    engineCode: str(r.EngineModel),
    displacementCc: between(
      Number.isFinite(litres) && litres > 0 ? Math.round(litres * 1000) : null,
      50,
      30_000,
    ),
    fuel: fuelOf(r.FuelTypePrimary),
    // Without a model the type is the WMI's guess (Mercedes-Benz trucks read as cars).
    body: model ? bodyOf(r.BodyClass, r.VehicleType) : null,
    axles: between(int(r.Axles), 1, 9),
  };
}

export function vpicDecoder(fetchImpl: Fetch = fetch): VinDecoder {
  return {
    provider: "VPIC",
    async fetchRaw(vin, signal) {
      const res = await fetchImpl(
        `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`,
        { signal, headers: { accept: "application/json" } },
      );
      if (!res.ok) throw new Error(`vPIC answered ${res.status}`);
      const body = (await res.json()) as { Results?: unknown };
      if (!Array.isArray(body?.Results)) throw new Error("vPIC answered without Results");
      return body;
    },
    map: mapVpic,
  };
}

// --- Vincario (ex vindecoder.eu), API 3.2 -----------------------------------------------

/** The first 10 hex characters of sha1("VIN|decode|key|secret"), as Vincario signs calls. */
export function vincarioControlSum(vin: string, apiKey: string, secret: string): string {
  return createHash("sha1").update(`${vin}|decode|${apiKey}|${secret}`).digest("hex").slice(0, 10);
}

/** `decode` is a list of { label, value } (value a string, a number or a list). */
export function mapVincario(raw: unknown): DecodedVehicle {
  const items = (raw as { decode?: unknown } | null)?.decode;
  if (!Array.isArray(items)) return { ...EMPTY_DECODE };
  const by = new Map<string, unknown>();
  for (const item of items) {
    const { label, value } = (item ?? {}) as { label?: unknown; value?: unknown };
    if (typeof label === "string" && !by.has(label.toLowerCase())) {
      by.set(label.toLowerCase(), Array.isArray(value) ? value[0] : value);
    }
  }
  const get = (label: string) => by.get(label.toLowerCase());
  return {
    make: makeName(get("Make")),
    model: str(get("Model")),
    year: year(get("Model Year")),
    engineCode: str(get("Engine Code")),
    displacementCc: between(int(get("Engine Displacement (ccm)")), 50, 30_000),
    fuel: fuelOf(get("Fuel Type - Primary")),
    body: bodyOf(get("Product Type"), get("Body")),
    axles: between(int(get("Number of Axles")), 1, 9),
  };
}

export function vincarioDecoder(apiKey: string, secret: string, fetchImpl: Fetch = fetch) {
  return {
    provider: "VINCARIO",
    async fetchRaw(vin: string, signal: AbortSignal) {
      const sum = vincarioControlSum(vin, apiKey, secret);
      const res = await fetchImpl(
        `https://api.vincario.com/3.2/${apiKey}/${sum}/decode/${vin}.json`,
        {
          signal,
          headers: { accept: "application/json" },
        },
      );
      // The key is in the URL: never put the URL or the response's text in an error.
      if (!res.ok) throw new Error(`Vincario answered ${res.status}`);
      const body = (await res.json()) as { decode?: unknown };
      if (!Array.isArray(body?.decode)) throw new Error("Vincario answered without a decode");
      return body;
    },
    map: mapVincario,
  } satisfies VinDecoder;
}

// --- The fake, for tests and the e2e server ---------------------------------------------

/** A fixed truck for VINs of Mercedes-Benz trucks (WDB), nothing for any other. */
export const FAKE_DECODE: DecodedVehicle = {
  make: "Mercedes-Benz",
  model: "Actros",
  year: 2016,
  engineCode: "OM471",
  displacementCc: 12_809,
  fuel: "DIESEL",
  body: "TRUCK",
  axles: 2,
};

export function fakeDecoder(answer: DecodedVehicle = FAKE_DECODE): VinDecoder {
  return {
    provider: "FAKE",
    async fetchRaw(vin) {
      return vin.startsWith("WDB") ? { fake: answer } : { fake: null };
    },
    map: (raw) => ({ ...EMPTY_DECODE, ...((raw as { fake?: DecodedVehicle } | null)?.fake ?? {}) }),
  };
}

// --- The chain --------------------------------------------------------------------------

/** WMI 1–5: built for North America, where vPIC knows the vehicle best. */
export function isNorthAmerican(vin: string): boolean {
  return /^[1-5]/.test(vin);
}

/**
 * The decoders for a VIN, in order (plan 04e, V1): Vincario when its keys are set, then vPIC;
 * vPIC first for North-American VINs. `VEHICLE_DECODER=fake` puts the fake alone (tests and
 * the e2e server), and `off` none.
 */
export function decoderChain(
  vin: string,
  env: Record<string, string | undefined> = process.env,
  fetchImpl: Fetch = fetch,
): VinDecoder[] {
  const mode = env.VEHICLE_DECODER ?? "";
  if (mode === "fake") return [fakeDecoder()];
  if (mode === "off") return [];
  const key = env.VINCARIO_API_KEY ?? "";
  const secret = env.VINCARIO_SECRET ?? "";
  const vincario = key && secret ? vincarioDecoder(key, secret, fetchImpl) : null;
  const vpic = vpicDecoder(fetchImpl);
  const chain = isNorthAmerican(vin) ? [vpic, vincario] : [vincario, vpic];
  return chain.filter((d): d is VinDecoder => d !== null);
}

/** Field by field, the first provider in chain order that knew it wins. */
export function mergeDecodes(answers: { provider: string; vehicle: DecodedVehicle }[]): {
  vehicle: DecodedVehicle;
  sources: string[];
} {
  const vehicle: DecodedVehicle = { ...EMPTY_DECODE };
  const sources = new Set<string>();
  for (const { provider, vehicle: v } of answers) {
    for (const field of DECODED_FIELDS) {
      if (vehicle[field] === null && v[field] !== null) {
        (vehicle as unknown as Record<string, unknown>)[field] = v[field];
        sources.add(provider);
      }
    }
  }
  return { vehicle, sources: [...sources] };
}

/** Make, model and year known: the rest of the chain is not asked. */
export function isComplete(v: DecodedVehicle): boolean {
  return v.make !== null && v.model !== null && v.year !== null;
}

export function isEmpty(v: DecodedVehicle): boolean {
  return DECODED_FIELDS.every((f) => v[f] === null);
}

/**
 * `vehicles.decode_source` for what the formen saved: the providers whose values were kept,
 * with "+MANUAL" when he changed or added any; "MANUAL" when nothing was decoded.
 */
export function decodeSource(
  decoded: { vehicle: DecodedVehicle; sources: string[] } | null,
  saved: { make?: string; model?: string; year?: number },
): string {
  if (!decoded || decoded.sources.length === 0) return "MANUAL";
  const v = decoded.vehicle;
  const same = (a: string | number | null, b: string | number | undefined) =>
    (a ?? undefined) === (b === "" ? undefined : b);
  const edited =
    !same(v.make, saved.make) || !same(v.model, saved.model) || !same(v.year, saved.year);
  return `${decoded.sources.join("+")}${edited ? "+MANUAL" : ""}`;
}

export class DecodeTimeoutError extends Error {}

/**
 * Runs `fn` with a signal that aborts after `ms` (3 s per provider, plan 04e, V1), and gives
 * up at that moment even if `fn` ignores the signal.
 */
export async function withTimeout<T>(ms: number, fn: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DecodeTimeoutError(`No answer within ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([fn(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** 12 809 cm³ as "12,8" (litres, one decimal, decimal comma: azerbaijani-ui). */
export function litres(cc: number): string {
  return (cc / 1000).toFixed(1).replace(".", ",");
}
