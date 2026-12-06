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

## W4–W5 as built (decisions Claude made inside D4, D7, D8, D9)

- **Lane thresholds (D4):** migration 0039 adds `job_board_lane_hours` = `{"intake": [2, 4], "waiting": [24, 72], "work": [8, 24], "ready": [2, 8]}` (hours, amber then red). **These are placeholders for the client.**
  - `laneThresholds` in `lib/jobs/board` reads it. A lane that is missing, or not two numbers with amber not above red, takes the old pair (`job_board_amber_hours`, `job_board_red_hours`). `boardData` returns one pair per lane.
  - "Gecikən" still means a red timer, now judged by the card's own lane.
- **Who a car waits on:** `waitingOn` in `lib/jobs/board`.
  - Management for a held job, whatever its status. Otherwise the warehouse (Baxış, Qiymətləndirmə), the client (Təsdiq gözləyir), parts (Hissə gözləyir) or the cashier (Təhvil verildi).
  - Nobody when the next step is the formen's. A ready car waiting to be collected is the formen's: its handover is next.
  - The card shows it inside the timer ("Anbar · 3 gün"). The timer keeps its tone icon, so colour is never alone (K5).
  - On a narrow lane the plate keeps the first line to itself. The timer moves beside the vehicle, which is cut first.
- **Why it waits (D9):**
  - **The reason:** the read model carries the reason typed for the last status change (`statusReason`). A system step stored as a translation key (`audit.workStarted`) is not a reason and reads as none (`typedReason`).
  - **On the card:** a third line, only when there is something to say: the parts reason, or "Keçmədi: …" for a failed check. It is cut to one line; the panel has it whole.
  - **In the panel:** the wait block shows "Səbəb: …" in place of the general hint.
  - **The history:** each status by its own name ("Hissə gözləyir", not "Təmir") with its typed reason. The last change (who, when) moved from the footer to the history's summary line, to give the body room.
- **A failed check needs a note:** `qualityCheck` refuses a failure without notes (`CheckNotesRequiredError`), so the usta is told what to fix.
  - The form asks "Nə uyğun deyil?" and makes it required only when "Uğursuz" is pressed. The browser's message and the server's refusal are both Azerbaijani, and the draft keeps the form (W1).
  - The dashboard photo stays required to fail (open question). Its missing-photo message now says that a failure needs it too: `PhotoTile` and the shared validation take a field's own `data-missing` message.
  - The failure is on the card and in the panel's footer, above "Keyfiyyət yoxlaması", until a check passes. It shows the notes, when and the usta.
- **A held car** gets "Rəhbərliyin qərarı gözlənilir" as its primary, before "Tapıntı əlavə et" (`primaryAction`). "Tapıntı əlavə et" stays in the menu.
- **What changed (D9) lives on the tablet only (`localStorage`):** what the formen last saw of each car (status, lead usta, bay, findings, hold, a passed or failed check). The server stores nothing new.
  - **A car counts as seen** when its panel opens. So does a car this tablet just changed: a move, a lead or service usta change, a bay, or a save on a recording screen.
  - **Marking:** a car that differs carries a blue edge and dot until it is opened. Its panel lists "Siz baxandan sonra: Baxış → Təsdiqləndi · Usta: Sabir · +1 tapıntı" under the header. A change that arrives while the panel is open is added to the list.
  - **New tablets:** a car never seen is "Lövhəyə yeni gəlib". A tablet's first visit (empty storage) marks nothing.
  - **Who:** the list does not say who made a change, since the history has that.
  - **The flash:** a 3 px blue ring for 2.4 s, holding before it fades (was a faint 1.6 s outline). Refreshes still wait for every finger to lift, so neither the flash nor the mark starts under one.
