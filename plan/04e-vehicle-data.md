# Plan 04e: VIN decoding and vehicle pictures

Status: ACCEPTED 2026-12-06, revised the same day: the user wants trucks first and better providers than the first two. Claude decided the rest, as Aykhan asked.
Branch `m4d-foreman-day`, after phase W4–W5 of plan 04d.

Sources:
- the user: "use carimagesapi.com … and vpic.nhtsa.dot.gov for VIN decoding; by doing this we reduce text on screens";
- intent 01 ("the system decodes make, model, year and engine from the VIN where possible"; "VIN decoding must be tested on 20 to 30 real VINs from the business's records before a decoding service is chosen");
- spec 01 §3.2; plan 04 B3 (decoder interface, "unknown" until a provider is chosen); RISKS R19;
- the providers' documentation: carimagesapi.com /docs, /pricing, /terms (read 2026-12-06), and the vPIC API.

## What the providers do (checked 2026-12-06 with the user's key)

- **vPIC** (`/api/vehicles/DecodeVinValues/{vin}?format=json`, no key):
  - It decodes US-market vehicles in full.
  - For European VINs it usually returns the manufacturer from the WMI, and often no model or year.
  - It reports check-digit problems, which European VINs often have because the check digit is not used there.
- **CarImagesAPI:**
  - `GET /image?make&model&year&type=car&width&key` answers with a **302 to a CDN picture** when it has the vehicle. When it does not, it answers **200 with a generic placeholder** (heavy trucks: Actros, MAN TGX and DAF XF all gave 200).
  - Covered: Hyundai Tucson, Toyota Land Cruiser, Ford Transit, Mercedes-Benz Sprinter, Lada Niva.
  - The free plan is watermarked, gives 5,000 images a month and allows 60 a minute.
  - The terms forbid exposing the key publicly.
  - On termination, cached or stored images must be removed.
  - No attribution is required.

## Decisions

