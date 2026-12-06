// Plan 04e, P2: CarImagesAPI's answers read as it really sends them (checked live on
// 2026-12-06: a 302 to its CDN for a car it has, a 200 placeholder for a heavy truck, a 404
// JSON for a logo of an unknown make), the picture chain, and the day-long cache.
// Plan 04f, P2: the chain's order and fall-through with Vehicle Imagery (M1), its disk
// cache (M5) and the monthly caps (M4). No provider is called: fetch is a fake.
import { describe, expect, it } from "vitest";
import {
  carImagesApi,
  DayCache,
  endOfUtcDay,
  ImageProviderError,
  imageWidth,
  readImageResponse,
  resolveVehicleImage,
  type ImageAnswer,
  type ImageDeps,
  type ImageFile,
  type ImageStore,
  type PaidProvider,
  type PictureProvider,
  type StoredPictureProvider,
} from "./images";
import { vehicleKind } from "./kind";

const CDN =
  "https://cdn.carimagesapi.com/vehicles/hyundai/tucson/tl-2018-2021-400-wm.webp?expires=1796601600&sig=850dc5";
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

describe("CarImagesAPI's answers", () => {
  it("a 302 to its CDN is a picture", () => {
    expect(readImageResponse(redirect(CDN), "KEY")).toEqual({ kind: "url", url: CDN });
  });

  it("a 200 is the generic placeholder, and a 404 an unknown make: nothing to show", () => {
    const placeholder = new Response(new Uint8Array([0x52, 0x49]), {
      status: 200,
      headers: { "content-type": "image/webp" },
    });
    expect(readImageResponse(placeholder)).toEqual({ kind: "none" });
    expect(
      readImageResponse(Response.json({ error: "Unknown make: DAF" }, { status: 404 })),
    ).toEqual({ kind: "none" });
  });

  it("never passes on a link that carries the key, or one off its hosts", () => {
    expect(readImageResponse(redirect(`${CDN}&key=KEY`), "KEY")).toEqual({ kind: "none" });
    expect(() => readImageResponse(redirect("https://evil.example/x.png"))).toThrow(
      ImageProviderError,
    );
    expect(() => readImageResponse(redirect("http://cdn.carimagesapi.com/x.png"))).toThrow(
      ImageProviderError,
    );
    expect(() => readImageResponse(new Response(null, { status: 500 }))).toThrow(
      ImageProviderError,
    );
  });

  it("asks with redirect: manual, the key only in the server's own request", async () => {
    const calls: { url: string; redirect?: RequestRedirect }[] = [];
    const api = carImagesApi("KEY", async (url, init) => {
      calls.push({ url: String(url), redirect: init?.redirect });
      return String(url).includes("brand-logo")
        ? redirect("https://cdn.carimagesapi.com/makes/man.png?expires=1&sig=2")
        : redirect(CDN);
    });
    const signal = AbortSignal.timeout(1000);
    expect(
      await api.picture({ make: "Hyundai", model: "Tucson", year: 2020, width: 400 }, signal),
    ).toEqual({
      kind: "url",
      url: CDN,
    });
    expect((await api.logo("MAN", signal)).kind).toBe("url");
    expect(calls).toEqual([
      {
        url: "https://carimagesapi.com/image?make=Hyundai&model=Tucson&year=2020&type=car&width=400&key=KEY",
        redirect: "manual",
      },
      { url: "https://carimagesapi.com/brand-logo?make=MAN", redirect: "manual" },
    ]);
  });
});

describe("the day-long cache", () => {
  it("keeps an answer until the end of the UTC day", () => {
    let now = Date.UTC(2026, 11, 6, 21, 30); // 01:30 in Baku, still the 6th in UTC
    const cache = new DayCache<string>(() => now);
    cache.set("a", "x");
    now = Date.UTC(2026, 11, 6, 23, 59, 59);
    expect(cache.get("a")).toBe("x");
    now = Date.UTC(2026, 11, 7, 0, 0, 0);
    expect(cache.get("a")).toBeUndefined();
  });

  it("keeps a failure only for a short time, never past midnight", () => {
    let now = Date.UTC(2026, 11, 6, 12, 0);
    const cache = new DayCache<string>(() => now);
    cache.set("f", "none", 5 * 60_000);
    now += 4 * 60_000;
    expect(cache.get("f")).toBe("none");
    now += 2 * 60_000;
    expect(cache.get("f")).toBeUndefined();
    expect(endOfUtcDay(Date.UTC(2026, 11, 31, 23, 0))).toBe(Date.UTC(2027, 0, 1));
  });
});

