import { checkFile, FileRejectedError } from "@/lib/files";
import { isFreeLicence, type PictureCredit } from "./credit";

// Wikimedia Commons as a picker (plan 04f, M2): management searches Commons for a make and
// model on "Model şəkilləri", sees up to 12 photos with author and licence, and picks one.
// The server then asks Commons again about that one file (the browser's word is never
// taken for its licence or credit), downloads it at about 800 px and stores it as the
// model's own picture with its credit. A machine never picks a photo by itself.
// Shapes checked live on 2026-12-06 (Isuzu NQR, Fuso Canter, Atego, Axor, Mighty, County).

export const COMMONS_API = "https://commons.wikimedia.org/w/api.php";

/** Wikimedia asks every client to say who it is (meta.wikimedia.org, User-Agent policy). */
export const COMMONS_USER_AGENT =
  "HighestServiceOps/1.0 (Diesel Motors workshop system, Baku; model pictures picked by staff)";

/** The most photos offered at once. */
export const COMMONS_RESULTS = 12;
/** The width the picked file is downloaded at; Commons rounds it up to its own steps. */
export const COMMONS_WIDTH = 800;
const MAX_BYTES = 8 * 1024 * 1024;
const BITMAPS = new Set(["image/jpeg", "image/png", "image/webp"]);

export interface CommonsPhoto extends PictureCredit {
  /** "File:…", how Commons names the file. */
  title: string;
  /** About 800 px wide, on Wikimedia's own hosts. */
  thumbUrl: string;
  thumbWidth: number;
  thumbHeight: number;
  mimeType: string;
}

export class CommonsError extends Error {}

const imageinfo = "url|extmetadata|size|mime";

/** The search, exactly as plan 04f asks it: files only, 12 at most, each with its details. */
export function commonsSearchUrl(query: string): string {
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: query.trim().slice(0, 100),
    gsrlimit: String(COMMONS_RESULTS),
    prop: "imageinfo",
    iiprop: imageinfo,
    iiurlwidth: String(COMMONS_WIDTH),
  });
  return `${COMMONS_API}?${q}`;
}

/** One file's details, asked again when management picks it. */
export function commonsFileUrl(title: string): string {
  const q = new URLSearchParams({
    action: "query",
    format: "json",
    titles: title,
    prop: "imageinfo",
    iiprop: imageinfo,
    iiurlwidth: String(COMMONS_WIDTH),
  });
  return `${COMMONS_API}?${q}`;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Commons' HTML (Artist is often a link and some words) as plain text. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] === "#") {
        const n =
          code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
      }
      return ENTITIES[code.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim();
}

/** An absolute http(s) link, from Commons' href forms ("//host/…", "/wiki/…", "https://…"). */
export function absoluteLink(href: string | null | undefined): string | null {
  if (!href) return null;
  const raw = href.trim().replace(/&amp;/g, "&");
  const full = raw.startsWith("//")
    ? `https:${raw}`
    : raw.startsWith("/")
      ? `https://commons.wikimedia.org${raw}`
      : raw;
  try {
    const url = new URL(full);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const text = url.toString();
    return text.length <= 1000 ? text : null;
  } catch {
    return null;
  }
}

/** The first link in an HTML fragment, if any. */
export function firstLink(html: string): string | null {
  const m = /<a\b[^>]*\bhref\s*=\s*("([^"]*)"|'([^']*)')/i.exec(html);
  return absoluteLink(m ? (m[2] ?? m[3]) : null);
}

const onWikimedia = (value: string | undefined): value is string => {
  if (!value) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "upload.wikimedia.org" || url.hostname.endsWith(".wikimedia.org"))
    );
  } catch {
    return false;
  }
};

interface RawPage {
  index?: number;
  title?: string;
  imageinfo?: {
    thumburl?: string;
    thumbwidth?: number;
    thumbheight?: number;
    descriptionurl?: string;
    mime?: string;
    extmetadata?: Record<string, { value?: unknown } | undefined>;
  }[];
}

