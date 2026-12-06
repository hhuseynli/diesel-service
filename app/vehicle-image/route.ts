import { peekSessionUser } from "@/lib/auth/context";
import { imageDeps, imageStore } from "@/lib/vehicles/image-service";
import { imageWidth, resolveVehicleImage } from "@/lib/vehicles/images";

// A vehicle's picture for the screens (plan 04e, V2; plan 04f, M1): /vehicle-image?make&model&year&w.
// Signed-in staff only, checked without counting as activity, like the board's refresh, so
// pictures loading on an untouched tablet never keep it from locking (plan 04c, K10).
// It answers with a redirect: to /fayl/<id> for the workshop's own picture, or to the
// provider's CDN (a link without our key) for a picture or a logo. A Vehicle Imagery
// picture kept in the disk cache is sent as it is (M5). 404 means "draw the icon".

const text = (value: string | null) => (value ?? "").trim().slice(0, 60);

export async function GET(req: Request) {
  const user = await peekSessionUser();
  if (!user) return new Response(null, { status: 401 });
  const q = new URL(req.url).searchParams;
  const year = Number(q.get("year"));
  const image = await resolveVehicleImage(
    {
      make: text(q.get("make")),
      model: text(q.get("model")),
      year: Number.isInteger(year) && year >= 1950 && year <= 2100 ? year : null,
      width: imageWidth(Number(q.get("w")) || 200),
    },
    imageDeps(user.userId),
  );
  if (image.kind === "stored") {
    const file = await imageStore().read(image.key);
    if (file) {
      return new Response(Buffer.from(file.bytes), {
        status: 200,
        headers: {
          "Content-Type": file.mimeType,
          "Cache-Control": "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
          "X-Vehicle-Image": "stored",
        },
      });
    }
  }
  if (image.kind === "icon" || image.kind === "stored") {
    // Asked again next time: a picture uploaded meanwhile shows at once.
    return new Response(null, { status: 404, headers: { "Cache-Control": "private, no-cache" } });
  }
  const location = image.kind === "own" ? `/fayl/${image.attachmentId}` : image.url;
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      // A replaced picture shows within minutes; the server's cache spares the provider.
      "Cache-Control": "private, max-age=300",
      "X-Vehicle-Image": image.kind,
    },
  });
}