describe("the picture chain", () => {
  function setup(opts: {
    own?: string | null;
    picture?: ImageAnswer | "hang" | "fail";
    logo?: ImageAnswer;
    provider?: boolean;
  }) {
    const asked: string[] = [];
    const answer = (a: ImageAnswer | "hang" | "fail" | undefined, signal: AbortSignal) =>
      a === "hang"
        ? new Promise<ImageAnswer>((_, reject) =>
            signal.addEventListener("abort", () => reject(new Error("aborted"))),
          )
        : a === "fail"
          ? Promise.reject(new ImageProviderError("500"))
          : Promise.resolve(a ?? { kind: "none" as const });
    const provider: PictureProvider = {
      picture: (q, signal) => {
        asked.push(`picture ${q.make} ${q.model}`);
        return answer(opts.picture, signal);
      },
      logo: (make, signal) => {
        asked.push(`logo ${make}`);
        return answer(opts.logo, signal);
      },
    };
    const deps: ImageDeps = {
      ownPicture: async () => opts.own ?? null,
      provider: opts.provider === false ? null : provider,
      cache: new DayCache<ImageAnswer>(),
      timeoutMs: 30,
    };
    return { asked, deps };
  }
  const tucson = { make: "Hyundai", model: "Tucson", year: 2020, width: 200 };
  const actros = { make: "Mercedes-Benz", model: "Actros 1845", year: 2016, width: 200 };

  it("the workshop's own picture comes first, without asking anyone", async () => {
    const { asked, deps } = setup({ own: "att-1" });
    expect(await resolveVehicleImage(actros, deps)).toEqual({ kind: "own", attachmentId: "att-1" });
    expect(asked).toEqual([]);
  });

  it("then CarImagesAPI's picture for a car", async () => {
    const { deps } = setup({ picture: { kind: "url", url: CDN } });
    expect(await resolveVehicleImage(tucson, deps)).toEqual({ kind: "picture", url: CDN });
  });

  it("a heavy truck is not asked about: its logo, or the icon", async () => {
    const logo = "https://cdn.carimagesapi.com/makes/mercedes.png?expires=1&sig=2";
    const { asked, deps } = setup({ logo: { kind: "url", url: logo } });
    expect(await resolveVehicleImage(actros, deps)).toEqual({ kind: "logo", url: logo });
    expect(asked).toEqual(["logo Mercedes-Benz"]);
    const none = setup({});
    expect(await resolveVehicleImage({ ...actros, make: "DAF", model: "XF" }, none.deps)).toEqual({
      kind: "icon",
    });
  });

  it("a placeholder, a timeout or a failure falls through to the logo, then the icon", async () => {
    for (const picture of [{ kind: "none" } as const, "hang" as const, "fail" as const]) {
      const { deps } = setup({ picture });
      expect(await resolveVehicleImage(tucson, deps)).toEqual({ kind: "icon" });
    }
  });

  it("answers are cached: a second card of the same model asks nobody", async () => {
    const { asked, deps } = setup({ picture: { kind: "url", url: CDN } });
    await resolveVehicleImage(tucson, deps);
    await resolveVehicleImage({ ...tucson, make: " hyundai ", model: "TUCSON" }, deps);
    expect(asked).toEqual(["picture Hyundai Tucson"]);
  });

  it("without a key only the workshop's pictures and icons", async () => {
    const { asked, deps } = setup({ provider: false });
    expect(await resolveVehicleImage(tucson, deps)).toEqual({ kind: "icon" });
    expect(asked).toEqual([]);
    expect(await resolveVehicleImage({ ...tucson, make: "" }, deps)).toEqual({ kind: "icon" });
  });

  it("the owner's fleet: HD78 is pictured as the Mighty; Isuzu N-series is never asked", async () => {
    const { asked, deps } = setup({ picture: { kind: "url", url: CDN } });
    const hd78 = { make: "Hyundai", model: "HD78", year: 2015, width: 200 };
    expect(await resolveVehicleImage(hd78, deps)).toEqual({ kind: "picture", url: CDN });
    // The provider's "N-Series" is an i-Series pickup: a wrong picture is worse than a logo.
    await resolveVehicleImage({ make: "Isuzu", model: "NPR 75", year: 2012, width: 200 }, deps);
    await resolveVehicleImage(
      { make: "Mitsubishi", model: "Canter", year: 2010, width: 200 },
      deps,
    );
    await resolveVehicleImage(
      { make: "Mercedes", model: "Ateko 1218", year: 2008, width: 200 },
      deps,
    );
    expect(asked).toEqual([
      "picture Hyundai Mighty",
      "logo Isuzu",
      "logo Mitsubishi",
      "logo Mercedes",
    ]);
  });

  it("an own picture is found under the written name or the canonical one", async () => {
    const seen: string[] = [];
    const { deps } = setup({});
    deps.ownPicture = async (_make, model) => {
      seen.push(model);
      return model === "Mighty" ? "att-mighty" : null;
    };
    const hd65 = { make: "Hyundai", model: "HD65", year: null, width: 200 };
    expect(await resolveVehicleImage(hd65, deps)).toEqual({
      kind: "own",
      attachmentId: "att-mighty",
    });
    expect(seen).toEqual(["HD65", "Mighty"]);
  });

  it("widths are rounded up to a few steps", () => {
    expect([1, 200, 201, 800, 5000].map(imageWidth)).toEqual([200, 200, 400, 800, 800]);
  });
});