/**
 * One Commons file as a photo that may be offered, or null: a bitmap (JPEG, PNG or WebP)
 * with a free licence, an author and a thumbnail on Wikimedia's hosts. A public-domain file
 * rarely has a licence link, so its file page, which states why it is free, stands in.
 */
export function readCommonsPage(page: RawPage): CommonsPhoto | null {
  const info = page.imageinfo?.[0];
  if (!info || !page.title) return null;
  const mimeType = info.mime ?? "";
  if (!BITMAPS.has(mimeType)) return null;
  const meta = (key: string) => {
    const value = info.extmetadata?.[key]?.value;
    return typeof value === "string" ? value : "";
  };
  const licence = plainText(meta("LicenseShortName"));
  if (!isFreeLicence(licence)) return null;
  const artist = meta("Artist");
  const author = plainText(artist).slice(0, 300).trim();
  if (!author) return null;
  const sourceUrl = absoluteLink(info.descriptionurl);
  if (!sourceUrl || new URL(sourceUrl).hostname !== "commons.wikimedia.org") return null;
  const publicDomain = /^public domain$/i.test(licence);
  const licenceUrl =
    absoluteLink(plainText(meta("LicenseUrl"))) ?? (publicDomain ? sourceUrl : null);
  if (!licenceUrl) return null;
  if (!onWikimedia(info.thumburl)) return null;
  return {
    title: page.title,
    thumbUrl: info.thumburl,
    thumbWidth: info.thumbwidth ?? COMMONS_WIDTH,
    thumbHeight: info.thumbheight ?? 0,
    mimeType,
    author,
    authorUrl: firstLink(artist),
    licence,
    licenceUrl,
    sourceUrl,
  };
}

/** A search's (or a file's) answer: the photos that may be offered, in Commons' own order. */
export function readCommonsAnswer(body: unknown): CommonsPhoto[] {
  const pages = (body as { query?: { pages?: Record<string, RawPage> | RawPage[] } })?.query?.pages;
  if (!pages) return [];
  return Object.values(pages)
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map(readCommonsPage)
    .filter((p): p is CommonsPhoto => p !== null)
    .slice(0, COMMONS_RESULTS);
}

export interface CommonsClient {
  search(query: string, signal?: AbortSignal): Promise<CommonsPhoto[]>;
  /** One file, asked again by its title; null when it is gone or no longer free. */
  file(title: string, signal?: AbortSignal): Promise<CommonsPhoto | null>;
  download(
    photo: CommonsPhoto,
    signal?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; mimeType: string }>;
}

