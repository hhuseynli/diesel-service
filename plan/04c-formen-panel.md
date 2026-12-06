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
| K3 | **Four lanes for the formen** (user, revised 2026-12-06: the seven columns were crowded): **Qəbul** (QEBUL), **Gözləyir** (BAXIS, QIYMETLENDIRME, TESDIQ_GOZLEYIR, HISSE_GOZLEYIR: the warehouse, the client or parts), **Təmirdə** (TESDIQLENDI, TEMIRDE), **Hazır** (HAZIR, ODENILDI). Every card whose status is not its lane's own carries that status as a tag (the same icons and colours as the job card's status badge), so nothing is hidden; the statuses themselves are unchanged. Cars that left (handed over, closed) are off the board; "Bu gün təhvil N" in the strip links to Tarixçə. Cards are two dense lines (plate, vehicle, time; usta, tag, flags, bay), so a lane shows 8 or more without scrolling; a narrow lane puts the vehicle on its own line and the time's largest unit only. Each lane scrolls by itself; the board scrolls sideways only under 900 px or in portrait. The job card's seven-step bar stays in the panel. |
| K4 | **The formen drags only his own moves** (`lib/permissions`), one state machine shared by drag, buttons and keyboard (`lib/jobs/board.ts`): Qəbul → Gözləyir "Anbara göndər" (needs a finding); Gözləyir (parts) → Təmirdə and, within Təmirdə, "Təmirə başla" (→ TEMIRDE); Təmirdə → Gözləyir "Hissə gözlənilir" (TESDIQLENDI or TEMIRDE → HISSE_GOZLEYIR, reason); Təmirdə → Hazır opens the quality check; "Təhvil ver" (HAZIR, ODENILDI) opens the handover from the panel; Hazır → Təmirdə is a step back with a reason. The warehouse's, management's and the cashier's steps are never offered: a lane that would mean one refuses the drop and says whose step it is. A job held for management (plan 02, C3) is offered nothing. **The server takes only what the board would offer** for the job as it stands (`moveFromBoard`), whatever the client sends. The brief's "Təsdiqə göndər" and "İşi bağla" therefore do not exist on the tablet. |
| K5 | **Time in stage** since the job's last status event, coloured neutral, amber after `job_board_amber_hours` (24, existing) and red after the new `job_board_red_hours` (48). Both are placeholders for the client. Bağlandı shows no timer. |
| K6 | **Flags come from real data only**, icon and text, beside the status tag: Tapıntı gözlənilir (Qəbul, no finding), Usta yoxdur, Rəhbərlik (held for management), Yoxlanılıb (quality check passed); lateness is the red timer. Waiting on the warehouse, the client or parts is the status tag itself, and also a filter. There is no per-service completion in the data, so Təmirdə shows no progress bar (open question). |
| K7 | **Status strip instead of KPI cards:** tappable counts that filter the board (dimming the rest): Hamısı, Müştəri təsdiqi, Hissə gözlənilir, Anbarda, Usta yoxdur, Gecikən; and "Bu gün təhvil" (cars that left today), a link to Tarixçə. |
| K8 | **Detail panel** 340 px on the right, opened by a card, without leaving the board: plate, make/model/year, VIN with copy, the intake front photo, a stepper with the time each step was reached, the client with a call link, the ustas with quick reassign, the bay, complaint, findings with photos, parts requests with their warehouse state, one primary action for the step, secondary actions in a menu, and "last change: who, when". Switching cars swaps the content without re-animating the panel. Under 1200 px it floats over the board; under 900 px, or in portrait up to 1024 px, it is a bottom sheet. |
| K9 | **Bays** (new): `workshop_bays` (code, name, kind LIFT/BAY, grid position, active) and `bay_assignments` (job, bay, ended once with who). One car per bay and one bay per car at a time; only while the car is in the workshop (not handed over, closed or cancelled; a paid car still waiting for handover may stand on one); a car that leaves frees its bay, as whoever closed or cancelled the job. The formen or management put cars on bays (`PLACE_CAR`) and take them off. Bays are set up by management later (no setup screen in this plan): the bay view explains when none exist. Bay count and layout are an open question. |
| K10 | **Live updates:** the board refreshes every 20 s and when the tablet wakes; a card that changed elsewhere (its status, usta, bay, findings, check or hold) highlights once. Nothing moves while a finger is anywhere on the panel: updates wait until every finger has lifted. A refresh read before a move is dropped, and a move still on its way keeps the card where it was put. Moves are optimistic and roll back with a visible error and a retry, also when the request itself fails. A lost connection shows a banner; moves are refused until it returns. A refresh checks the session but is not activity: an untouched tablet still locks after its idle time (`peekSessionUser`). |
| K11 | **Intake ends on the board:** the new card is highlighted and its panel opens, offering the sticker print. |
| K12 | **Sidebar:** İş sifarişləri, Ustalar (who is on what, who is free), Müştərilər, Avtomobillər (by VIN, current or former plate), Tarixçə (closed and cancelled jobs), as read-only lists; collapses to icons, with the signed-in person's first name, under 1360 px. Recording screens (intake, findings, checks, handover) stay full screen, one action each. |
| K13 | **Stress data** (break-ui): a dev-only `?data=worst` fixture at the board's data boundary (`app/(tablet)/isler/worst-case.ts`), never in production. |

