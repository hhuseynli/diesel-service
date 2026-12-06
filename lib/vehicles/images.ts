// A vehicle's picture (plan 04e, V2; plan 04f, M1), trucks first:
//   1. the workshop's own picture of the model (lib/vehicles/model-images.ts), uploaded or
//      picked from Wikimedia Commons by management;
//   2. Vehicle Imagery, when its key is set: a signed link to a studio picture, downloaded
//      once and kept in a disk cache outside the business records (M5);
//   3. CarImagesAPI, for cars and vans (it has no heavy trucks, so they are not asked about):
//      a 302 to its CDN is a picture; a 200 is its generic placeholder, so none;
//   4. the make's logo from CarImagesAPI's /brand-logo (a 404 means it knows no such make);
//   5. a truck or car icon, drawn by the screen.
// A provider that fails, times out (3 s) or is at its monthly cap (M4) passes to the next.
// The tablet only ever asks our own route (/vehicle-image). Keys stay on the server and are
// never in a URL the browser sees; external answers are cached until the end of the UTC
// day (CarImagesAPI's own links expire then).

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

/** A picture file: its bytes and type. */
export interface ImageFile {
  bytes: Uint8Array;
  mimeType: string;
}

/**
 * A provider whose pictures are kept on our disk (Vehicle Imagery, M5): it answers a signed
 * link, which is downloaded once. `reserve` counts one more call against the monthly cap
 * and says whether it may be made (a second call for the same picture).
 */
export interface StoredPictureProvider {
  picture(
    q: ImageQuery,
    signal: AbortSignal,
    reserve: () => Promise<boolean>,
  ): Promise<ImageAnswer>;
  download(url: string, signal: AbortSignal): Promise<ImageFile>;
}

/** The disk cache of provider pictures (lib/vehicles/image-cache.ts): not business records. */
export interface ImageStore {
  has(key: string): Promise<boolean>;
  read(key: string): Promise<ImageFile | null>;
  put(key: string, file: ImageFile): Promise<void>;
}

/** The paid providers, as counted in provider_calls (M4). */
export type PaidProvider = "CARIMAGES" | "VEHICLEIMAGERY";

export type VehicleImage =
  | { kind: "own"; attachmentId: string }
  /** A provider's picture kept in the disk cache, under this key. */
  | { kind: "stored"; key: string }
  | { kind: "picture" | "logo"; url: string }
  | { kind: "icon" };

/** Widths asked of providers; a screen's width is rounded up to one, so caches stay few. */
export const IMAGE_WIDTHS = [200, 400, 800] as const;

export function imageWidth(requested: number): number {
  return IMAGE_WIDTHS.find((w) => w >= requested) ?? IMAGE_WIDTHS.at(-1)!;
}