const timeout = (ms: number, signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

export function commonsApi(
  fetchImpl: typeof fetch = fetch,
  userAgent: string = COMMONS_USER_AGENT,
): CommonsClient {
  const headers = { "User-Agent": userAgent, "Api-User-Agent": userAgent };
  const ask = async (url: string, signal?: AbortSignal) => {
    const res = await fetchImpl(url, { headers, signal: timeout(8000, signal) });
    if (!res.ok) throw new CommonsError(`Commons answered ${res.status}`);
    const body: unknown = await res.json();
    if ((body as { error?: unknown })?.error) throw new CommonsError("Commons refused the query");
    return readCommonsAnswer(body);
  };
  return {
    search: (query, signal) => ask(commonsSearchUrl(query), signal),
    async file(title, signal) {
      if (!/^File:[^|#<>[\]{}]{1,240}$/.test(title)) return null;
      const [photo] = await ask(commonsFileUrl(title), signal);
      return photo?.title === title ? photo : null;
    },
    async download(photo, signal) {
      if (!onWikimedia(photo.thumbUrl)) throw new CommonsError("Not a Wikimedia link");
      const res = await fetchImpl(photo.thumbUrl, { headers, signal: timeout(20000, signal) });
      if (!res.ok) throw new CommonsError(`Commons answered ${res.status} for the file`);
      if (!onWikimedia(res.url || photo.thumbUrl)) throw new CommonsError("Left Wikimedia's hosts");
      const declared = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
      const mimeType = BITMAPS.has(declared) ? declared : photo.mimeType;
      if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) {
        throw new CommonsError("The file is too large");
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_BYTES) throw new CommonsError("The file is too large");
      try {
        checkFile(bytes, mimeType);
      } catch (e) {
        if (e instanceof FileRejectedError) throw new CommonsError(e.message);
        throw e;
      }
      return { bytes, mimeType };
    },
  };
}

// --- The fixed fake (COMMONS_SEARCH=fake), for e2e: no call leaves the server ------------

/** A 4×3 PNG, so the picked "photo" decodes in the browser. */
const FAKE_PNG = Uint8Array.from(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGOwylsKRww4OQArlA+dmX9VwgAAAABJRU5ErkJggg==",
    "base64",
  ),
);
const FAKE_THUMB = `data:image/png;base64,${Buffer.from(FAKE_PNG).toString("base64")}`;

const fakePage = (
  index: number,
  name: string,
  mime: string,
  licence: string,
  artist: string,
  licenceUrl?: string,
): RawPage => ({
  index,
  title: `File:${name}`,
  imageinfo: [
    {
      thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/f/fa/${encodeURIComponent(name)}/800px-${encodeURIComponent(name)}`,
      thumbwidth: 800,
      thumbheight: 533,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name.replace(/ /g, "_"))}`,
      mime,
      extmetadata: {
        LicenseShortName: { value: licence },
        Artist: { value: artist },
        ...(licenceUrl ? { LicenseUrl: { value: licenceUrl } } : {}),
      },
    },
  ],
});

/**
 * A fixed answer in Commons' own shape, read by the real mapping: three photos are offered
 * (CC BY-SA, CC0, public domain); a non-commercial photo and a drawing are left out.
 */
export const FAKE_COMMONS_ANSWER = {
  batchcomplete: "",
  query: {
    pages: {
      "-1": fakePage(
        1,
        "Test truck in Baku.jpg",
        "image/jpeg",
        "CC BY-SA 4.0",
        '<a href="//commons.wikimedia.org/wiki/User:Test_Fotoqraf" title="User:Test Fotoqraf">Test Fotoqraf</a>',
        "https://creativecommons.org/licenses/by-sa/4.0",
      ),
      "-2": fakePage(
        2,
        "Test truck, not for sale.jpg",
        "image/jpeg",
        "CC BY-NC 2.0",
        "Somebody",
        "https://creativecommons.org/licenses/by-nc/2.0",
      ),
      "-3": fakePage(
        3,
        "Test truck front.png",
        "image/png",
        "CC0",
        "Test Müəllif",
        "http://creativecommons.org/publicdomain/zero/1.0/deed.en",
      ),
      "-4": fakePage(4, "Test truck drawing.svg", "image/svg+xml", "CC0", "Drawer"),
      "-5": fakePage(5, "Test truck archive.jpg", "image/jpeg", "Public domain", "Unknown author"),
    },
  },
};

export function fakeCommons(): CommonsClient {
  const photos = () =>
    readCommonsAnswer(FAKE_COMMONS_ANSWER).map((p) => ({ ...p, thumbUrl: FAKE_THUMB }));
  return {
    search: async () => photos(),
    file: async (title) => photos().find((p) => p.title === title) ?? null,
    download: async () => ({ bytes: FAKE_PNG, mimeType: "image/png" }),
  };
}

/** Commons as the server is set up: COMMONS_SEARCH=fake (e2e) or off; live otherwise. */
export function commonsClient(env: Record<string, string | undefined> = process.env) {
  if (env.COMMONS_SEARCH === "off") return null;
  if (env.COMMONS_SEARCH === "fake") return fakeCommons();
  return commonsApi(fetch, env.COMMONS_USER_AGENT?.trim() || COMMONS_USER_AGENT);
}