## Tables (migration generated; guards hand-written)

| Table | Columns | Rules |
| --- | --- | --- |
| `workshop_bays` | code (unique), name, kind, col, row, col_span, row_span, is_active | Written by MANAGEMENT/OWNER only; code and kind never change (0038); a bay with a car stays active; never deleted. |
| `bay_assignments` | job_order_id, bay_id, ended_at, ended_by, end_reason | One active row per bay and per job (partial unique indexes); inserted, never already ended (0038), only while the car is in the workshop and the bay is active; only the end columns change, once, stamped by the database. FORMEN, MANAGEMENT or OWNER, except when a car leaving frees its bay (0038). |

Setting `job_board_red_hours` = 48. Standard triggers (`stamp_created`, `audit_row`, `forbid_delete`, `forbid_truncate`) and grants on both tables.

## lib

- `lib/jobs/board.ts` (pure, used by client and server): lanes, steps, the formen's moves per status (`direct`, `form`, `reason`), whether a lane accepts a card, flags, time thresholds.
- `lib/intake`: `moveFromBoard(tx, jobId, move, reason)` (only what the board offers), `waitForParts`, `backToRepair`.
- `lib/workshop`: `assignBay(tx, jobId, bayId)`, `releaseBay(tx, jobId, reason)`.
- `lib/intake/panel.ts` (replaces `queries.boardCards`): `boardData` (cars on site and jobs that moved today, thresholds, bays), `jobPanel(db, id)`, and the lists for the four sidebar pages.

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck` | clean |
| P2 | `pnpm db:check` | append-only migrations; schema matches |
| P3 | `pnpm test` (`lib/jobs/board.test.ts`) | every status's moves match `lib/permissions` and the database's lifecycle; lanes and drop targets; nothing while held; flags; thresholds |
| P4 | `tests/db/catalog.db.test.ts`, `tests/db/bays.db.test.ts`, `tests/db/board-moves.db.test.ts` | grants and triggers; one car per bay and one bay per car; only in the workshop; ending once, by the formen or management; no row written already ended; code and kind kept; cancelling or handing over frees the bay; the server refuses moves the board would not offer |
| P5 | `pnpm test:e2e` | intake ends highlighted on the board; a drag refused without a finding, then accepted; a lane that is not the formen's refuses and says why; a refused move rolls back with a retry; a reason asked in the panel; keyboard opens and closes; Təmirdə → Hazır opens the quality check; Hazır → Təmirdə asks why |
| P6 | Screenshots at 1280×800, 1024×768, 1440×900, 768×1024, worst-case data | nothing clipped or overlapping |
| P7 | Impeccable detector, critique and audit; Emil's animation review | findings fixed |

## Spec updates needed (Aykhan; Claude doesn't edit spec/)

| # | Spec text | This plan does |
| --- | --- | --- |
| F45 | spec 01 and the glossary say "mechanic"/"Təmirçi" | "Usta" on every screen (K2). |
| F46 | spec 01 §3.1 card contents, amber only, two big buttons | Card per C31 plus flags, amber and red, status strip, detail panel, drag (K3–K8). |
| F47 | No bays in any spec | Bays and the bay view (K9). |
| F48 | spec 01 §3.1 "Columns by status"; §3.7 "(on the job card)" | Four lanes with the status as a tag (K3); the workshop's actions also run from the board (K4, K8). |
| F49 | spec 00 §4: HISSE_GOZLEYIR triggered by "System" | The formen marks it from the board, with a reason (K4; already FORMEN in `lib/permissions` since plan 03). |

## Open questions for the client

Stage thresholds (one pair or per stage), the bays and lifts and their layout, whether Təmir needs a progress measure (per-service "done" would be new data), whether any move beyond the database's own rules needs a confirmation, and who sets up bays.