describe("truck or car", () => {
  it("knows trucks by make, and by model for makes that also build cars", () => {
    expect(vehicleKind("DAF", "XF 480")).toBe("truck");
    expect(vehicleKind("Mercedes-Benz", "Actros 1845")).toBe("truck");
    expect(vehicleKind("Volvo", "FH 500")).toBe("truck");
    expect(vehicleKind("Hyundai", "HD65")).toBe("truck");
    expect(vehicleKind("Ford", "Fiesta")).toBe("car");
    expect(vehicleKind("Toyota", "Hilux")).toBe("car");
    expect(vehicleKind(null, null)).toBe("truck");
  });
});

describe("the chain with Vehicle Imagery and monthly caps (plan 04f)", () => {
  const SIGNED = "https://cdn.vehicleimagery.com/source/01KV?f=webp&w=200&verify=x&expire=1";
  const WEBP: ImageFile = { bytes: new Uint8Array([1, 2]), mimeType: "image/webp" };

  function memoryStore(): ImageStore & { files: Map<string, ImageFile> } {
    const files = new Map<string, ImageFile>();
    return {
      files,
      has: async (key) => files.has(key),
      read: async (key) => files.get(key) ?? null,
      put: async (key, file) => void files.set(key, file),
    };
  }

  function setup(opts: {
    own?: string | null;
    vi?: ImageAnswer | "hang" | "fail";
    download?: "fail" | "hang";
    car?: ImageAnswer;
    logo?: ImageAnswer;
    caps?: Partial<Record<PaidProvider, number>>;
    viMissing?: boolean;
  }) {
    const asked: string[] = [];
    const counts: Record<PaidProvider, number> = { CARIMAGES: 0, VEHICLEIMAGERY: 0 };
    const later = <T>(a: T | "hang" | "fail", signal: AbortSignal): Promise<T> =>
      a === "hang"
        ? new Promise<T>(() => undefined)
        : a === "fail"
          ? Promise.reject(new ImageProviderError("500"))
          : signal.aborted
            ? Promise.reject(new Error("aborted"))
            : Promise.resolve(a);
    const vehicleImagery: StoredPictureProvider = {
      picture: (q, signal) => {
        asked.push(`vi ${q.make} ${q.model}`);
        return later(opts.vi ?? { kind: "none" }, signal);
      },
      download: (url, signal) => {
        asked.push("download");
        return later<ImageFile>(opts.download ?? WEBP, signal);
      },
    };
    const carImages: PictureProvider = {
      picture: (q, signal) => {
        asked.push(`car ${q.make} ${q.model}`);
        return later(opts.car ?? { kind: "none" }, signal);
      },
      logo: (make, signal) => {
        asked.push(`logo ${make}`);
        return later(opts.logo ?? { kind: "none" }, signal);
      },
    };
    const store = memoryStore();
    const deps: ImageDeps = {
      ownPicture: async () => opts.own ?? null,
      vehicleImagery: opts.viMissing ? null : vehicleImagery,
      store,
      provider: carImages,
      cache: new DayCache<ImageAnswer>(),
      reserveCall: async (provider) => {
        const cap = opts.caps?.[provider];
        if (cap !== undefined && counts[provider] >= cap) return false;
        counts[provider] += 1;
        return true;
      },
      timeoutMs: 30,
    };
    return { asked, counts, deps, store };
  }
  const tucson = { make: "Hyundai", model: "Tucson", year: 2020, width: 200 };
  const nqr = { make: "Isuzu", model: "NQR", year: null, width: 200 };

  it("the order: own picture, Vehicle Imagery, CarImagesAPI, logo, icon", async () => {
    const own = setup({ own: "att-1", vi: { kind: "url", url: SIGNED } });
    expect(await resolveVehicleImage(tucson, own.deps)).toEqual({
      kind: "own",
      attachmentId: "att-1",
    });
    expect(own.asked).toEqual([]);

    const vi = setup({ vi: { kind: "url", url: SIGNED }, car: { kind: "url", url: CDN } });
    const stored = await resolveVehicleImage(tucson, vi.deps);
    expect(stored.kind).toBe("stored");
    expect(vi.asked).toEqual(["vi Hyundai Tucson", "download"]);

    const car = setup({ car: { kind: "url", url: CDN } });
    expect(await resolveVehicleImage(tucson, car.deps)).toEqual({ kind: "picture", url: CDN });
    expect(car.asked).toEqual(["vi Hyundai Tucson", "car Hyundai Tucson"]);

    const logo = "https://cdn.carimagesapi.com/makes/hyundai.png?expires=1&sig=2";
    const last = setup({ logo: { kind: "url", url: logo } });
    expect(await resolveVehicleImage(tucson, last.deps)).toEqual({ kind: "logo", url: logo });
    expect(last.asked).toEqual(["vi Hyundai Tucson", "car Hyundai Tucson", "logo Hyundai"]);
    expect(
      await resolveVehicleImage({ ...tucson, make: "Lada", model: "" }, setup({}).deps),
    ).toEqual({
      kind: "icon",
    });
  });

  it("trucks are asked of Vehicle Imagery too (by their canonical name), never of CarImagesAPI", async () => {
    const { asked, deps } = setup({ vi: { kind: "url", url: SIGNED } });
    expect((await resolveVehicleImage(nqr, deps)).kind).toBe("stored");
    await resolveVehicleImage({ make: "Hyundai", model: "HD78", year: 2015, width: 200 }, deps);
    expect(asked).toEqual(["vi Isuzu NQR", "download", "vi Hyundai Mighty", "download"]);
  });

  it("a Vehicle Imagery failure, timeout or failed download falls through to CarImagesAPI", async () => {
    for (const opts of [
      { vi: "fail" as const },
      { vi: "hang" as const },
      { vi: { kind: "url", url: SIGNED } as const, download: "fail" as const },
      { vi: { kind: "url", url: SIGNED } as const, download: "hang" as const },
    ]) {
      const { deps, asked } = setup({ ...opts, car: { kind: "url", url: CDN } });
      expect(await resolveVehicleImage(tucson, deps)).toEqual({ kind: "picture", url: CDN });
      expect(asked).toContain("car Hyundai Tucson");
    }
  });

  it("the picture is downloaded once and kept on disk; a failed download reuses the day's link", async () => {
    const first = setup({ vi: { kind: "url", url: SIGNED } });
    const a = await resolveVehicleImage(tucson, first.deps);
    const b = await resolveVehicleImage(tucson, first.deps);
    expect(a).toEqual(b);
    expect(first.asked).toEqual(["vi Hyundai Tucson", "download"]);
    expect(first.counts.VEHICLEIMAGERY).toBe(1);
    expect([...first.store.files.values()]).toEqual([WEBP]);

    // The link is remembered for the day: a later download needs no new call.
    const flaky = setup({ vi: { kind: "url", url: SIGNED }, download: "fail" });
    await resolveVehicleImage(tucson, flaky.deps);
    flaky.deps.cache = new DayCache<ImageAnswer>();
    flaky.deps.cache.set("vi|hyundai|tucson|2020|200", { kind: "url", url: SIGNED });
    const vi = flaky.deps.vehicleImagery!;
    flaky.deps.vehicleImagery = { ...vi, download: async () => WEBP };
    expect((await resolveVehicleImage(tucson, flaky.deps)).kind).toBe("stored");
    expect(flaky.counts.VEHICLEIMAGERY).toBe(1);
  });

  it("without a key Vehicle Imagery is not in the chain", async () => {
    const { asked, deps } = setup({ viMissing: true, car: { kind: "url", url: CDN } });
    expect(await resolveVehicleImage(tucson, deps)).toEqual({ kind: "picture", url: CDN });
    expect(asked).toEqual(["car Hyundai Tucson"]);
  });

  it("each call to a paid provider is counted; the logo is not", async () => {
    const { counts, deps } = setup({});
    await resolveVehicleImage(tucson, deps);
    await resolveVehicleImage({ ...tucson, model: "Elantra" }, deps);
    expect(counts).toEqual({ CARIMAGES: 2, VEHICLEIMAGERY: 2 });
    // Cached for the day: asking again counts nothing.
    await resolveVehicleImage(tucson, deps);
    expect(counts).toEqual({ CARIMAGES: 2, VEHICLEIMAGERY: 2 });
  });

  it("a provider at its monthly cap is skipped, and not asked again that day", async () => {
    const { asked, counts, deps } = setup({
      caps: { VEHICLEIMAGERY: 1, CARIMAGES: 0 },
      vi: { kind: "none" },
      logo: { kind: "none" },
    });
    await resolveVehicleImage(tucson, deps);
    await resolveVehicleImage({ ...tucson, model: "Elantra" }, deps);
    await resolveVehicleImage({ ...tucson, model: "Sonata" }, deps);
    expect(counts).toEqual({ CARIMAGES: 0, VEHICLEIMAGERY: 1 });
    expect(asked).toEqual(["vi Hyundai Tucson", "logo Hyundai"]);
  });

  it("a counter that cannot be written skips the provider (no uncounted calls)", async () => {
    const { asked, deps } = setup({ car: { kind: "url", url: CDN } });
    deps.reserveCall = async () => {
      throw new Error("database down");
    };
    expect(await resolveVehicleImage(tucson, deps)).toEqual({ kind: "icon" });
    expect(asked).toEqual(["logo Hyundai"]);
  });

  it("a provider's Retry-After decides when it is asked again", async () => {
    let now = Date.UTC(2026, 11, 6, 12, 0);
    const { asked, deps } = setup({});
    deps.cache = new DayCache<ImageAnswer>(() => now);
    deps.vehicleImagery = {
      picture: async () => {
        asked.push("vi");
        throw new ImageProviderError("busy", 5000);
      },
      download: async () => WEBP,
    };
    await resolveVehicleImage(tucson, deps);
    await resolveVehicleImage(tucson, deps);
    now += 6000;
    await resolveVehicleImage(tucson, deps);
    expect(asked.filter((a) => a === "vi")).toHaveLength(2);
  });
});
