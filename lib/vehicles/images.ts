// A vehicle's picture (plan 04e, V2), trucks first:
//   1. the workshop's own picture of the model (lib/vehicles/model-images.ts);
//   2. CarImagesAPI, for cars and vans (it has no heavy trucks, so they are not asked about):
//      a 302 to its CDN is a picture; a 200 is its generic placeholder, so none;
//   3. the make's logo from CarImagesAPI's /brand-logo (a 404 means it knows no such make);
//   4. a truck or car icon, drawn by the screen.
// The tablet only ever asks our own route (/vehicle-image). The key stays on the server and
// is never in a URL the browser sees; external answers are cached until the end of the UTC
// day (CarImagesAPI's own links expire then); no external image is stored.

import { atProvider, canonicalModel, truckAtProvider } from "./models";
import { vehicleKind } from "./kind";

/** A provider's answer: a link to show, or nothing to show. */
export type ImageAnswer = { kind: "url"; url: string } | { kind: "none" };

export interface ImageQuery {
  make: string;
  model: string;
  year: number | null;
  width: number;
}

export interface PictureProvider {
  picture(q: ImageQuery, signal: AbortSignal): Promise<ImageAnswer>;
  logo(make: string, signal: AbortSignal): Promise<ImageAnswer>;
}

export type VehicleImage =
  | { kind: "own"; attachmentId: string }
  | { kind: "picture" | "logo"; url: string }
  | { kind: "icon" };

/** Widths asked of providers; a screen's width is rounded up to one, so caches stay few. */
export const IMAGE_WIDTHS = [200, 400, 800] as const;

export function imageWidth(requested: number): number {
  return IMAGE_WIDTHS.find((w) => w >= requested) ?? IMAGE_WIDTHS.at(-1)!;
}

export class ImageProviderError extends Error {}

/**
 * How CarImagesAPI answers: a redirect to an https link on its own hosts is a picture; a 200
 * (the placeholder) or a 404 (unknown make) is none; anything else is a failure. A link
 * that carries `secret` (our key) is never passed on.
 */
export function readImageResponse(res: Response, secret = ""): ImageAnswer {
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get("location") ?? "";
    let url: URL;
    try {
      url = new URL(location);
    } catch {
      throw new ImageProviderError(`A redirect without a usable location (${res.status})`);
    }
    const ours = url.hostname === "carimagesapi.com" || url.hostname.endsWith(".carimagesapi.com");
    if (url.protocol !== "https:" || !ours) {
      throw new ImageProviderError("A redirect off CarImagesAPI's hosts");
    }
    if (secret && location.includes(secret)) return { kind: "none" };
    return { kind: "url", url: url.toString() };
  }
  if (res.status === 200 || res.status === 404) return { kind: "none" };
  throw new ImageProviderError(`CarImagesAPI answered ${res.status}`);
}

export function carImagesApi(key: string, fetchImpl: typeof fetch = fetch): PictureProvider {
  const ask = async (url: string, signal: AbortSignal) => {
    const res = await fetchImpl(url, { redirect: "manual", signal });
    // The body is the placeholder or nothing: never read, never stored.
    await res.body?.cancel().catch(() => undefined);
    return readImageResponse(res, key);
  };
  return {
    picture(q, signal) {
      const params = new URLSearchParams({ make: q.make, model: q.model });
      if (q.year) params.set("year", String(q.year));
      params.set("type", "car");
      params.set("width", String(q.width));
      params.set("key", key);
      return ask(`https://carimagesapi.com/image?${params}`, signal);
    },
    logo(make, signal) {
      return ask(`https://carimagesapi.com/brand-logo?${new URLSearchParams({ make })}`, signal);
    },
  };
}

/** The next midnight UTC after `nowMs`. */
export function endOfUtcDay(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/**
 * An in-memory cache whose entries live until the end of the UTC day, or a shorter time
 * (failures are remembered for a few minutes, so a slow provider is not asked by every card).
 */
export class DayCache<T> {
  private readonly entries = new Map<string, { value: T; until: number }>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 5000,
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.until <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, forMs?: number): void {
    const now = this.now();
    const dayEnd = endOfUtcDay(now);
    const until = forMs === undefined ? dayEnd : Math.min(now + forMs, dayEnd);
    if (this.entries.size >= this.maxEntries) {
      for (const [k, e] of this.entries) if (e.until <= now) this.entries.delete(k);
      if (this.entries.size >= this.maxEntries) this.entries.clear();
    }
    this.entries.set(key, { value, until });
  }
}

const FAILURE_MS = 5 * 60_000;

export interface ImageDeps {
  /** The workshop's own picture for the make, model and year, or null. */
  ownPicture(make: string, model: string, year: number | null): Promise<string | null>;
  /** null when CarImagesAPI is not configured (no key): only own pictures and icons. */
  provider: PictureProvider | null;
  cache: DayCache<ImageAnswer>;
  timeoutMs?: number;
}

/** Whitespace and case do not make a different picture. */
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

async function cached(
  deps: ImageDeps,
  key: string,
  ask: (signal: AbortSignal) => Promise<ImageAnswer>,
): Promise<ImageAnswer> {
  const hit = deps.cache.get(key);
  if (hit) return hit;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 3000);
  try {
    const answer = await ask(controller.signal);
    deps.cache.set(key, answer);
    return answer;
  } catch {
    // A timeout or a failure: nothing to show, asked again in a few minutes.
    deps.cache.set(key, { kind: "none" }, FAILURE_MS);
    return { kind: "none" };
  } finally {
    clearTimeout(timer);
  }
}

/** Walks the chain for one vehicle (plan 04e, V2). */
export async function resolveVehicleImage(q: ImageQuery, deps: ImageDeps): Promise<VehicleImage> {
  const make = q.make.trim();
  const written = q.model.trim();
  if (!make) return { kind: "icon" };
  // "HD78" is the Mighty to the provider; an own picture may be under either name.
  const model = written ? canonicalModel(make, written) : "";
  if (written) {
    const own =
      (await deps.ownPicture(make, written, q.year)) ??
      (model !== written ? await deps.ownPicture(make, model, q.year) : null);
    if (own) return { kind: "own", attachmentId: own };
  }
  const provider = deps.provider;
  if (!provider) return { kind: "icon" };
  const ask =
    model &&
    atProvider(make, model) &&
    (vehicleKind(make, model) === "car" || truckAtProvider(make, model));
  if (ask) {
    const key = `picture|${norm(make)}|${norm(model)}|${q.year ?? ""}|${q.width}`;
    const picture = await cached(deps, key, (signal) =>
      provider.picture({ ...q, make, model }, signal),
    );
    if (picture.kind === "url") return { kind: "picture", url: picture.url };
  }
  const logo = await cached(deps, `logo|${norm(make)}`, (signal) => provider.logo(make, signal));
  if (logo.kind === "url") return { kind: "logo", url: logo.url };
  return { kind: "icon" };
}
