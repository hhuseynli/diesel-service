# Plan 04f: Vehicle pictures from several providers

Status: ACCEPTED 2026-12-06. The user asked for several APIs with high limits; Claude decided the rest, as Aykhan asked.
Branch `m4d-foreman-day`. Builds on plan 04e (V2: the picture chain).

Sources:
- the user: "let's use multiple apis then, with high limits";
- plan 04e and its as-built section;
- PRODUCT.md "Fleet and volume";
- what each provider was checked to offer (2026-12-06, below).

## What the providers offer

| Provider | Covers | Limits | Licence |
| --- | --- | --- | --- |
| The workshop's own pictures (04e) | anything management uploads | none | the workshop's |
| **Wikimedia Commons** (free, no key) | Real photos of the trucks the others lack: Isuzu NQR and Elf (the N-series), Fuso Canter, Mercedes-Benz Atego and Axor, Hyundai Mighty and County. Street photos, mixed styles and bodies. | High; a descriptive User-Agent is required. | Per file: CC0, public domain, CC BY, CC BY-SA. Attribution (author, licence, link) is required; storing a copy is allowed. |
| **Vehicle Imagery** (`api.vehicleimagery.com`, header `x-api-key`) | Studio renders; brands include Isuzu, Mitsubishi, Hyundai and Mercedes-Benz. Truck models are not named anywhere and must be tested. | The paid "Basic" plan says "unlimited requests"; prices are quoted individually; the trial is licensed for evaluation only. | Caching and storing delivered images is expected use while subscribed; stored copies must be deleted when the subscription ends; no attribution. The image endpoint returns JSON with a signed `image_url` valid for 7 days. |
| **CarImagesAPI** (04e) | Cars and vans, and the Mighty. | Free plan: 5,000 a month, watermarked. Pro: 25,000. Business: unlimited (about $124 a month billed yearly). | No attribution; delete cached images at the end. |

## Decisions

| # | Decision |
| --- | --- |
| M1 | **The chain** (04e V2, extended): own picture → **Vehicle Imagery** (when `VEHICLEIMAGERY_API_KEY` is set) → **CarImagesAPI** (when `CARIMAGES_API_KEY` is set; cars, vans and the Mighty, as `lib/vehicles/models.ts` says) → logo → icon. Every provider sits behind the same interface with a fake for tests. A provider that fails or times out (3 s) passes to the next. |
| M2 | **Wikimedia Commons is a picker, not part of the chain.** On "Model şəkilləri", management searches Commons for a make and model, sees up to 12 photos with their author and licence, and picks one. The server downloads that file at about 800 px wide and stores it as the model's own picture, with its credit: author, licence name and link, source page. Only CC0, public domain, CC BY and CC BY-SA files are offered; non-commercial and no-derivatives licences are left out. A machine never picks a photo by itself: a wrong body (a mixer, a garbage truck) is a person's call. |
| M3 | **Credits are shown** wherever a Commons picture is shown large: under the panel's picture ("Foto: author · CC BY-SA 4.0 · Wikimedia Commons", linked), and on "Model şəkilləri". Cards are too small to carry a credit; the panel shows it one tap away. |
| M4 | **High limits, kept in check:** each external provider has an optional monthly cap from the environment (`CARIMAGES_MONTHLY_CAP`, `VEHICLEIMAGERY_MONTHLY_CAP`), counted per calendar month in the database. A provider at its cap is skipped until the month turns. Answers are still cached until the end of the UTC day, so calls stay at about one per model per day. |
| M5 | **Where provider images are kept:** CarImagesAPI keeps its CDN link (nothing stored, as in 04e). Vehicle Imagery's signed link expires after 7 days, and its licence expects us to store the image, so its images are stored in a **disk cache outside the business records** (`var/cache/vehicle-images`). This is a cache, not an attachment: it may be cleared, as the licence requires when a subscription ends. Commons pictures picked by management are business records (attachments) with their credit. |

## Tables

