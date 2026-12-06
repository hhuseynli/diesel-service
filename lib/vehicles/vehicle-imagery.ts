import { checkFile, FileRejectedError } from "@/lib/files";
import {
  ImageProviderError,
  type ImageAnswer,
  type ImageQuery,
  type StoredPictureProvider,
} from "./images";

// Vehicle Imagery (plan 04f, M1, M5), from its public OpenAPI spec 1.2.0
// (https://api.vehicleimagery.com/api/openapi.json, read 2026-12-06; no key was available):
// - GET /api/{brand}/{model}/image ("One image per model") picks the newest year, the most
//   common body and the base trim, front_left, so neither variant nor trim is needed; `year`
//   narrows it to that generation (errornote Y01 when the nearest one is used). It answers
//   an array of ImageResult, each with a signed `image_url` on cdn.vehicleimagery.com, valid
//   for the plan's TTL (7 days by default).
// - 404 is { error, code: "model_not_found" | "model_image_not_found", not_found,
//   alternatives: { models: [...] } }; 401 a missing or invalid key; 403 not in the plan;
//   the image URL itself may answer 503 with Retry-After while it is being produced.
// The key goes only in the x-api-key header of the server's own request, never to the CDN.
// The picture is downloaded once and kept in the disk cache (lib/vehicles/image-cache.ts).

export const VEHICLE_IMAGERY_API = "https://api.vehicleimagery.com";
const MAX_BYTES = 5 * 1024 * 1024;
const FORMATS = new Set(["image/webp", "image/png", "image/jpeg"]);

export class VehicleImageryKeyError extends ImageProviderError {}

/** Retry-After in ms (seconds or an HTTP date), or undefined. */
export function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 3600) * 1000;
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.min(Math.max(at - now, 0), 3_600_000) : undefined;
}

/** The model-level image of a brand and model, at one of the API's widths, as WebP. */
export function modelImageUrl(q: ImageQuery): string {
  const path = `/api/${encodeURIComponent(q.make)}/${encodeURIComponent(q.model)}/image`;
  const params = new URLSearchParams({ format: "webp", width: String(q.width) });
  if (q.year) params.set("year", String(q.year));
  return `${VEHICLE_IMAGERY_API}${path}?${params}`;
}

const onCdn = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "vehicleimagery.com" || url.hostname.endsWith(".vehicleimagery.com"))
    );
  } catch {
    return false;
  }
};

export interface VehicleImageryAnswer {
  answer: ImageAnswer;
  /** On a 404: the level that does not exist ("brand", "model") and what exists there. */
  notFound?: string;
  alternatives: string[];
  /** Silent fallbacks the API reports (Y01: the nearest year was used). */
  errornotes: string[];
}

/**
 * How Vehicle Imagery answers the model-level image: a 200 with a signed link on its CDN is
 * a picture; a 404 (no such brand or model, or no image for it) and a 403 (not in the plan:
 * asking again today changes nothing) are none; a 401 (the key) and anything else fail, so
 * the chain passes to the next provider and asks again in a few minutes.
 */
export function readVehicleImageryAnswer(
  status: number,
  body: unknown,
  headers: Headers = new Headers(),
): VehicleImageryAnswer {
  const none = { answer: { kind: "none" as const }, alternatives: [], errornotes: [] };
  if (status === 200) {
    const items = Array.isArray(body) ? body : body ? [body] : [];
    const item = items.find((i) => i && typeof i === "object" && "image_url" in i) as
      { image_url?: unknown; errornotes?: unknown } | undefined;
    if (!item) return none;
    if (!onCdn(item.image_url))
      throw new ImageProviderError("An image link off Vehicle Imagery's CDN");
    const errornotes = Array.isArray(item.errornotes)
      ? item.errornotes.filter((n): n is string => typeof n === "string")
      : [];
    return { answer: { kind: "url", url: item.image_url }, alternatives: [], errornotes };
  }
  if (status === 404) {
    const b = (body ?? {}) as { not_found?: unknown; alternatives?: Record<string, unknown> };
    const models = b.alternatives?.models;
    return {
      ...none,
      notFound: typeof b.not_found === "string" ? b.not_found : undefined,
      alternatives: Array.isArray(models)
        ? models.filter((m): m is string => typeof m === "string")
        : [],
    };
  }
  if (status === 403) return none;
  if (status === 401) throw new VehicleImageryKeyError("Vehicle Imagery refused the key (401)");
  throw new ImageProviderError(
    `Vehicle Imagery answered ${status}`,
    retryAfterMs(headers.get("retry-after")),
  );
}

/** Upper case, without spaces, underscores, hyphens or dots: "Transit_Custom" = "Transit Custom". */
const nameKey = (s: string) => s.replace(/[\s._-]/g, "").toUpperCase();

export function vehicleImagery(
  key: string,
  fetchImpl: typeof fetch = fetch,
): StoredPictureProvider {
  const ask = async (q: ImageQuery, signal: AbortSignal) => {
    const res = await fetchImpl(modelImageUrl(q), {
      headers: { "x-api-key": key, accept: "application/json" },
      redirect: "error",
      signal,
    });
    const body: unknown = await res.json().catch(() => null);
    return readVehicleImageryAnswer(res.status, body, res.headers);
  };
  return {
    async picture(q, signal, reserve) {
      const first = await ask(q, signal);
      if (first.answer.kind === "url" || first.notFound !== "model") return first.answer;
      // The catalogue spells the model differently ("Transit_Custom"): asked once more under
      // its own spelling, only when it is the same name. A near name may be another vehicle.
      const same = first.alternatives.find((m) => nameKey(m) === nameKey(q.model) && m !== q.model);
      if (!same || !(await reserve())) return first.answer;
      return (await ask({ ...q, model: same }, signal)).answer;
    },
    async download(url, signal) {
      if (!onCdn(url)) throw new ImageProviderError("An image link off Vehicle Imagery's CDN");
      // The signed link carries its own authorisation; the key is never sent to the CDN.
      const res = await fetchImpl(url, { signal });
      if (res.status === 503 || res.status === 429) {
        await res.body?.cancel().catch(() => undefined);
        throw new ImageProviderError(
          `The image is being produced (${res.status})`,
          retryAfterMs(res.headers.get("retry-after")),
        );
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new ImageProviderError(`Vehicle Imagery's CDN answered ${res.status}`);
      }
      if (res.url && !onCdn(res.url)) throw new ImageProviderError("Redirected off the CDN");
      const mimeType = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
      if (!FORMATS.has(mimeType)) throw new ImageProviderError(`Not a picture: ${mimeType}`);
      if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) {
        throw new ImageProviderError("The picture is too large");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_BYTES) throw new ImageProviderError("The picture is too large");
      try {
        checkFile(bytes, mimeType);
      } catch (e) {
        if (e instanceof FileRejectedError) throw new ImageProviderError(e.message);
        throw e;
      }
      return { bytes, mimeType };
    },
  };
}
