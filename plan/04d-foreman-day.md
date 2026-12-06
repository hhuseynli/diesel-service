# Plan 04d: The foreman's day, end to end

Status: ACCEPTED 2026-12-06. The user decided D1–D4; Claude decided the rest, as Aykhan asked.
Branch `m4d-foreman-day`, based on `m4c-formen-panel` (PR 7). It moves onto main once PR 7 merges.

Sources:
- the user's brief "the foreman's day, end to end (UX pass 2)";
- four walkthroughs of the running app (journeys 1–10, 1280×800). Their reports and a synthesis are kept outside the repo, and the findings are referred to below by agent and number (A1, B2, …);
- plans 04, 04b and 04c;
- spec 01 §3; RISKS R2, R3, R7 and R11.

## Context

The four walkthroughs found five kinds of problem:
- typed or photographed work is lost on a refusal, an idle lock or a dropped connection;
- the usta is picked up to 11 times per car, sometimes silently;
- bays are chosen late and the bay map is view-only;
- the board turns everything red without saying who a car waits on;
- the job's actions are split between the panel and the old full-screen card.

One security bug, the board keeping an idle tablet signed in, is already fixed on PR 7 (8d79969).

## Decisions

| # | Decision |
| --- | --- |
| D1 | **The job's usta is its lead** (user). It is chosen explicitly at intake, with no default (B1). Every record defaults to the lead: findings, services, removed parts and the quality check. Other ustas (an apprentice) are ticked onto the services they actually work on, inline on the service row in the panel. There is no new table: `job_orders.mechanic_id` is the lead, and `service_mechanics` stays the pay record (plan 04b). Changing the lead asks whether the open services follow. |
| D2 | **A drop on an occupied bay asks, then swaps** (user). The bay shows "Yerlərini dəyiş · Geri". A new `swapBays` swaps the two cars in one transaction, locking both rows, and refuses if either car moved since the foreman looked. |
| D3 | **The bay at intake is optional** (user). The last intake step shows a small bay grid: free bays to tap, occupied ones greyed with their plate, and "Boksda yer yoxdur". The step may be skipped. The strip gets a "Boksda deyil" filter for cars on site with no bay. It is hidden when no bays are set up. |
| D4 | **Every lane has its own amber and red thresholds** (user). A new setting `job_board_lane_hours` holds `{lane: [amber, red]}`. The values are placeholders until the client confirms them. A car waiting on others shows whom it waits on and the reason, beside its timer. |
| D5 | **Nothing typed is lost.** A refused or failed save returns to its form with every value kept. Photos already uploaded stay attached, and going back in intake keeps them. The idle lock returns the foreman to the screen he was on, with that screen's draft kept on the tablet for the same user only. Offline: navigation that would leave the app is disabled with an explanation, failed saves keep their input, and an Azerbaijani error page replaces Next's English one. |
| D6 | **Assignments check what the foreman saw.** Changing the usta or the bay sends the value the panel showed; if another tablet changed it meanwhile, it is refused with "changed elsewhere" and the board refreshes (A4). |
| D7 | **The panel is the job's home.** Every recording screen (finding, old part, quality check, handover, ustas, sticker) shows the plate in its bar. Saving or going back returns to the board with that card open. The panel's body shows a scroll cue and jump chips (Tapıntılar, İşlər, Hissələr). Services are editable there: ustas per service, inline. The old full-screen card stays reachable as "Tam iş kartı". |
| D8 | **Labels say what happens:** "Keyfiyyət yoxlaması" (not "Hazır kimi qeyd et"); "Kilidlə" for the lock; "Dəyiş" only for reassigning. Paid and unpaid look different. |
| D9 | **The board says who waits on whom:** the reason for "Hissə gözlənilir" and a failed check's notes are shown on the card and in the panel; a held car says so; "what changed" since the foreman last looked is listed in the panel's header area; the "Gecikən" pressed style shows its count; "Bu gün təhvil" opens today's handovers; Ustalar counts only cars an usta can work on now. |
| D10 | **Smaller fixes from the walkthroughs:** an empty finding never saves a service or parts (C1); the old-part form does not preselect a part or its outcome (C5); the handover form prefills the driver from intake (D8); browser-default validation messages become Azerbaijani; a new card scrolls into view on arrival (B6). |
| D11 | **Out of this plan:** a guided in-page camera (B8); a parts-arrived signal from the warehouse (milestone 5); `removed_parts.planned_service_id`; a hard odometer limit (B-F17; R9 keeps it a flagged warning with a reason). |

