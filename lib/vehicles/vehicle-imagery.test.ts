// Plan 04f, P2: Vehicle Imagery's answers as its OpenAPI spec 1.2.0 describes them (read
// 2026-12-06; no key was available, so no live call was made): the model-level image as an
// array with a signed image_url, a 404 model_not_found with alternatives, 401 and 403, a
// 503 with Retry-After from the CDN. fetch is a fake.
import { describe, expect, it } from "vitest";
import { ImageProviderError } from "./images";
import {
  modelImageUrl,
  readVehicleImageryAnswer,
  retryAfterMs,
  vehicleImagery,
  VehicleImageryKeyError,
} from "./vehicle-imagery";

const SIGNED =
  "https://cdn.vehicleimagery.com/source/01KVJC5S0S639G46CASP7EK8HG?f=webp&q=82&w=400&verify=abc&expire=1797000000";
// The spec's own example of "One image per model".
const GOLF = [
  {
    id: 943320027,
    brand: "Volkswagen",
    model: "Golf",
    year: 2024,
    variant: "Hatchback",
    trim: "Life",
    version: "v1",
    view: "front_left",
    resolution: "default",
    ratio: "default",
    format: "webp",
    image_url: SIGNED,
  },
];
const NOT_FOUND = {
  error: "Model 'Transit Custom' not found for 'Ford' — check /api/Ford for valid models.",
  code: "model_not_found",
  not_found: "model",
  alternatives: { models: ["Transit", "Transit_Custom", "Transit_Connect"] },
};
// A real 1×1 WebP.
const WEBP = Uint8Array.from(
  Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64"),
);

describe("Vehicle Imagery's answers", () => {
  it("200: the signed link of the first image, with its errornotes", () => {
    expect(readVehicleImageryAnswer(200, GOLF)).toEqual({
      answer: { kind: "url", url: SIGNED },
      alternatives: [],
      errornotes: [],
    });
    const nearest = readVehicleImageryAnswer(200, [{ ...GOLF[0], errornotes: ["Y01"] }]);
    expect(nearest.answer.kind).toBe("url");
    expect(nearest.errornotes).toEqual(["Y01"]);
    // A single object is read the same way; an empty list is none.
    expect(readVehicleImageryAnswer(200, GOLF[0]).answer.kind).toBe("url");
    expect(readVehicleImageryAnswer(200, []).answer).toEqual({ kind: "none" });
  });

  it("200 with a link off its CDN is refused", () => {
    expect(() =>
      readVehicleImageryAnswer(200, [{ ...GOLF[0], image_url: "https://evil.example/x.webp" }]),
    ).toThrow(ImageProviderError);
    expect(() =>
      readVehicleImageryAnswer(200, [{ ...GOLF[0], image_url: "http://cdn.vehicleimagery.com/x" }]),
    ).toThrow(ImageProviderError);
  });

  it("404 model not found: none, with the catalogue's alternatives", () => {
    expect(readVehicleImageryAnswer(404, NOT_FOUND)).toEqual({
      answer: { kind: "none" },
      notFound: "model",
      alternatives: ["Transit", "Transit_Custom", "Transit_Connect"],
      errornotes: [],
    });
    expect(
      readVehicleImageryAnswer(404, { error: "No image", code: "model_image_not_found" }).answer,
    ).toEqual({ kind: "none" });
  });

  it("401 (the key) fails; 403 (not in the plan) is none for the day; 503 fails with its wait", () => {
    expect(() => readVehicleImageryAnswer(401, { error: "Invalid API key" })).toThrow(
      VehicleImageryKeyError,
    );
    expect(readVehicleImageryAnswer(403, { error: "Brand not allowed" }).answer).toEqual({
      kind: "none",
    });
    try {
      readVehicleImageryAnswer(503, null, new Headers({ "retry-after": "5" }));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ImageProviderError);
      expect((e as ImageProviderError).retryAfterMs).toBe(5000);
    }
    expect(retryAfterMs(null)).toBeUndefined();
    expect(retryAfterMs("Sun, 06 Dec 2026 12:00:10 GMT", Date.UTC(2026, 11, 6, 12, 0))).toBe(
      10_000,
    );
  });
});

