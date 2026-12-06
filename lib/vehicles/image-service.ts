import "server-only";
import { withActor } from "@/lib/audit";
import { getDb } from "@/lib/db/client";
import { DiskImageStore, imageCacheDir } from "./image-cache";
import { carImagesApi, DayCache, type ImageAnswer, type ImageDeps } from "./images";
import { modelImageFor } from "./model-images";
import { CAP_ENV, monthlyCap, reserveProviderCall } from "./provider-calls";
import { vehicleImagery } from "./vehicle-imagery";

// The picture chain as the server runs it (plan 04e, V2; plan 04f, M1, M4, M5): one cache
// per server process; Vehicle Imagery only when VEHICLEIMAGERY_API_KEY is set, CarImagesAPI
// only when CARIMAGES_API_KEY is set; each counted per month and capped by its
// *_MONTHLY_CAP. VEHICLE_IMAGES=off turns every external picture off.

const cache = new DayCache<ImageAnswer>();
let store: DiskImageStore | null = null;

/** The disk cache of provider pictures (M5). */
export function imageStore(env: Record<string, string | undefined> = process.env) {
  store ??= new DiskImageStore(imageCacheDir(env));
  return store;
}

/** `userId`: the signed-in user whose screen asked; provider calls are counted as theirs. */
export function imageDeps(
  userId: string,
  env: Record<string, string | undefined> = process.env,
): ImageDeps {
  const external = env.VEHICLE_IMAGES !== "off";
  const carKey = external ? (env.CARIMAGES_API_KEY ?? "").trim() : "";
  const viKey = external ? (env.VEHICLEIMAGERY_API_KEY ?? "").trim() : "";
  return {
    ownPicture: (make, model, year) => modelImageFor(getDb(), make, model, year),
    vehicleImagery: viKey ? vehicleImagery(viKey) : null,
    store: viKey ? imageStore(env) : null,
    provider: carKey ? carImagesApi(carKey) : null,
    cache,
    reserveCall: (provider) =>
      withActor(getDb(), { userId, reason: "audit.providerCall" }, (tx) =>
        reserveProviderCall(tx, provider, monthlyCap(env[CAP_ENV[provider]])),
      ),
  };
}