| # | Decision |
| --- | --- |
| V1 | **VIN decoding: a chain of providers behind one interface.** Vincario (ex vindecoder.eu; the only self-serve decoder with published European truck decodes, including the engine code) runs when `VINCARIO_API_KEY` and `VINCARIO_SECRET` are set. vPIC runs otherwise, and as a fallback for North-American VINs (WMI starting 1–5). A VIN is never refused or flagged for its check digit, which European VINs often fail. At intake the new-vehicle form is prefilled with whatever was decoded (make, model, year, engine code, displacement, fuel, body, axles), each field marked "VIN-dən" and editable; nothing is saved until the foreman confirms. Each decode is stored once per VIN and provider in `vin_decodes` (raw response; R19). The call times out after 3 s, and a failure leaves the form as today. |
| V2 | **Pictures: a chain, trucks first.** (1) **The workshop's own picture of the model**: management uploads one picture per make and model (optionally a year range) on a new office screen; it is stored as an attachment like the intake photos. This is free and licence-safe, and is the only certain source for heavy trucks today. (2) **CarImagesAPI** for cars and vans: a 302 to its CDN is a picture, a 200 placeholder is "none". (3) **The make's logo** (CarImagesAPI's `/brand-logo`, which needs no key). (4) **A truck or car icon.** The tablet only ever calls our own signed-in route `/vehicle-image`; keys stay on the server; external answers are cached until the end of the UTC day; no external image is stored. |
| V3 | **Pictures replace text where they identify the car:** a small picture before the plate on board cards (make and model leave the card but stay in its accessible name), the panel header when there is no intake photo yet (the real intake photo always wins), bay tiles, and intake's "Bu maşındır?" step. |
| V4 | **Tests never call the providers.** Each provider sits behind an interface with a fake. The e2e server runs with empty keys and the decoder set to a fixed fake. |
| V5 | **Later providers plug into the chains without rework:** Vehicle Imagery (claims trucks, free trial) once tested; a truck-picture set bought under a licence that allows this use; TecDoc or DAT for parts-grade decoding in the warehouse milestone. |

## Tables

| Table | Columns | Rules |
| --- | --- | --- |
| `vehicle_model_images` | make, model, year_from, year_to (null = any), attachment_id, is_active | Written by MANAGEMENT/OWNER only; never deleted (made inactive); one active picture per make, model and year range. Standard triggers and grants. |

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck` | clean |
| P2 | `pnpm test` | the vPIC response mapping (full, make-only, errors); the image answer mapping (302, 200 placeholder, timeout); the day-long cache |
| P3 | `pnpm test:db` | a decode is stored once per VIN and provider and never overwrites a vehicle; model pictures are management-only, never deleted, one active per make, model and years; grants and triggers (catalog) |
| P4 | `pnpm test:e2e` | a new VIN prefilled by the fake decoder and confirmed; management uploads a truck model picture and the card shows it; a car without any picture shows the logo or icon |

## 04e as built (decisions Claude made inside V1–V5)

- **Where it lives:** plan 04's B3 interface was never written (intake stayed manual, C7), so the decoder interface is new, in `lib/vehicles/decode.ts` (`VinDecoder`: `provider`, `fetchRaw`, `map`). Storage is `lib/vehicles/decodes.ts`, the picture chain `lib/vehicles/images.ts` (pure) with `image-service.ts` (the server's cache and env), own pictures `lib/vehicles/model-images.ts`, and truck-or-car `lib/vehicles/kind.ts` (no imports, used in the browser too).
- **When it decodes:** in `identifyByVin`, for a VIN not on record, before `/qebul?nv=` opens. Each provider's answer is stored in its own short transaction (`storeDecode`, needs `RECORD_VEHICLE`), so no transaction waits on the network. The form reads the stored answers (`decodedVehicle`), so a refusal or a reload keeps the prefill without a new call.
- **Once per VIN and provider:** migration 0040 adds a unique index on `vin_decodes (vin, provider)`; `storeDecode` drops a second answer. A well-formed answer that knew nothing is kept too, so it is not bought again. A failure, an error answer or a timeout is not stored.
- **The chain:** Vincario (both `VINCARIO_API_KEY` and `VINCARIO_SECRET` set), then vPIC; vPIC first for WMI 1–5. Fields are merged in chain order, the first provider that knows a field wins, and the chain stops once make, model and year are known. `VEHICLE_DECODER=fake` puts only the fake in the chain (a fixed Mercedes-Benz Actros 2016 for VINs starting WDB), `off` none.
- **3 s per provider,** raced against a timer, so a provider that ignores the abort signal still gives up.
- **vPIC mapping:** the make comes from `Make`, else from `Manufacturer` without corporate words ("MERCEDES-BENZ CARS" → "Mercedes-Benz"). The year is kept only with a decoded model and without codes 8 or 11: for Actros VINs vPIC guesses 2001 from position 10, which European trucks do not use. The body is kept only with a model, since the WMI alone reads Mercedes-Benz trucks as cars. Check-digit code 1 is ignored.
- **Vincario mapping:** the `decode` list by label, case-insensitive. Values may be numbers, strings ("12,902") or lists (the first item is taken). Unknown labels stay in the raw JSON. The labels are from Vincario's published 3.2 sample and its DAF sample page; no key was available, so no live call was made.
- **The form:** make, model, year and engine are prefilled, each with a "VIN-dən" tag beside its label (it is the field's description, so the field keeps its name). The engine field holds the engine code, the displacement and the fuel ("OM471 · 12,8 l · dizel"). **Body and axles are shown in the notice, not saved:** `vehicles` (spec 00) has no columns for them, and they stay in `vin_decodes` (F57).
- **`vehicles.decode_source`:** the providers whose values were kept ("FAKE", "VPIC", "VINCARIO+VPIC"), with "+MANUAL" if the formen changed the make, model or year, and "MANUAL" with no decode. It is worked out on the server from the stored answers, not from the form.
- **Own pictures (`vehicle_model_images`, 0040–0042):**
  - `make_key` and `model_key` are generated columns: upper case, without spaces, dots, slashes, underscores or hyphens.
  - A vehicle's model matches when it **starts with** the picture's model ("Actros" covers "Actros 1845"). The longest model wins, then the narrowest years. A vehicle without a year takes an "any year" picture first.
  - One active picture per make, model and exact years: a unique index with coalesced years. Overlapping ranges are allowed, and the narrowest wins.
  - Uploading for the same years takes the old picture down (`audit.modelImageReplaced`) and adds the new one. "Götür" takes one down (`audit.modelImageRetired`).
  - The guard: management or the owner only (DM007); an update may only set `is_active` from true to false (DM005), never bring a picture back (DM001); a picture is an image attachment (DM005). New permission `SET_MODEL_IMAGES` (MANAGEMENT).
  - 0042 corrects 0041's guard: a BEFORE trigger sees generated columns as NULL, so the keys are left out of the comparison.
- **The office screen `/idare/sekiller`** ("Model şəkilləri"), linked from the home page beside the pay links:
  - First, the makes and models on record that no picture covers, the most common first, each with its own upload.
  - Then a form for any make and model, with optional years.
  - Then the pictures in use, each with "Dəyiş" (a new upload for the same years) and "Götür".
  - Files go through `storeAttachment`, like intake photos (JPEG, PNG or WebP).
- **`/vehicle-image?make&model&year&w`:**
  - Signed-in only, through `peekSessionUser`; otherwise 401.
  - Answers with a 302: to `/fayl/<id>` for an own picture, or to CarImagesAPI's CDN for a picture or a logo. A 404 means "draw the icon", and the screen draws it with the design system's truck or car icon.
  - The browser may keep a redirect for 5 minutes, so a replaced picture shows within minutes. The 404 is `no-cache`, so a new upload shows on the next load.
  - The server keeps answers until the end of the UTC day (CarImagesAPI's own links expire then). Failures and timeouts are kept for 5 minutes.
  - Widths are rounded up to 200, 400 or 800.
  - A redirect that is not https on carimagesapi.com is refused, and one that contains the key is dropped.
- **CarImagesAPI is asked only about cars and vans.** Trucks by make (DAF, MAN, Scania, Iveco, Kamaz, …) or by model (Actros, FH, TGX, XF, HD65, …) skip the picture call and go straight to the logo. This saves the monthly quota, since it has no heavy trucks. **Logos are used only when `CARIMAGES_API_KEY` is set**, although `/brand-logo` needs no key: one setting turns the provider on or off, and the e2e server stays offline. `VEHICLE_IMAGES=off` turns both off.
- **Unknown make or model:** the icon is a truck, which is most of the workshop's work.
- **On screen (`app/_ui/VehicleImage`):** fixed boxes, neutral grey while loading, the picture fitted whole (`object-fit: contain`). The picture is decorative (`alt=""`), since the text or accessible name beside it names the car.
  - **Card (48×30):** before the plate. Make and model leave the card but stay in its accessible name. A car with neither shows its client, as before.
  - **Panel header (96×72):** the intake photo always wins. A grey box holds the place until the panel's data says which to show, so neither flashes.
  - **Bay tile (72×46):** beside the plate. Make and model moved into the tile's accessible name.
  - **"Bu maşındır?" (VIN yoxlaması):** fills the photo area when the car has no photo from a last visit.
- **e2e:** `playwright.config.ts` runs the server with `VEHICLE_DECODER=fake` and empty `VINCARIO_API_KEY`, `VINCARIO_SECRET` and `CARIMAGES_API_KEY`. Next's env loader (`@next/env` `processEnv`) never overrides a variable already in the process, even an empty one, so `.env.local` cannot bring the key back. Existing specs fill make and model over the prefill, so their cars are saved as "FAKE+MANUAL" with the fake's year and engine. No existing spec asserted the vehicle text on a card.
- **Tests:** `lib/vehicles/decode.test.ts`, `lib/vehicles/images.test.ts` (P2); `tests/db/vehicle-data.db.test.ts`, plus `vehicle_model_images` in the catalog, the permission matrix and the immutability fixture (P3); `e2e/tablet-vehicle-data.spec.ts` (P4).

## Spec updates needed (Aykhan)

| # | Spec text | This plan does |
| --- | --- | --- |
| F55 | spec 01 §3.2 and intent 01: the decoder to be chosen after testing 20–30 real VINs | Vincario with vPIC as fallback, prefill only (V1); the test on 20–30 real truck VINs is still owed. |
| F56 | spec 01 §3.1 card content; no spec for model pictures | A picture replaces the make and model text on cards (V3); the workshop's own model pictures (V2). |
| F57 | spec 00 `vehicles`: make, model, year, engine only | Fuel and displacement go into the engine text; body and axles are shown at intake but only kept in `vin_decodes`. Columns for them, if wanted, are a spec change. |

## Risks and open questions

- **R19:** vPIC knows European trucks poorly. The 20–30 real VINs from the business's records should be run through it before relying on it; a European decoder may be needed.
- **CarImagesAPI:**
  - The free plan's watermark and the 5,000-a-month quota: a paid plan, or caching that stays within the terms, before production.
  - Heavy trucks are not covered, so they get the logo instead (or the workshop's own picture). Its `/brand-logo` has no DAF, Scania or Kamaz logo (404), so those show the truck icon until management uploads pictures.
  - The key goes into production secrets, not the repository.
- **The key itself:** it was shared in the chat and is now only in the git-ignored `.env.local`. Rotate it if the chat is shared.

## The owner's fleet (added 2026-12-06)

The owner listed the main models (PRODUCT.md, "Fleet and volume"), and each was checked against CarImagesAPI the same day.

- **Pictured by CarImagesAPI:**
  - Sprinter, E-Class and C-Class;
  - Transit, Transit Custom, Transit Connect and Fusion;
  - L200;
  - H100, and the **Mighty** (which covers HD35–HD78 and EX8/EX9);
  - Elantra, Sonata, Grandeur and Accent;
  - Corolla, Prado and Camry;
  - Megane, Doblo, FX37 and Largus.
- **Not pictured:** Atego, Axor, the Isuzu N-series, Canter, HD120 and County. The provider's "N-Series" is a wrong vehicle (an i-Series pickup), so these models are never asked about. They take the workshop's own picture, or the logo.
- `lib/vehicles/models.ts` holds the aliases and the not-at-provider list, with unit tests. Own pictures are looked up under the written name, then the canonical one.

