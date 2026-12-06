import "server-only";
import { getDb } from "@/lib/db/client";
import { carImagesApi, DayCache, type ImageAnswer, type ImageDeps } from "./images";
import { modelImageFor } from "./model-images";

// The picture chain as the server runs it (plan 04e, V2): one cache per server process,
// CarImagesAPI only when its key is set. VEHICLE_IMAGES=off turns external pictures off too.

const cache = new DayCache<ImageAnswer>();

export function imageDeps(env: Record<string, string | undefined> = process.env): ImageDeps {
  const key = env.CARIMAGES_API_KEY ?? "";
  return {
    ownPicture: (make, model, year) => modelImageFor(getDb(), make, model, year),
    provider: key && env.VEHICLE_IMAGES !== "off" ? carImagesApi(key) : null,
    cache,
  };
}
