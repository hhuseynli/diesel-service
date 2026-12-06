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
