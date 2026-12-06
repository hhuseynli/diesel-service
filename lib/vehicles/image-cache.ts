import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkFile } from "@/lib/files";
import type { ImageFile, ImageStore } from "./images";

// The disk cache of provider pictures (plan 04f, M5): Vehicle Imagery's signed links expire
// after 7 days and its licence expects the picture to be kept, so it is kept here, in one
// folder outside the business records (var/cache/vehicle-images; not an attachment, not in
// the database). Anything in it may be cleared at any time, and must be when a provider's
// subscription ends: the pictures are then asked for again, or the chain moves on.

/** Pictures older than this are asked for again. */
export const CACHE_DAYS = 30;

/** What a file is, from its first bytes (the cache keeps no names or types). */
export function sniffImage(bytes: Uint8Array): string | null {
  const at = (i: number, values: number[]) => values.every((v, k) => bytes[i + k] === v);
  if (at(0, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (at(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  return null;
}

export class DiskImageStore implements ImageStore {
  constructor(
    private readonly root: string,
    private readonly maxAgeMs = CACHE_DAYS * 24 * 3600_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** A key is any text; the file is named by its hash. */
  private fileOf(key: string): string {
    return path.join(this.root, createHash("sha256").update(key).digest("hex"));
  }

  private async fresh(file: string): Promise<boolean> {
    try {
      const s = await stat(file);
      return s.isFile() && this.now() - s.mtimeMs < this.maxAgeMs;
    } catch {
      return false;
    }
  }

  async has(key: string): Promise<boolean> {
    return this.fresh(this.fileOf(key));
  }

  async read(key: string): Promise<ImageFile | null> {
    const file = this.fileOf(key);
    if (!(await this.fresh(file))) return null;
    try {
      const bytes = new Uint8Array(await readFile(file));
      const mimeType = sniffImage(bytes);
      return mimeType ? { bytes, mimeType } : null;
    } catch {
      return null;
    }
  }

  async put(key: string, file: ImageFile): Promise<void> {
    checkFile(file.bytes, file.mimeType);
    if (sniffImage(file.bytes) !== file.mimeType) throw new Error("Not the picture it claims");
    const target = this.fileOf(key);
    await mkdir(this.root, { recursive: true });
    // Written beside the target, then renamed: a reader never sees half a picture.
    const temp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(temp, file.bytes);
    await rename(temp, target);
  }
}

/** The server's cache folder: VEHICLE_IMAGE_CACHE_DIR, else var/cache/vehicle-images. */
export function imageCacheDir(env: Record<string, string | undefined> = process.env): string {
  return (
    env.VEHICLE_IMAGE_CACHE_DIR?.trim() ||
    path.join(process.cwd(), "var", "cache", "vehicle-images")
  );
}