## Order of work

Each phase is a separate commit, green on lint, typecheck, unit and database tests. End-to-end tests run after each phase.

1. **W1, nothing is lost (D5, D6, D10):**
   - forms keep their input on refusal (intake back, signature, VIN, finding, ustas);
   - resume after the idle lock;
   - the offline guard and Azerbaijani error pages;
   - expected values on usta and bay changes;
   - the empty-finding rule;
   - no silent defaults.
2. **W2, the lead and per-service ustas (D1):**
   - an explicit lead at intake;
   - the finding form with one picker;
   - per-service ustas inline in the panel;
   - a lead change that asks whether the open services follow;
   - records default to the lead.
3. **W3, bays (D2, D3):**
   - the bay step at intake;
   - long-press drag on the bay map, using `useCardDrag` with a long-press option and a 2D hit test;
   - `swapBays` with database tests;
   - free bays as buttons;
   - the "Boksda deyil" filter.
4. **W4 and W5, board truth and the job's home (D4, D7, D8, D9):**
   - lane thresholds (migration for the setting);
   - waiting reasons;
   - failed check notes;
   - what changed;
   - the strip fixes;
   - recording screens returning to the panel;
   - plate in the bars;
   - scroll cue and jump chips;
   - labels.

## W1 as built (decisions Claude made inside D5, D6, D10)