export class ImageProviderError extends Error {
  /** How long to wait before asking again (a 503's Retry-After), when the provider says. */
  constructor(
    message: string,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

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
const NONE: ImageAnswer = { kind: "none" };

export interface ImageDeps {
  /** The workshop's own picture for the make, model and year, or null. */
  ownPicture(make: string, model: string, year: number | null): Promise<string | null>;
  /** Vehicle Imagery, null when its key is not set; needs `store`. */
  vehicleImagery?: StoredPictureProvider | null;
  store?: ImageStore | null;
  /** CarImagesAPI, null when its key is not set: no pictures from it, and no logos. */
  provider: PictureProvider | null;
  cache: DayCache<ImageAnswer>;
  /**
   * Counts one call to a paid provider this month and says whether it may be made: false
   * once the provider is at its monthly cap (M4). Absent: every call may be made.
   */
  reserveCall?: (provider: PaidProvider) => Promise<boolean>;
  timeoutMs?: number;
}

/** Whitespace and case do not make a different picture. */
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** An abort signal that fires after `ms`, and its clean-up. */
function deadline(ms: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

/** Gives up when `signal` fires, even if `work` ignores it. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new Error("aborted"));
    signal.addEventListener("abort", stop, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener("abort", stop);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", stop);
        reject(e);
      },
    );
  });
}

/**
 * One more call to a paid provider, if it is not at its cap. A provider found at its cap is
 * skipped until the end of the UTC day, which is when a month turns too; one whose counter
 * could not be written is skipped for a few minutes.
 */
async function reserve(deps: ImageDeps, provider: PaidProvider): Promise<boolean> {
  if (!deps.reserveCall) return true;
  const key = `cap|${provider}`;
  if (deps.cache.get(key)) return false;
  try {
    if (await deps.reserveCall(provider)) return true;
    deps.cache.set(key, NONE);
  } catch {
    deps.cache.set(key, NONE, FAILURE_MS);
  }
  return false;
}

const failureMs = (e: unknown) =>
  e instanceof ImageProviderError && e.retryAfterMs !== undefined
    ? Math.max(e.retryAfterMs, 1000)
    : FAILURE_MS;

/**
 * A provider's answer, from the day's cache or asked now. A paid provider's call is counted
 * first; at its cap nothing is asked. `outer` is the step's own deadline, else 3 s.
 */
async function cached(
  deps: ImageDeps,
  key: string,
  ask: (signal: AbortSignal) => Promise<ImageAnswer>,
  paid?: PaidProvider,
  outer?: AbortSignal,
): Promise<ImageAnswer> {
  const hit = deps.cache.get(key);
  if (hit) return hit;
  if (paid && !(await reserve(deps, paid))) return NONE;
  const own = outer ? null : deadline(deps.timeoutMs ?? 3000);
  const signal = outer ?? own!.signal;
  try {
    const answer = await abortable(ask(signal), signal);
    deps.cache.set(key, answer);
    return answer;
  } catch (e) {
    // A timeout or a failure: nothing to show, asked again in a few minutes.
    deps.cache.set(key, NONE, failureMs(e));
    return NONE;
  } finally {
    own?.clear();
  }
}

/**
 * Vehicle Imagery (M1, M5): the picture from the disk cache, else its signed link (asked at
 * most once a day per model) downloaded into the cache. The whole step has one deadline.
 */
async function storedPicture(deps: ImageDeps, q: ImageQuery): Promise<VehicleImage | null> {
  const provider = deps.vehicleImagery;
  const store = deps.store;
  if (!provider || !store || !q.model) return null;
  const key = `vi|${norm(q.make)}|${norm(q.model)}|${q.year ?? ""}|${q.width}`;
  try {
    if (await store.has(key)) return { kind: "stored", key };
  } catch {
    return null;
  }
  const step = deadline(deps.timeoutMs ?? 3000);
  try {
    const link = await cached(
      deps,
      key,
      (signal) => provider.picture(q, signal, () => reserve(deps, "VEHICLEIMAGERY")),
      "VEHICLEIMAGERY",
      step.signal,
    );
    // A download that failed is tried again later, from the same link: no new call.
    if (link.kind !== "url" || deps.cache.get(`download|${key}`)) return null;
    try {
      const file = await abortable(provider.download(link.url, step.signal), step.signal);
      await store.put(key, file);
      return { kind: "stored", key };
    } catch (e) {
      deps.cache.set(`download|${key}`, NONE, failureMs(e));
      return null;
    }
  } finally {
    step.clear();
  }
}

/** Walks the chain for one vehicle (plan 04e, V2; plan 04f, M1). */
export async function resolveVehicleImage(q: ImageQuery, deps: ImageDeps): Promise<VehicleImage> {
  const make = q.make.trim();
  const written = q.model.trim();
  if (!make) return { kind: "icon" };
  // "HD78" is the Mighty to the providers; an own picture may be under either name.
  const model = written ? canonicalModel(make, written) : "";
  if (written) {
    const own =
      (await deps.ownPicture(make, written, q.year)) ??
      (model !== written ? await deps.ownPicture(make, model, q.year) : null);
    if (own) return { kind: "own", attachmentId: own };
  }
  const stored = await storedPicture(deps, { ...q, make, model });
  if (stored) return stored;
  const provider = deps.provider;
  if (!provider) return { kind: "icon" };
  const ask =
    model &&
    atProvider(make, model) &&
    (vehicleKind(make, model) === "car" || truckAtProvider(make, model));
  if (ask) {
    const key = `picture|${norm(make)}|${norm(model)}|${q.year ?? ""}|${q.width}`;
    const picture = await cached(
      deps,
      key,
      (signal) => provider.picture({ ...q, make, model }, signal),
      "CARIMAGES",
    );
    if (picture.kind === "url") return { kind: "picture", url: picture.url };
  }
  // The logo needs no key and is not counted against the plan.
  const logo = await cached(deps, `logo|${norm(make)}`, (signal) => provider.logo(make, signal));
  if (logo.kind === "url") return { kind: "logo", url: logo.url };
  return { kind: "icon" };
}