| Change | Rules |
| --- | --- |
| `vehicle_model_images` gains `source` (UPLOAD, WIKIMEDIA), `credit_author`, `credit_licence`, `credit_licence_url`, `credit_source_url` | New migration (add columns). A Commons picture carries all four credit fields; an upload carries none. The existing guards apply. |
| `provider_calls` (provider, month, count) | One row per provider and month, incremented atomically. Grants and triggers as usual; no deletes. |

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck`, `pnpm db:check` | clean |
| P2 | `pnpm test` | the chain order and the fall-through; Vehicle Imagery's answer mapping (200 with `image_url`, 404 model not found, 401/403); the Commons search mapping (licence filter, credit fields); the monthly cap |
| P3 | `pnpm test:db` | credits are stored with Commons pictures and required for them; the monthly counters; grants and triggers |
| P4 | `pnpm test:e2e` | management picks a Commons photo (from a fake search) and the card and panel show it with its credit |

## For the owner

- **Vehicle Imagery:** start the free trial (7–14 days, no card) and test it on the fleet's trucks. Ask for a quote for "Basic, unlimited" if it covers them.
- **CarImagesAPI:** Business (unlimited) or Pro (25,000 a month) for production, without the watermark.
- **Wikimedia Commons:** free. Management picks one photo per truck model once.
- **Every cached provider image** must be cleared when its subscription ends; the disk cache makes that a single folder.

## 04f as built (decisions Claude made inside M1–M5)

- **Where it lives:** the chain stays in `lib/vehicles/images.ts`. Around it:
  - Vehicle Imagery in `vehicle-imagery.ts`;
  - the disk cache in `image-cache.ts`;
  - the monthly counters in `provider-calls.ts`;
  - Commons in `commons.ts`;
  - the credit's type and checks in `credit.ts`, which has no imports so the panel can use it too.

  `image-service.ts` wires them from the environment.
- **Vehicle Imagery (from its public OpenAPI spec 1.2.0; no key, so no live call):**
  - It is asked with `GET /api/{brand}/{model}/image?format=webp&width=…&year=…` ("One image per model"). That endpoint picks the newest year, the most common body, the base trim and `front_left` itself, so no variant or trim is needed. `/api/search` is not used.
  - The answer is an array. The first `image_url` on `https://*.vehicleimagery.com` is the picture; a link anywhere else is refused.
  - `errornotes` (Y01: the nearest year was used) are kept, but never refuse a picture.
  - A 404 `model_not_found` gets one more call only when one of its `alternatives` is the same name spelt differently: case, spaces, underscores, hyphens and dots ("Transit Custom" and "Transit_Custom"). That call is counted too. A near name ("Ranger" for "Ranger Raptor") is never taken: a machine does not guess a vehicle.
  - The other answers:
    - 403 (not in the plan) is "none" until the end of the UTC day;
    - 401 (the key) and other errors are failures, asked again in 5 minutes;
    - 503 and 429 wait for their `Retry-After`.
  - It is asked about every make and model, trucks included, under the canonical name ("HD78" is asked as the Mighty). Its truck coverage is unknown, so nothing is ruled out. CarImagesAPI's rules (cars, vans and the Mighty) are unchanged.
- **One 3-second deadline covers the whole Vehicle Imagery step**, the API call and the download together; on failure the chain passes to CarImagesAPI. The signed link is remembered until the end of the UTC day, so a failed download is tried again from the same link without a new call. The CDN's first production of a picture "usually takes a few seconds".
- **The disk cache (M5):**
  - It lives in `var/cache/vehicle-images`, which is git-ignored like `var/files`. `VEHICLE_IMAGE_CACHE_DIR` moves it.
  - Each file is named by the SHA-256 of the model, year and width. Its type is read from its first bytes and checked like an upload. It is written to a temporary file, then renamed.
  - The cache is read before any call is made. A picture older than **30 days** is asked for again.
  - `/vehicle-image` sends a cached picture itself (200, `private, max-age=300`, `X-Vehicle-Image: stored`) instead of redirecting.
  - The folder can always be cleared.
- **Counting (M4):**
  - **What counts:** every request to a keyed endpoint: CarImagesAPI's `/image` and each Vehicle Imagery API call. CarImagesAPI's keyless `/brand-logo` and the CDN downloads (signed links) do not.
  - **How:** one `INSERT … ON CONFLICT DO UPDATE … WHERE count < cap RETURNING` statement. It runs in its own short transaction, as the signed-in user whose screen asked for the picture (reason `audit.providerCall`).
  - **The month** is the UTC calendar month.
  - **`*_MONTHLY_CAP`** is a whole number; spaces and underscores are allowed. `0` turns the provider off. A missing or non-numeric value means no cap, but calls are still counted.
  - **At the cap,** the provider is skipped until the end of the UTC day. A month always turns at a UTC midnight.
  - **If the counter cannot be written,** the provider is skipped for 5 minutes. No call is ever made uncounted.
- **`provider_calls` (0043, 0044):**
  - **Columns:** `(provider, month, count)`, keyed by provider and month, with `created_*`.
  - **Checks:** the provider is upper case, the month is a first day, and the count is at least 1.
  - **The guard:**
    - a row starts at 1 in the current month;
    - an update adds exactly one;
    - a past month is closed to the app;
    - the migration role may load a month.
  - **Grants and triggers:** SELECT, INSERT and UPDATE, with `stamp_created`, `forbid_delete` and `forbid_truncate`.
  - **Not audited,** like `document_counters`. `tests/db/catalog.db.test.ts` lists both as counters.
- **Credits (0043, 0045, 0046):**
  - **Columns:** `source` (UPLOAD or WIKIMEDIA) and the four credit columns, plus **`credit_author_url`**. That is the link in the file's `Artist`, kept as asked. It is not required, since many authors have none.
  - **The check** `vehicle_model_images_credit`:
    - a WIKIMEDIA picture has an author (1–300 characters), a licence (1–60), an http(s) licence link, and a file page on `https://commons.wikimedia.org/`;
    - an UPLOAD has no credit at all.
  - **Why three migrations:**
    - 0043's check could not be used: PostgreSQL's regular expressions allow at most 255 repetitions, and the dots lost their escapes on the way through drizzle.
    - 0045 replaced it.
    - 0046 wrapped it in `coalesce(…, false)`, because a check that comes out NULL (a missing credit) passes.
  - **In lib:** `lib/vehicles/credit.ts` (`creditProblem`) checks the same, and that the licence is free.
  - **No changes later:** the 0042 guard already refuses any change to a credit.