describe("the provider", () => {
  function fake(answers: Record<string, () => Response>) {
    const calls: { url: string; key: string | null }[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, key: new Headers(init?.headers).get("x-api-key") });
      const answer = Object.entries(answers).find(([prefix]) => url.startsWith(prefix));
      return answer ? answer[1]() : new Response(null, { status: 500 });
    }) as typeof fetch;
    return { calls, fetchImpl };
  }
  const signal = () => AbortSignal.timeout(1000);
  const reserveAll = async () => true;

  it("asks the model-level image, the key only in its header", async () => {
    const { calls, fetchImpl } = fake({
      "https://api.vehicleimagery.com/api/Hyundai/Tucson/image": () => Response.json(GOLF),
    });
    const vi = vehicleImagery("KEY", fetchImpl);
    const q = { make: "Hyundai", model: "Tucson", year: 2020, width: 400 };
    expect(await vi.picture(q, signal(), reserveAll)).toEqual({ kind: "url", url: SIGNED });
    expect(calls).toEqual([
      {
        url: "https://api.vehicleimagery.com/api/Hyundai/Tucson/image?format=webp&width=400&year=2020",
        key: "KEY",
      },
    ]);
    expect(
      modelImageUrl({ make: "Mercedes-Benz", model: "Atego 1218", year: null, width: 200 }),
    ).toBe(
      "https://api.vehicleimagery.com/api/Mercedes-Benz/Atego%201218/image?format=webp&width=200",
    );
  });

  it("a model the catalogue spells differently is asked once more, counted; a near name is not", async () => {
    const { calls, fetchImpl } = fake({
      "https://api.vehicleimagery.com/api/Ford/Transit%20Custom/": () =>
        Response.json(NOT_FOUND, { status: 404 }),
      "https://api.vehicleimagery.com/api/Ford/Transit_Custom/": () => Response.json(GOLF),
      "https://api.vehicleimagery.com/api/Ford/Ranger%20Raptor/": () =>
        Response.json(
          { ...NOT_FOUND, alternatives: { models: ["Ranger", "Raptor"] } },
          { status: 404 },
        ),
    });
    const vi = vehicleImagery("KEY", fetchImpl);
    let reserved = 0;
    const reserve = async () => (reserved += 1) > 0;
    const q = { make: "Ford", model: "Transit Custom", year: null, width: 200 };
    expect(await vi.picture(q, signal(), reserve)).toEqual({ kind: "url", url: SIGNED });
    expect(reserved).toBe(1);
    expect(await vi.picture({ ...q, model: "Ranger Raptor" }, signal(), reserve)).toEqual({
      kind: "none",
    });
    expect(reserved).toBe(1);
    expect(calls.map((c) => c.url.split("?")[0])).toEqual([
      "https://api.vehicleimagery.com/api/Ford/Transit%20Custom/image",
      "https://api.vehicleimagery.com/api/Ford/Transit_Custom/image",
      "https://api.vehicleimagery.com/api/Ford/Ranger%20Raptor/image",
    ]);
    // At the cap, the second call is not made.
    expect(await vi.picture(q, signal(), async () => false)).toEqual({ kind: "none" });
  });

  it("downloads the signed picture without the key, and checks what it got", async () => {
    const { calls, fetchImpl } = fake({
      "https://cdn.vehicleimagery.com/": () =>
        new Response(WEBP, { headers: { "content-type": "image/webp" } }),
    });
    const vi = vehicleImagery("KEY", fetchImpl);
    expect(await vi.download(SIGNED, signal())).toEqual({ bytes: WEBP, mimeType: "image/webp" });
    expect(calls).toEqual([{ url: SIGNED, key: null }]);
    await expect(vi.download("https://evil.example/x.webp", signal())).rejects.toThrow(
      ImageProviderError,
    );

    const html = fake({
      "https://cdn.vehicleimagery.com/": () =>
        new Response("<html>", { headers: { "content-type": "text/html" } }),
    });
    await expect(vehicleImagery("KEY", html.fetchImpl).download(SIGNED, signal())).rejects.toThrow(
      ImageProviderError,
    );
    const lying = fake({
      "https://cdn.vehicleimagery.com/": () =>
        new Response("not a webp", { headers: { "content-type": "image/webp" } }),
    });
    await expect(vehicleImagery("KEY", lying.fetchImpl).download(SIGNED, signal())).rejects.toThrow(
      ImageProviderError,
    );
  });

  it("a CDN still producing the picture (503) fails with its Retry-After", async () => {
    const { fetchImpl } = fake({
      "https://cdn.vehicleimagery.com/": () =>
        new Response("busy", { status: 503, headers: { "retry-after": "5" } }),
    });
    const error = await vehicleImagery("KEY", fetchImpl)
      .download(SIGNED, signal())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImageProviderError);
    expect((error as ImageProviderError).retryAfterMs).toBe(5000);
  });
});
