// Plan 04f, P2: the Wikimedia Commons search mapping, on answers shaped as Commons sent them
// live on 2026-12-06 (Isuzu NQR, Fuso Canter, Atego, Axor, Mighty, County): the licence
// filter, the credit fields, the order. fetch is a fake; no call leaves the test.
import { describe, expect, it } from "vitest";
import {
  absoluteLink,
  COMMONS_USER_AGENT,
  commonsApi,
  commonsClient,
  commonsFileUrl,
  commonsSearchUrl,
  CommonsError,
  fakeCommons,
  firstLink,
  plainText,
  readCommonsAnswer,
} from "./commons";
import { creditProblem, isFreeLicence } from "./credit";

const page = (
  index: number,
  file: string,
  meta: Record<string, string>,
  mime = "image/jpeg",
  thumburl = `https://thumb.wikimedia.org/wikipedia/commons/thumb/c/ce/${encodeURIComponent(file)}/960px-${encodeURIComponent(file)}`,
) => ({
  pageid: 1000 + index,
  ns: 6,
  title: `File:${file}`,
  index,
  imagerepository: "local",
  imageinfo: [
    {
      size: 808831,
      width: 2771,
      height: 1772,
      thumburl,
      thumbwidth: 800,
      thumbheight: 512,
      url: `https://upload.wikimedia.org/wikipedia/commons/c/ce/${encodeURIComponent(file)}`,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, "_"))}`,
      mime,
      extmetadata: Object.fromEntries(
        Object.entries(meta).map(([k, value]) => [k, { value, source: "commons-desc-page" }]),
      ),
    },
  ],
});

// As Commons answered "Isuzu NQR" and "Mercedes-Benz Axor" (trimmed), plus the cases the
// filter must drop. The pages object is keyed by page id, not in Commons' order.
const ANSWER = {
  batchcomplete: "",
  continue: { gsroffset: 12, continue: "gsroffset||" },
  query: {
    pages: {
      "57483612": page(3, "Groot Brak Busdienste Isuzu NQR 500 bus (24357180393).jpg", {
        Artist:
          '<a rel="nofollow" class="external text" href="https://www.flickr.com/people/46185203@N05">Bob Adams</a> from Amanzimtoti, South Africa',
        LicenseShortName: "CC BY-SA 2.0",
        LicenseUrl: "https://creativecommons.org/licenses/by-sa/2.0",
      }),
      "100": page(1, "Nairobi Isuzu NQR, River Road, 2025 (01).jpg", {
        Artist:
          '<a href="//commons.wikimedia.org/wiki/User:Bahnfrend" title="User:Bahnfrend">Bahnfrend</a>',
        LicenseShortName: "CC BY-SA 4.0",
        LicenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
      }),
      "101": page(2, "Mercedes-Benz Axor trucks in Baghdad.jpg", {
        Artist: "Mark Burrell, U.S. Air Force",
        LicenseShortName: "Public domain",
      }),
      "102": page(4, "Mercedes-Benz Axor based cement mixer truck.JPG", {
        Artist: '<a href="/wiki/User:High_Contrast" title="User:High Contrast">High Contrast</a>',
        LicenseShortName: "CC BY 3.0 de",
        LicenseUrl: "https://creativecommons.org/licenses/by/3.0/de/deed.en",
      }),
      "103": page(
        5,
        "Mitsubishi Fuso Canter Guts front.png",
        {
          Artist: "ITakePhotosOfCars",
          LicenseShortName: "CC0",
          LicenseUrl: "http://creativecommons.org/publicdomain/zero/1.0/deed.en",
        },
        "image/png",
      ),
      // Dropped: not one of the four licences, non-commercial, no-derivatives, no link for a
      // CC licence, no author, a drawing, a TIFF, a thumbnail off Wikimedia.
      "200": page(6, "6th Gen 2000s Mitsubishi Fuso Canter Philippines.jpg", {
        Artist: "Chaz Mikhael",
        LicenseShortName: "Copyrighted free use",
      }),
      "201": page(7, "NC truck.jpg", {
        Artist: "A",
        LicenseShortName: "CC BY-NC-SA 2.0",
        LicenseUrl: "https://creativecommons.org/licenses/by-nc-sa/2.0",
      }),
      "202": page(8, "ND truck.jpg", {
        Artist: "B",
        LicenseShortName: "CC BY-ND 4.0",
        LicenseUrl: "https://creativecommons.org/licenses/by-nd/4.0",
      }),
      "203": page(9, "No link.jpg", { Artist: "C", LicenseShortName: "CC BY-SA 4.0" }),
      "204": page(10, "No author.jpg", {
        Artist: "<span> </span>",
        LicenseShortName: "CC BY 4.0",
        LicenseUrl: "https://creativecommons.org/licenses/by/4.0",
      }),
      "205": page(
        11,
        "Logo.svg",
        { Artist: "D", LicenseShortName: "CC0", LicenseUrl: "https://x.org" },
        "image/svg+xml",
      ),
      "206": page(
        12,
        "Scan.tif",
        { Artist: "E", LicenseShortName: "CC0", LicenseUrl: "https://x.org" },
        "image/tiff",
      ),
      "207": page(
        13,
        "Elsewhere.jpg",
        { Artist: "F", LicenseShortName: "CC0", LicenseUrl: "https://x.org" },
        "image/jpeg",
        "https://evil.example/elsewhere.jpg",
      ),
    },
  },
};

describe("the Commons search mapping", () => {
  const photos = readCommonsAnswer(ANSWER);

  it("keeps free bitmaps with an author, in Commons' order", () => {
    expect(photos.map((p) => p.title)).toEqual([
      "File:Nairobi Isuzu NQR, River Road, 2025 (01).jpg",
      "File:Mercedes-Benz Axor trucks in Baghdad.jpg",
      "File:Groot Brak Busdienste Isuzu NQR 500 bus (24357180393).jpg",
      "File:Mercedes-Benz Axor based cement mixer truck.JPG",
      "File:Mitsubishi Fuso Canter Guts front.png",
    ]);
  });

  it("the credit: the author as plain text with their link, the licence and its link, the file page", () => {
    expect(photos[0]).toMatchObject({
      author: "Bahnfrend",
      authorUrl: "https://commons.wikimedia.org/wiki/User:Bahnfrend",
      licence: "CC BY-SA 4.0",
      licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0",
      sourceUrl:
        "https://commons.wikimedia.org/wiki/File:Nairobi_Isuzu_NQR%2C_River_Road%2C_2025_(01).jpg",
      mimeType: "image/jpeg",
      thumbWidth: 800,
    });
    expect(photos[2]).toMatchObject({
      author: "Bob Adams from Amanzimtoti, South Africa",
      authorUrl: "https://www.flickr.com/people/46185203@N05",
    });
    expect(photos[3]!.authorUrl).toBe("https://commons.wikimedia.org/wiki/User:High_Contrast");
    expect(photos[4]).toMatchObject({ licence: "CC0", mimeType: "image/png" });
  });

  it("a public-domain file without a licence link takes its file page, which says why", () => {
    expect(photos[1]).toMatchObject({
      author: "Mark Burrell, U.S. Air Force",
      authorUrl: null,
      licence: "Public domain",
      licenceUrl: photos[1]!.sourceUrl,
    });
  });

  it("every photo offered carries a credit the database accepts", () => {
    for (const p of photos) expect(creditProblem(p), p.title).toBeNull();
  });

  it("knows the free licences, and only those", () => {
    for (const name of [
      "CC0",
      "CC0 1.0",
      "Public domain",
      "CC BY 2.0",
      "CC BY-SA 4.0",
      "CC BY 3.0 de",
      "cc by-sa 2.5 es",
    ]) {
      expect(isFreeLicence(name), name).toBe(true);
    }
    for (const name of [
      "CC BY-NC 2.0",
      "CC BY-ND 4.0",
      "CC BY-NC-SA 3.0",
      "Copyrighted free use",
      "GFDL",
      "",
      "All rights reserved",
    ]) {
      expect(isFreeLicence(name), name).toBe(false);
    }
  });

  it("an empty or broken answer offers nothing", () => {
    expect(readCommonsAnswer({ batchcomplete: "" })).toEqual([]);
    expect(readCommonsAnswer(null)).toEqual([]);
  });
});

describe("HTML from Commons", () => {
  it("becomes plain text, entities decoded", () => {
    expect(plainText('<a href="x">Jürgen &amp; Ölmez</a> , <i>Berlin</i>&#160;2020')).toBe(
      "Jürgen & Ölmez, Berlin 2020",
    );
    expect(plainText("&lt;script&gt;")).toBe("<script>");
  });

  it("links are made absolute; anything but http(s) is dropped", () => {
    expect(absoluteLink("//commons.wikimedia.org/wiki/User:X")).toBe(
      "https://commons.wikimedia.org/wiki/User:X",
    );
    expect(absoluteLink("/wiki/User:X")).toBe("https://commons.wikimedia.org/wiki/User:X");
    expect(absoluteLink("javascript:alert(1)")).toBeNull();
    expect(firstLink("no link")).toBeNull();
    expect(firstLink("<a class='x' href='https://a.example/p?a=1&amp;b=2'>A</a>")).toBe(
      "https://a.example/p?a=1&b=2",
    );
  });
});

describe("asking Commons", () => {
  it("searches as plan 04f says, with a descriptive User-Agent", async () => {
    const calls: { url: string; agent: string | null }[] = [];
    const api = commonsApi(async (input, init) => {
      calls.push({ url: String(input), agent: new Headers(init?.headers).get("user-agent") });
      return Response.json(ANSWER);
    });
    expect(await api.search("Isuzu NQR")).toHaveLength(5);
    expect(calls[0]!.agent).toBe(COMMONS_USER_AGENT);
    const url = new URL(calls[0]!.url);
    expect(`${url.origin}${url.pathname}`).toBe("https://commons.wikimedia.org/w/api.php");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      action: "query",
      format: "json",
      generator: "search",
      gsrnamespace: "6",
      gsrsearch: "Isuzu NQR",
      gsrlimit: "12",
      prop: "imageinfo",
      iiprop: "url|extmetadata|size|mime",
      iiurlwidth: "800",
    });
    expect(commonsSearchUrl("x".repeat(300))).toContain(`gsrsearch=${"x".repeat(100)}&`);
  });

  it("asks again about a picked file by its title, and accepts only that file", async () => {
    const one = { query: { pages: { "100": ANSWER.query.pages["100"] } } };
    const api = commonsApi(async () => Response.json(one));
    const title = "File:Nairobi Isuzu NQR, River Road, 2025 (01).jpg";
    expect((await api.file(title))?.author).toBe("Bahnfrend");
    expect(await api.file("File:Another.jpg")).toBeNull();
    expect(await api.file("Not a file")).toBeNull();
    expect(new URL(commonsFileUrl(title)).searchParams.get("titles")).toBe(title);
  });

  it("downloads only from Wikimedia's hosts, and only a picture", async () => {
    const [photo] = readCommonsAnswer(ANSWER);
    const png = fakeCommons();
    const { bytes } = await png.download(photo!);
    const ok = commonsApi(
      async () => new Response(Buffer.from(bytes), { headers: { "content-type": "image/png" } }),
    );
    expect((await ok.download({ ...photo!, mimeType: "image/png" })).mimeType).toBe("image/png");
    await expect(
      ok.download({ ...photo!, thumbUrl: "https://evil.example/x.jpg" }),
    ).rejects.toThrow(CommonsError);
    const html = commonsApi(
      async () => new Response("<html>", { headers: { "content-type": "text/html" } }),
    );
    await expect(html.download(photo!)).rejects.toThrow(CommonsError);
    const down = commonsApi(async () => new Response(null, { status: 503 }));
    await expect(down.search("x")).rejects.toThrow(CommonsError);
  });

  it("the fake (COMMONS_SEARCH=fake) answers through the same mapping, offline", async () => {
    const fake = commonsClient({ COMMONS_SEARCH: "fake" })!;
    const photos = await fake.search("anything");
    expect(photos.map((p) => p.licence)).toEqual(["CC BY-SA 4.0", "CC0", "Public domain"]);
    expect(photos.every((p) => p.thumbUrl.startsWith("data:image/png;base64,"))).toBe(true);
    expect(await fake.file(photos[0]!.title)).toEqual(photos[0]);
    expect((await fake.download(photos[0]!)).mimeType).toBe("image/png");
    expect(commonsClient({ COMMONS_SEARCH: "off" })).toBeNull();
  });
});