- **One way to keep a form: a draft on the tablet.** `app/_ui/FormDraft` saves each recording form (text, choices and photos as files) in IndexedDB, keyed by the person signed in, the screen's path and the form. "Saxla" marks it sent. It comes back when the page returns with `?e=` (React empties the form after an action, so it is put back after that), when the PIN returns to the screen, and after the Azerbaijani error screen's "Yenidən cəhd et". A sent draft is forgotten once another screen opens. Drafts older than a shift (8 h) are dropped. "Təmizlə" on the notice discards one. Nothing goes to the server, and timestamps stay the database's.
- **The URL carries only step state, as before:** the VIN typed wrong (`vin`, like the plate search's `pl`), and `ph=1` for intake step 3 with the six photo ids already uploaded (`p`). "Davam et" keeps a photo unless its tile was retaken; `receiveVehicle` still checks each is fresh, by this formen and unused.
- **Resume:** the tablet remembers who is on which screen (`localStorage`). The PIN returns the same person there; the server lets through only the tablet's own paths (`lib/auth/return-path.ts`). Anyone else starts on the board. A save that reaches a locked tablet goes to `/pin?next=<screen>` and its draft is handed back. The board keeps the open card in the address (`/isler?id=`), so the lock and a reload reopen it.
- **The idle lock itself is unchanged:** typing does not reach the server, so a long form can still lock before "Saxla". The draft now covers that; a client-side "still here" ping is left for later.
- **Offline is the browser's `navigator.onLine`:** links and form posts are held back (captured before Next and React see them), look disabled, and the banner under the bar says why and pulses on a held tap. The board keeps its own banner, which also covers a server it cannot reach.
- **Browser checks speak Azerbaijani** through `setCustomValidity` on every failed check (the browser's bubble stays, with our text). The intake usta and the old part's fate rely on it.
- **VIN typo:** the message names the slip (I, O, Q with their place, characters a VIN never has, or the length), and "Bu VIN ilə axtar" offers the VIN with I/O/Q read as digits.
- **D6:** `assignMechanic` and `assignBay` take an optional expected value (null: none); the same choice made on two tablets is not a conflict. Taking a car off its bay is not checked: the intent does not depend on which bay it was. The panel waits for its data before "Dəyiş", and shows a change at once, so a second change is checked against it.
- **C1:** `saveFinding` in lib saves the finding, its service and its parts in one go and refuses a service or parts without a finding, or a finding without a photo. "Nə tapıldı?" is required on the form too.
- **C5:** "Başqa hissə" stays preselected only when the job has no parts requests, since it is then the only answer.
- **D10, driver prefill:** done, small: the handover form offers the intake driver's name and phone.

## W2 as built (decisions Claude made inside D1)

- **The term is "Aparıcı usta"** (the lead), proposed by Aykhan; "Usta" stays for every usta. It is on the intake step, the panel's row and the old job card. It is not in the glossary yet: to confirm with the client, then add to `azerbaijani-ui`.
- **Intake:** the step is labelled "Aparıcı usta", with "Sonra" kept (W1), and the hint says every record goes in his name and helpers are added later on the board.
- **One line instead of chips** (`app/_ui/UstaLine`): "Usta: Vüqar · Dəyiş" on the old-part form and the quality check. On the finding form it reads "Tapan: Vüqar · Dəyiş" (under the photos) and "Bu işi Vüqar görəcək · Dəyiş" (under the service). "Dəyiş" opens the same chips as before, which are still the form's own inputs, so drafts (W1) and the server are unchanged. With no lead yet, the chips are open from the start and the choice is required.
- **The two choices on the finding form are linked (C3):** the service's ustas follow the finder until the formen changes them himself (`followFinder` in `lib/jobs/ustas`). A correction keeps the usta of the finding it corrects; a new finding starts with the lead.
- **Lib defaults to the lead too:** `saveFinding` takes the lead when no finder is sent, and its service the finder when no usta is ticked. `recordRemovedPart` and `qualityCheck` already took the lead. With no lead and no choice, `UstaRequiredError` is raised. R3 is unchanged: every row stores its usta, and the columns stay required.
- **Per-service ustas in the panel:** each service row shows its ustas and an "Ustalar" toggle with the chips under the row.
  - A tap on an unticked usta adds him at once.
  - A tap on a ticked one asks "Niyə … çıxarılır?" in the footer, like the panel's other reasons.
  - The last usta on a service cannot be taken off.
  - Both go through `setServiceMechanics` with the set the panel showed (`expected`). A stale set is refused ("assignChanged"), and the same set chosen on two tablets is not a conflict. The function now locks the service's row first.
  - The split is cleared as before (plan 04b), and the formen's screens never mention it.
  - The `/ustalar` screen stays for the old job card, and now sends its expected set too.
- **Lead change in the panel:** "Dəyiş" opens the picker in the footer, which does not scroll, so the current lead is always in view (C8). If services had the old lead as their only usta, the footer then asks "Bu işdə yalnız Vüqar işləyir", lists them, and offers "Bəli, işlər Sabir adına keçsin", "Xeyr, işlər qalsın" or "Geri". Services where someone else also works never follow.
  - One call, `changeLead(tx, job, to, expected, follow)`, does it all in one transaction. It refuses if the lead or any following service changed elsewhere, and returns the services that moved. A followed usta's row is ended with the reason `audit.leadFollowed`.
  - The toast "Geri al" (8 s) calls `changeLead` back with the services that moved, checked against what the change left. An undo back to "no usta yet" sets the lead to none.
  - Records already written are never rewritten. Later forms default to the new lead (C4).
- **The old job card** keeps its lead change ("Aparıcı ustanı dəyiş", checked as in W1) without the follow question. The panel is the place for it (D7).
- **"Kilidlə"** replaces "Dəyiş" on the lock: the tablet bar, the sidebar and the tablet's home page (D8).

## W3 as built (decisions Claude made inside D2, D3)

- **No migration.** 0038's guards already allow a swap: ending a row changes only its end columns, and the new rows are inserted by the formen or management, not ended, on active bays, for cars in the workshop.
- **`swapBays(tx, jobA, jobB, { a, b })`** in `lib/workshop`: `a` is A's bay as the screen showed it (or null), `b` is B's.
  - It locks both open rows in bay-id order, refuses with "changed elsewhere" (`assignChanged`) if either car moved, then ends both rows with `audit.baySwapped` and inserts the new ones, in one transaction.
  - Two tablets swapping the same pair the other way round: one wins and the other is refused; neither deadlocks (tested).
  - **A car with no bay dropped on an occupied bay is a swap too:** it takes the bay, and the other car goes to the list outside, its row ended with `audit.baySwapped`. It is asked first, with the hint "A → B2, B → boksdan kənar". Refusing would have cost about 8 taps and a made-up reason for the other car (D's design).
- **Intake (D3):**
  - `receiveOntoBay(tx, input, bayId)` in `lib/workshop` opens the job (`receiveVehicle`) and places the car under a savepoint in the same transaction. It lives in `lib/workshop`, because `lib/workshop` already imports `lib/intake` and the other way round would be an import cycle.
  - A bay taken by another tablet a moment before (or taken out of use) leaves the job open without a bay. The board opens with `&bt=<bay>`; the panel says "E3 artıq tutulub, maşın boksa qoyulmadı. Başqa boks seçin." with the bay picker already open.
  - **"Saxla" is never disabled for the bay:** D3 says the step may be skipped, so B's "choose a bay or 'yer yoxdur' first" rule is not used. Skipping it and "Boksda yer yoxdur" both write nothing (B's open question 1 stays open). "Boksda yer yoxdur" is chosen already when every bay is full.
  - Step 4 is now split as B drew it: the driver's half on the left (complaint, name, phone, signature) and the formen's on the right (the lead usta, the bay, "Saxla"). The complaint box is 3 lines high, so everything fits at 1280×800 with six bays. The step's name stays "Şikayət və imza" (F52).
- **"Boksda deyil"** is a filter, not a flag drawn on every card. It counts cars on site (not handed over, released or closed) with no bay, and it exists only when bays exist.
- **The drag hook** (`useCardDrag`) takes `activation: "press"` and `axis: "xy"` for the map. The board keeps `slop` and its x-only hit test.
  - Targets are marked `data-drop-target="<id>"`, because `data-drop` already carries each target's state (`ok`, `no`, `over`). The board's CSS and its e2e read that state, so it is unchanged.
  - The pure parts are in `lib/drag`: the hit test, the board's slop rule, the long-press phases (120 ms tint, 300 ms lift, 8 px cancel) and the arrow-key walk over spanning cells.
  - On the map the long press applies to a mouse too (management on a PC holds the button). This gives one rule, and it can be tested.
- **The map:**
  - A free bay places the car. The car's own bay shows "Yerində" and does nothing. Another car's bay shows the swap question on the tile. The list of cars outside is the drop zone for taking a car off, pinned at the top of the list while a car is carried.
  - The reason for taking a car off is asked inline in that list, so the panel need not be open. Quick reasons fill the text, which stays editable and required: "Çöldə gözləyir", "Test sürüşünə çıxdı", "Yuyulmaya getdi", "Müştəri gözləyir". They are placeholders for the client's list (open question). The panel's "Boksdan çıxar" offers the same chips.
  - Moves are optimistic, and a refresh read before the answer keeps the car where it was put (`pendingBays`, like `pending` for moves). They roll back with a toast and "Yenidən cəhd et".
  - A free bay is a button. With a car on site open in the panel, it offers "Buraya qoy · Geri" on the tile. With none, it says how to bring a car there.
  - The filters and the search dim the cars on the map that do not match.
  - The list of cars outside scrolls inside its column, so it is no longer cut off at 800 px.
  - The bay buttons' labels name the usta and the time.
- **The keyboard:**
  - Space on a car (on a bay or in the list) picks it up.
  - The arrows choose between bays by row and column, and the list counts as a column to the right of the grid.
  - Enter puts the car down, with the same question on an occupied bay. Esc cancels.
  - Each step is announced in the board's polite live region.
  - Without a car picked up, the arrows move between the bays.
- **The panel's bay picker** lists every bay: free ones as "L1 Lift 1", and another car's as "L2 10-AB-123" (dashed). Picking one of those asks "Yerlərini dəyiş · Geri" in the footer.
- **Reduced motion:** on the map there is no scale on press or lift, and no fly-back. The board keeps its behaviour from 04c.
- **Offline:** the long press does not arm, Space does not pick up, and every confirm says "Bağlantı yoxdur".
- **Setting bays up:** `addBay` and `setBayInUse` in `lib/workshop`, under a new permission `SET_UP_BAYS` (MANAGEMENT; the database has required management since 0037). There is still no screen. The e2e spec adds its bays this way, and takes them out of use at the end.
- **Left for later:**
  - Who may drag is not checked on the screen: any role that opens the board can try, and the server refuses with "Bu addım sizin rolunuz üçün deyil" (D's point 10).
  - The strip at 1280 px now scrolls "Bu gün təhvil" partly out of view; this goes to W4's strip fixes.
  - Edge auto-scroll for a map with more bays than fit (D's point 11).

### Taps (D's counts, before → after)

| Action | Before | After |
| --- | --- | --- |
| Put a new car on a bay | 1 swipe and 2 taps after intake (card is open) | 1 tap in intake step 4 |
| Put a waiting car on a bay | 3 (card, "Boksa qoy", chip) | 1 long-press drag; or 3 (car, free bay, "Buraya qoy") |
| Move a car to a free bay | 3 (card, "Dəyiş", chip) | 1 long-press drag |
| Swap two cars | about 8 and a typed reason (take one off, place the other, place the first) | 2 (drag, "Yerlərini dəyiş"); 4 in the panel |
| Take a car off its bay | 5 and a typed reason | 3 (drag to the list, a reason chip, "Təsdiq et"); 5 in the panel, no typing |

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck`, `pnpm db:check` | clean |
| P2 | `pnpm test` | lane thresholds; who a car waits on |
| P3 | `pnpm test:db` (W2: `tests/db/lead.db.test.ts`; W3: `tests/db/bays.db.test.ts`) | records default to the lead; a service's ustas checked against the set shown, a reason on removal, the split cleared; a lead change with the services that follow, refused when stale, undone exactly; `swapBays` (both cars move, refused when either moved); assignments refused when stale; an empty finding saves nothing; the lane-threshold setting |
| P4 | `pnpm test:e2e` (W1: `e2e/tablet-nothing-lost.spec.ts`; W2: `e2e/tablet-lead.spec.ts`; W3: `e2e/tablet-bays.spec.ts`) | each phase's journey replayed: a refused save keeps the form; resume after the lock; offline guard; intake with the lead and a bay; a service's ustas changed in the panel; drag-and-hold to a free bay and a swap; a failed check's notes on the card; saving a recording screen returns to the open card |
| P5 | Tap counts after, for journeys 2, 3, 6 and 8; screenshots at 1280×800 | fewer taps than the synthesis's "today" column |

## Spec updates needed (Aykhan; Claude doesn't edit spec/)

| # | Spec text | This plan does |
| --- | --- | --- |
| F50 | spec 01 §3.5–3.6 "Select the mechanic" per finding and service | One lead per job, defaulting into every record; others added per service (D1). |
| F51 | spec 01 §3.1 one amber threshold | Lane thresholds, and the waiting reason shown (D4). |
| F52 | spec 01 §3.2 intake steps | The optional bay step (D3). |

## Open questions for the client
- The lane thresholds.
- Whether a failed quality check needs a photo, or only notes.
- The usual reasons for taking a car off a bay, to offer as chips (W3 offers four placeholders).
- Whether "Boksda yer yoxdur" at intake is recorded, or only the absence of a bay (W3 records nothing).
- Whether a car with no bay may take an occupied bay, sending the other car outside (W3 allows it, after asking).
- Whether the shared tablets are iPads or Android, which decides whether a long press can vibrate.
