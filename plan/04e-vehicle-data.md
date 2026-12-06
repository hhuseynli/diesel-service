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

## Spec updates needed (Aykhan)

| # | Spec text | This plan does |
| --- | --- | --- |
| F55 | spec 01 §3.2 and intent 01: the decoder to be chosen after testing 20–30 real VINs | Vincario with vPIC as fallback, prefill only (V1); the test on 20–30 real truck VINs is still owed. |
| F56 | spec 01 §3.1 card content; no spec for model pictures | A picture replaces the make and model text on cards (V3); the workshop's own model pictures (V2). |

## Risks and open questions

- **R19:** vPIC knows European trucks poorly. The 20–30 real VINs from the business's records should be run through it before relying on it; a European decoder may be needed.
- **CarImagesAPI:**
  - The free plan's watermark and the 5,000-a-month quota: a paid plan, or caching that stays within the terms, before production.
  - Heavy trucks are not covered, so they get the logo instead.
  - The key goes into production secrets, not the repository.
- **The key itself:** it was shared in the chat and is now only in the git-ignored `.env.local`. Rotate it if the chat is shared.
