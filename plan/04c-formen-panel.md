# Plan 04c: Formen paneli (the board as a workshop POS)

Status: ACCEPTED 2026-12-06 (the user's brief, mockup and answers; the rest decided by Claude, as Aykhan asked). Branch `m4c-formen-panel`, based on `main` after PRs 5 and 6.

Sources:
- the user's brief "Diesel Motors: Foreman Panel" and its mockup (CloPOS as the interaction model);
- spec/01 §3.1 (the board) and §3.6–3.7; spec/00 §4 (lifecycle) and §10 (who triggers each step);
- plan/04 C31 (seven steps, card content), plan/04b (several ustas per service);
- skills `azerbaijani-ui`, `audit-rules`; design guidance: Impeccable (Operate), Emil Kowalski's skills (gestures, mobile-native, break-ui, animation rules), Taste Skill (tokens, type, copy).

## Context

The board (`/isler`) is a list of rows that links to a full job card. The formen wants a screen he can read in five seconds and act on without leaving it, the way a waiter reads a restaurant floor in CloPOS: which cars are in, which are stuck and on whom, who is working on what, and the next action for each car, one tap away.

## Decisions

| # | Decision |
| --- | --- |
| K1 | **The panel replaces the real board** on the database (user). The job card (`/is/[id]`) and its forms stay; the panel links to them for recording work (findings, old parts, quality check, handover), which need the camera or a signature. |
| K2 | **"Usta" everywhere** for mechanics (user). Messages and the glossary change; "Formen" stays for the foreman. Spec 01 still says "mechanic": F45. |
| K3 | **Seven columns**, the job card's steps (C31). Bağlandı is a narrow rail with today's count that opens on tap. Each column scrolls by itself; the board scrolls sideways only when the screen is too narrow. |
| K4 | **The formen drags only his own moves** (`lib/permissions`), one state machine shared by drag, buttons and keyboard (`lib/jobs/board.ts`): Qəbul → Baxış "Anbara göndər" (needs a finding); in Təmir, "Təmirə başla" (TESDIQLENDI/HISSE_GOZLEYIR → TEMIRDE) and "Hissə gözlənilir" (TEMIRDE → HISSE_GOZLEYIR, reason); Təmir → Hazır opens the quality check; Hazır → Təhvil opens the handover; Hazır → Təmir is a step back with a reason. Baxış → Təsdiq (warehouse), Təsdiq → Təmir (management, then the client in milestone 6) and closing (payment) are not the formen's: those columns are no drop target and the panel says whom the car waits on. The brief's "Təsdiqə göndər" and "İşi bağla" therefore do not exist on the tablet. |
| K5 | **Time in stage** since the job's last status event, coloured neutral, amber after `job_board_amber_hours` (24, existing) and red after the new `job_board_red_hours` (48). Both are placeholders for the client. Bağlandı shows no timer. |
| K6 | **Flags come from real data only**, icon and text: Tapıntı gözlənilir (Qəbul, no finding), Anbarda (BAXIS, QIYMETLENDIRME), Müştəri təsdiqi (TESDIQ_GOZLEYIR), Hissə gözlənilir (HISSE_GOZLEYIR), Usta yoxdur, Rəhbərlikdə (held for management), Ödəniş gözlənilir (handed over, unpaid), Gecikir (red). Hazır shows the passed quality check. There is no per-service completion in the data, so Təmir shows no progress bar (open question). |
| K7 | **Status strip instead of KPI cards:** tappable counts that filter the board (dimming the rest): Hamısı, Müştəri təsdiqi, Hissə gözlənilir, Anbarda, Usta yoxdur, Gecikən. |
| K8 | **Detail panel** 340 px on the right, opened by a card, without leaving the board: plate, make/model/year, VIN with copy, the intake front photo, a stepper with the time each step was reached, the client with a call link, the ustas with quick reassign, the bay, complaint, findings with photos, parts requests with their warehouse state, one primary action for the step, secondary actions in a menu, and "last change: who, when". Switching cars swaps the content without re-animating the panel. Under 900 px wide it is a bottom sheet. |
| K9 | **Bays** (new): `workshop_bays` (code, name, kind LIFT/BAY, grid position, active) and `bay_assignments` (job, bay, ended once with who). One car per bay and one bay per car at a time; only while the job is in the workshop; a car that leaves frees its bay. Bays are set up by management later (no screen in this plan; the dev data seeds a sample): the bay view explains when none exist. Bay count and layout are an open question. |
| K10 | **Live updates:** the board refreshes every 20 s and when the tablet wakes; a card that changed elsewhere highlights once. Nothing moves while a finger is down or a card is dragged: updates wait for release. Moves are optimistic and roll back with a visible error and a retry. A lost connection shows a banner; moves are refused until it returns. |
| K11 | **Intake ends on the board:** the new card is highlighted and its panel opens, offering the sticker print. |
| K12 | **Sidebar:** İş sifarişləri, Ustalar (who is on what, who is free), Müştərilər, Avtomobillər, Tarixçə (closed and cancelled jobs), as read-only lists; collapses to icons under 1200 px. Recording screens (intake, findings, checks, handover) stay full screen, one action each. |
| K13 | **Stress data** (break-ui): a dev-only `?data=worst` fixture at the board's data boundary (`app/(tablet)/isler/worst-case.ts`), never in production. |

## Tables (migration generated; guards hand-written)

| Table | Columns | Rules |
| --- | --- | --- |
| `workshop_bays` | code (unique), name, kind, col, row, col_span, row_span, is_active | Written by MANAGEMENT/OWNER only; app role SELECT, INSERT, UPDATE of name/position/is_active; never deleted. |
| `bay_assignments` | job_order_id, bay_id, ended_at, ended_by, end_reason | One active row per bay and per job (partial unique indexes); inserted only while the job is QEBUL–HAZIR and the bay is active; only the end columns change, once. FORMEN or management. |

Setting `job_board_red_hours` = 48. Standard triggers (`stamp_created`, `audit_row`, `forbid_delete`, `forbid_truncate`) and grants on both tables.

## lib

- `lib/jobs/board.ts` (pure, used by client and server): steps, the formen's moves per status (`direct`, `form`, `reason`), whether a column accepts a card, flags, time thresholds.
- `lib/intake`: `waitForParts(tx, jobId, reason)`, `backToRepair(tx, jobId, reason)`.
- `lib/workshop`: `bays`, `assignBay(tx, jobId, bayId)`, `releaseBay(tx, jobId, reason)`.
- `lib/intake/queries`: `boardCards` gains year, ustas, flags, bay and step time; `jobPanel(db, id)` for the panel; list queries for the four sidebar pages.

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck` | clean |
| P2 | `pnpm db:check` | append-only migrations; schema matches |
| P3 | `pnpm test` (`lib/jobs/board.test.ts`) | every status's moves match `lib/permissions` and the database's lifecycle; drop targets; flags; thresholds |
| P4 | `tests/db/catalog.db.test.ts`, `tests/db/bays.db.test.ts` | grants and triggers; one car per bay and one bay per car; only in the workshop; ending once; who may set up bays |
| P5 | `pnpm test:e2e` | the board by drag and by buttons and keyboard; a refused move rolls back; a step back asks for a reason; intake ends highlighted on the board |
| P6 | Screenshots at 1280×800, 1024×768, 1440×900, 768×1024, worst-case data | nothing clipped or overlapping |
| P7 | Impeccable detector, critique and audit; Emil's animation review | findings fixed |

## Spec updates needed (Aykhan; Claude doesn't edit spec/)

| # | Spec text | This plan does |
| --- | --- | --- |
| F45 | spec 01 and the glossary say "mechanic"/"Təmirçi" | "Usta" on every screen (K2). |
| F46 | spec 01 §3.1 card contents, amber only, two big buttons | Card per C31 plus flags, amber and red, status strip, detail panel, drag (K3–K8). |
| F47 | No bays in any spec | Bays and the bay view (K9). |

## Open questions for the client

Stage thresholds (one pair or per stage), the bays and lifts and their layout, whether Təmir needs a progress measure (per-service "done" would be new data), whether any move beyond the database's own rules needs a confirmation, and who sets up bays.