- **The strip:**
  - **"Gecikən" pressed** is dark red with its count readable (a rule as specific as the unpressed one, placed after it).
  - **At 1280 px it fits:** the chips are 15 px with tighter padding (1186 of 1212 px with the panel open and "Boksda deyil" shown). Narrower, it scrolls sideways with a fade on the right edge.
  - **"Bu gün təhvil"** opens `/tarixce?gun=bu-gun`, titled "Bu gün təhvil verilənlər", with "Bütün tarixçə" beside it. It lists the jobs not cancelled whose car left (handed over, closed or released) and whose last step was today. These are the same jobs the chip counts (tested).
- **Ustalar:**
  - **Load:** only cars an usta can work on now count (`ustaCanWork`): the inspection (Qəbul) and the approved repair (Təsdiqləndi, Təmirdə), never a held job. His other cars are listed apart and muted ("3 maşın gözləyir"), so an usta can be "Boşdur".
  - **Order:** free ustas first, then by name in Azerbaijani order.
  - **Layout:** each car is one line.
- **The job's home (D7):**
  - **Where saves land:** every recording screen (finding, correction, the service's ustas, old part, quality check, handover) returns to `/isler?id=<job>&ok=<what>`. The panel says once what was saved (the handover with its act number), then drops `ok` from the address. A refusal still returns to the form.
  - **The bar:** each recording screen names the car by its plate ("Nömrəsiz …VIN6" without one), and its back link opens the panel. So do both sticker screens; from the panel, printing returns to it (B7).
  - **The old card still works:** its own actions (start work, send to the warehouse, cancel, the lead) stay where they were, but the forms it opens come back to the panel too. The panel is the job's home.
  - **Jump chips:** "Tapıntılar 2 · İşlər 3 · Hissələr 1" sit under the header (44 px tall, counts once loaded) and scroll the body to the section. The scroll is instant under reduced motion. The services section is now always shown, with "Hələ iş planlaşdırılmayıb." when empty.
  - **Scroll cue:** a thin visible scrollbar where the browser draws one, and a fade over the body's bottom edge while more is below.
  - **During repair:** "Köhnə hissə" and "Əlavə tapıntı" are buttons beside the menu, which becomes "⋯" ("Digər əməllər" to screen readers). The menu no longer repeats them. "Əlavə tapıntı" is the user's word; the form it opens keeps its title "Əlavə qüsur".
- **Labels (D8):**
  - "Keyfiyyət yoxlaması" is the move that opens the checklist.
  - **Paid and unpaid** differ by icon and words, on the handover screen ("Ödənilib" ✓ / "Ödənilməyib: maşın ödənişsiz təhvil verilir…" ⚠) and in a new "Ödəniş" row of the panel (Hazır, Ödənildi, Təhvil verildi).
  - **"Dəyiş"** now only reassigns: the lead and the bay in the panel, and the usta line on forms. The lock is "Kilidlə" (W2).
- **D10:** nothing was left open after W1. The only addition here is the quality check's Azerbaijani messages.
- **Left for later:**
  - Who made each change, in the "what changed" list.
  - A per-wait threshold inside "Gözləyir" (warehouse, client and parts share one).
  - Keeping the time spent before a status change (the timer still restarts).
  - A part-arrived signal (milestone 5).
  - HAZIR still refuses with the general "conditions" message while a part added during repair is unsettled (0031). The quality check then returns to its form with the draft kept.

### Taps after W4–W5 (walked on the dev server, 1280×800; each journey counted as its walkthrough did: a photo is 3 taps in C's journey 6, 1 in D's journeys 7 and 8)

| Journey | Synthesis "today" | After |
| --- | --- | --- |
| 6 Extra work and an old part, the car open | 21 (11 + 10) | 16: finding 9 ("Əlavə tapıntı" 1, what 1, photo 3, service 1, part and unit 2, "Saxla" 1; no usta pick since W2), old part 7 ("Köhnə hissə" 1, part 1, photo 3, fate 1, "Saxla" 1). The menu taps and the 4 taps back to the car are gone. |
| 7 QC fails, then passes | 18 and 1 wasted, 3 page changes | 14 and one typed note: fail 7 (open 1, 3 ticks, photo 1, note 1, "Uğursuz" 1), back to the car 0, pass 7 (open 1, 4 ticks, photo 1, "Uğurlu" 1), back to the board 0; 2 page changes |
| 8 Handover | 6 + 1 | 3 from the open panel, or 4 from the board (card, "Təhvil ver", signature, "Təhvil ver"); the driver comes from intake (W1), and it lands on the board |
| 10 End of day, 12 late cars | about 36 and 12 scrolls, no reasons | 1 ("Gecikən"). Whom each waits on is beside its timer, and the parts reason or failed check is on the card. Opening one to read more is 1 more tap with no scroll (the footer holds the reason), so 13 at most. Fewer cars are red: each lane has its own thresholds. "Bu gün təhvil" is 1 tap to today's handovers. |

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck`, `pnpm db:check` | clean |
| P2 | `pnpm test` (W4: `lib/jobs/board.test.ts`, `lib/jobs/changes.test.ts`) | lane thresholds and their fallback; who a car waits on; what an usta can work on; a held car's primary; a failed check's flag; what changed since last seen |
| P3 | `pnpm test:db` (W2: `tests/db/lead.db.test.ts`; W3: `tests/db/bays.db.test.ts`; W4: `tests/db/board-truth.db.test.ts`) | records default to the lead; a service's ustas checked against the set shown, a reason on removal, the split cleared; a lead change with the services that follow, refused when stale, undone exactly; `swapBays` (both cars move, refused when either moved); assignments refused when stale; an empty finding saves nothing; the lane-threshold setting and its fallback; the waiting reason on the card and in the history; a failed check refused without notes, its notes on the card and in the panel until a pass; Ustalar's load; today's handovers equal the board's count |
| P4 | `pnpm test:e2e` (W1: `e2e/tablet-nothing-lost.spec.ts`; W2: `e2e/tablet-lead.spec.ts`; W3: `e2e/tablet-bays.spec.ts`; W4–W5: `e2e/tablet-home.spec.ts`) | each phase's journey replayed: a refused save keeps the form; resume after the lock; offline guard; intake with the lead and a bay; a service's ustas changed in the panel; drag-and-hold to a free bay and a swap; the plate in the bar; going back or saving a recording screen returns to the open card; jump chips; a failed check's notes on the card and in the panel; "Bu gün təhvil" opens today's handovers |
| P5 | Tap counts after, for journeys 2, 3, 6, 7, 8 and 10; screenshots at 1280×800 | fewer taps than the synthesis's "today" column |

## Spec updates needed (Aykhan; Claude doesn't edit spec/)

| # | Spec text | This plan does |
| --- | --- | --- |
| F50 | spec 01 §3.5–3.6 "Select the mechanic" per finding and service | One lead per job, defaulting into every record; others added per service (D1). |
| F51 | spec 01 §3.1 one amber threshold | Lane thresholds, and the waiting reason shown (D4). |
| F52 | spec 01 §3.2 intake steps | The optional bay step (D3). |
| F53 | spec 01 §3.7 quality check: a checklist and a dashboard photo; a failure is not described | A failed check needs a note, shown on the card and in the panel until a check passes (W4). |

## Open questions for the client
- The lane thresholds (0039 seeds placeholders: Qəbul 2/4 h, Gözləyir 24/72 h, Təmirdə 8/24 h, Hazır 2/8 h), and whether the waits inside Gözləyir (warehouse, client, parts) need thresholds of their own.
- Whether a failed quality check needs a photo, or only notes.
- The usual reasons for taking a car off a bay, to offer as chips (W3 offers four placeholders).
- Whether "Boksda yer yoxdur" at intake is recorded, or only the absence of a bay (W3 records nothing).
- Whether a car with no bay may take an occupied bay, sending the other car outside (W3 allows it, after asking).
- Whether the shared tablets are iPads or Android, which decides whether a long press can vibrate.