- **Which Commons files are offered:**
  - Only JPEG, PNG and WebP. SVG, TIFF and GIF are left out.
  - Only CC0, Public domain, CC BY x or CC BY-SA x in `LicenseShortName`, ported ones included ("CC BY 3.0 de"). NC, ND, "Copyrighted free use" and unknown licences are left out.
  - The file must have an author (`Artist` as plain text, entities decoded) and a thumbnail on `*.wikimedia.org`.
  - **Licence links:**
    - A public-domain file rarely has a `LicenseUrl`. Its file page, which states why it is free, stands in.
    - A CC file without a link is left out.
  - The files come in Commons' own order (`index`).
- **Picking:**
  - The form sends only the file's title.
  - The server checks the permission first. Then it asks Commons about that title again (`titles=`) for the licence, credit and thumbnail.
  - It downloads the thumbnail: at most 8 MB and 20 s (the search waits up to 8 s). The type is checked from the bytes.
  - Then one transaction stores the attachment (`storeAttachment`) and the picture (`setModelImage` with the credit). No transaction waits on the network.
  - For 800 px, Commons serves its 960 px thumbnail.
- **The User-Agent** is `HighestServiceOps/1.0 (Diesel Motors workshop system, Baku; model pictures picked by staff)`. `COMMONS_USER_AGENT` replaces it. Wikimedia's policy asks for a contact address, which should be added in production.
- **On "Model şəkilləri":**
  - "Wikimedia-da axtar" is on each model without a picture and on each picture in use. It opens `?wm&wmm&wmf&wmt#wikimedia`, and the search runs when the page is drawn.
  - The search words start as "make model" and can be changed (for example to "Fuso Canter"). The pick always goes to the model and years the search was opened for.
  - A Commons picture in use shows three links: the author (when the file names a page), the licence, and "Wikimedia Commons" (to the file). After them: "Wikimedia Commons-dan seçilib · who · date".
- **Where the credit shows (M3):**
  - under the panel's picture: one line, one link to the file's page, 44 px tall, ellipsis when long;
  - under the large picture on "Bu maşındır?" (VIN check), which M3's "wherever a Commons picture is shown large" covers.

  `JobPanel.pictureCredit` is optional and set only when there is no intake photo. It is found the way the chain finds the picture: under the written model, then the canonical one.
- **Fakes:**
  - `COMMONS_SEARCH=fake` gives a fixed answer in Commons' own shape, read by the real mapping. It offers three of its five files: an NC photo and a drawing are left out. Its thumbnails are data-URL PNGs, and its download is a built-in PNG.
  - `COMMONS_SEARCH=off` hides the search.
  - `playwright.config.ts` adds `VEHICLEIMAGERY_API_KEY=""` and `COMMONS_SEARCH=fake`.
- **Tests:**
  - P2: `lib/vehicles/images.test.ts`, `vehicle-imagery.test.ts`, `commons.test.ts` and `image-cache.test.ts`.
  - P3: `tests/db/pictures-multi.db.test.ts`, plus `provider_calls` in the catalog and the immutability fixture.
  - P4: `e2e/office-commons-pictures.spec.ts`.

### Live checks (2026-12-06)

Vehicle Imagery: only the public OpenAPI spec (1.2.0) was read. Commons: the plan's search for six of the fleet's models; each query returned 12 files.

| Query | Offered | Licences |
| --- | --- | --- |
| Isuzu NQR | 12 | CC BY-SA 4.0 ×9, CC BY-SA 3.0, CC BY 4.0, CC BY-SA 2.0 |
| Mitsubishi Fuso Canter | 11 | CC BY-SA 4.0 ×8, CC0, CC BY 2.0, Public domain; one "Copyrighted free use" left out |
| Mercedes-Benz Atego | 12 | CC BY-SA 4.0 ×9, CC0, CC BY 3.0 de, CC BY-SA 3.0 |
| Mercedes-Benz Axor | 12 | CC BY-SA 4.0 ×6, CC0, CC BY 3.0 de, CC BY-SA 2.0 de, Public domain, CC BY 2.0, CC BY-SA 2.0 |
| Hyundai Mighty | 12 | CC0 ×5, CC BY-SA 4.0 ×5, CC BY-SA 3.0, CC BY 2.0 |
| Hyundai County | 12 | CC BY-SA 4.0 ×12 |

- **Mixed bodies, as M2 expected:** cement mixers, a garbage truck, buses, a dashboard.
- **Hosts:** thumbnails come from `thumb.wikimedia.org`, and some from `upload.wikimedia.org`.
- **Authors:** `Artist` is often a link to a user page or a Flickr page, with words around it.
- **One pick, tried once (Nairobi Isuzu NQR):** its details came back by title, and its 800 px thumbnail downloaded as a 226 KB JPEG.
