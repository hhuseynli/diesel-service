// Plan 04f, P2 (M4, M5): the disk cache of provider pictures, outside the business records,
// and the monthly caps read from the environment.
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DiskImageStore, imageCacheDir, sniffImage } from "./image-cache";
import { monthlyCap } from "./provider-calls";

const WEBP = Uint8Array.from(
  Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64"),
);
const dirs: string[] = [];
const freshDir = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "vehicle-images-"));
  dirs.push(dir);
  return dir;
};
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

describe("the disk cache (M5)", () => {
  it("keeps a picture under its key, named by a hash, and gives it back with its type", async () => {
    const root = await freshDir();
    const store = new DiskImageStore(path.join(root, "cache"));
    const key = "vi|isuzu|nqr||200";
    expect(await store.has(key)).toBe(false);
    expect(await store.read(key)).toBeNull();
    await store.put(key, { bytes: WEBP, mimeType: "image/webp" });
    expect(await store.has(key)).toBe(true);
    expect(await store.read(key)).toEqual({ bytes: WEBP, mimeType: "image/webp" });
    const files = await readdir(path.join(root, "cache"));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses what is not the picture it claims to be", async () => {
    const store = new DiskImageStore(await freshDir());
    await expect(
      store.put("k", { bytes: new TextEncoder().encode("<html>"), mimeType: "image/webp" }),
    ).rejects.toThrow();
    await expect(store.put("k", { bytes: WEBP, mimeType: "image/png" })).rejects.toThrow();
    expect(await store.has("k")).toBe(false);
  });

  it("a picture older than 30 days is asked for again", async () => {
    const root = await freshDir();
    const store = new DiskImageStore(root);
    await store.put("old", { bytes: WEBP, mimeType: "image/webp" });
    const [file] = await readdir(root);
    const longAgo = new Date(Date.now() - 31 * 24 * 3600_000);
    await utimes(path.join(root, file!), longAgo, longAgo);
    expect(await store.has("old")).toBe(false);
    expect(await store.read("old")).toBeNull();
  });

  it("lives in var/cache/vehicle-images unless told otherwise", () => {
    expect(imageCacheDir({})).toBe(path.join(process.cwd(), "var", "cache", "vehicle-images"));
    expect(imageCacheDir({ VEHICLE_IMAGE_CACHE_DIR: "/srv/cache" })).toBe("/srv/cache");
    expect(sniffImage(WEBP)).toBe("image/webp");
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImage(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe("monthly caps (M4)", () => {
  it("are whole numbers from the environment; anything else is no cap", () => {
    expect(monthlyCap("5000")).toBe(5000);
    expect(monthlyCap(" 25 000 ")).toBe(25000);
    expect(monthlyCap("25_000")).toBe(25000);
    expect(monthlyCap("0")).toBe(0);
    for (const v of [undefined, "", "unlimited", "-1", "1.5"]) expect(monthlyCap(v), v).toBeNull();
  });
});
