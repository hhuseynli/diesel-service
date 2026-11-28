# Plan 04b: Several mechanics per service, and how mechanics are paid

Status: ACCEPTED 2026-11-28 (the user's rules below; the rest decided by Claude, as Aykhan asked). Branch `m4b-ustas-pay`, based on `m4-formen-tablet`; rebased onto main once PR 4 merges.

Sources:
- intent/00 "Mechanic: … paid salary plus a percentage, so their recommendations must be reviewable";
- RISKS.md R2 (the mechanic earns a percentage of what they recommend) and R3 (mechanics have no login);
- spec/01 §3.6 (the planned work and its mechanic) and §1;
- skills `audit-rules` and `azerbaijani-ui`;
- plan/04 (the tablet), C13 and C24 (who did the work changes only until HAZIR).

## Context

A service on a job had one mechanic. In the workshop a job is often done by an usta and an apprentice together, and an usta's pay depends on the services he works on: salary, salary plus commission, or commission only. No spec covers pay yet (spec updates F40–F42).

Prices for services arrive with the warehouse's estimate in milestone 5. This plan builds everything the commission needs except the price: who worked on each service and in what shares, each usta's pay scheme, and the calculation. The monthly statement shows the services each usta finished, with their shares; its amounts fill in once services are priced.

## Decisions

| # | Decision |
| --- | --- |
| U1 | **A service has one or more ustas.** The formen picks them on the tablet when he records the service, and can change them until the job is HAZIR (as C24). An usta taken off a service is ended with a reason, never deleted. (User.) |
| U2 | **The admin sets the split** for each service with more than one usta, as percentages that add up to 100. Until then the ustas share equally, and the service is listed as "bölgü təyin edilməyib" for the admin. A service with one usta needs no split. (User.) |
| U3 | **Pay schemes:** SALARY (monthly salary), SALARY_COMMISSION (salary plus a commission rate), COMMISSION (rate only). One rate per usta for every service. A scheme takes effect from a date and history is kept; it can't be dated before the first day of the current month in Baku, so pay already worked out stays as it was. (User, and Claude for the date rule.) |
| U4 | **Commission per service** = the service's price without VAT, after any discount × the usta's share × his rate on the day the work was done, rounded half up to the qəpik once per service. Parts never count. (User.) |
| U5 | **The work is done** when the job first reaches HAZIR (its quality check passed); that date decides the month. A job cancelled (LEGV) after HAZIR earns nothing. (User for HAZIR; Claude for the first time and for LEGV.) |
| U6 | **Who sets pay and splits:** MANAGEMENT (and the owner). Writes are enforced in lib and by the database; reads are management's screens only (`/idare`, SET_PAY), as the database has no row-level read rules yet. The formen clears a split only by changing a service's ustas while the work is open; after that only management changes it. Mechanics and the formen never see pay. (Claude.) |
| U7 | **The job's own mechanic** (`job_orders.mechanic_id`, "Təmirçi" on the board) stays: the usta responsible for the car. `planned_services.mechanic_id` is superseded by `service_mechanics`; existing values are copied over and the database refuses any change to the column (0035). (Claude.) |
| U8 | **The monthly statement is a live view until pay months are closed**, which comes with payroll in the accounting milestones. Until then a month already looked at can still change: a job sent back from HAZIR to TEMIRDE can have its ustas changed again (still counted in the month of its first HAZIR), management can change a finished service's split, and a job cancelled after HAZIR leaves the statement. Closing a month will freeze its services, splits and schemes. The screen promises only what holds now: a scheme can't be dated before this month. (Claude, from review.) |

## Tables (schema in `db/schema/pay.ts`; migration generated, guards hand-written)

| Table | Columns | Rules |
| --- | --- | --- |
| `service_mechanics` | planned_service_id FK, mechanic_id FK users, share NUMERIC(5,2) null, ended_at, ended_by, end_reason | One active row per service and usta; a service keeps at least one (deferred check, 0035). Changes to one service are serialised by locking its `planned_services` row (0035). Ending sets all three end columns, once, with a reason. Inserted and ended only while the job is QEBUL–TEMIRDE (DM001). The usta holds MECHANIC (`mechanic_is_mechanic`). Only `share` and the end columns change; a share is set only by MANAGEMENT or OWNER (DM007), and cleared by anyone who changes the service's ustas. At commit, a service's active shares are all empty, or all set and adding up to 100 (deferred constraint trigger). |
| `mechanic_pay_schemes` | user_id FK, kind, monthly_salary NUMERIC(14,2) null, commission_rate NUMERIC(5,2) null, effective_from date | Append-only. kind ∈ SALARY, SALARY_COMMISSION, COMMISSION; salary > 0 exactly when kind has a salary; 0 < rate ≤ 100 exactly when kind has commission. UNIQUE(user_id, effective_from). effective_from ≥ the first day of the current Baku month. Written by MANAGEMENT or OWNER, for a user holding MECHANIC. |

Both get `stamp_created`, `audit_row`, `forbid_delete`, `forbid_truncate`; the app role has SELECT and INSERT, and UPDATE on `service_mechanics` only.

## lib

- `lib/intake`: `addPlannedService(tx, jobId, { description, mechanicIds })` writes the service and its ustas; `setServiceMechanics(tx, serviceId, mechanicIds, reason)` adds and ends ustas (a reason is required when one is ended).
- `lib/payroll`:
  - `setPayScheme(tx, userId, { kind, monthlySalary?, commissionRate?, effectiveFrom })`;
  - `setServiceSplit(tx, serviceId, shares)` (percentages per usta, adding up to 100);
  - `payOverview(db, month)`: each usta's scheme in force and the services he finished that month, with his share, the split's state and, once services are priced, the commission;
  - `serviceCommission({ netPrice, share, rate, ustas })`, the U4 arithmetic (an unset split divides by the number of ustas), using `Money.mulRates`; `equalShare(n)` for display;
  - each finished service carries the usta's commission rate on the day it was done; an usta who has left still appears in the months he worked.
- `lib/money`: `Money.mulRates(rates, divideBy)` multiplies by several percentages with a single rounding; `Rate.formatAz()`.

## Screens

Labels use the glossary's "təmirçi" (azerbaijani-ui); the workshop says "usta".

- **Tablet, finding form:** "Bu işi görən təmirçilər", several as chips, the job's mechanic preselected; none ticked means the finding's mechanic.
- **Tablet, job card:** each service lists its mechanics, with "Təmirçiləri dəyiş" until HAZIR (a reason when one is taken off; at least one stays).
- **Office, `/idare/ustalar`** (MANAGEMENT, OWNER): every usta with his scheme in force and any later one, a form for a new scheme, and the finished services of a month (month by month) with his share.
- **Office, `/idare/bolgu`:** services with more than one usta on jobs that are open or moved in the last 60 days, unset splits first; shares are entered per service, and "Bərabər böl" goes back to equal shares.
- The home page links to both for management.

## Order of work

1. Commit this plan.
2. Schema and generated migration; hand-written guards and the copy from `planned_services.mechanic_id`; catalog test.
3. `lib/money.mulRates`, `lib/payroll`, `lib/intake` changes, with unit and database tests.
4. Tablet screens, then the office screens; messages.
5. Lint, typecheck, all suites; update the demo data; verifier and spec-checker; PR.

## Risks

- **R2 grows:** with commission on every service, the usta who recommends work earns from it. The split and the scheme history make each usta's earnings reviewable; the analytics R2 asks for come later.
- **A split set before an usta is added or taken off** would no longer add up to 100. So the formen is never blocked, changing a service's ustas clears its split in the same transaction; the service goes back to "bölgü təyin edilməyib" and the admin sets it again (the audit log keeps the old one).
- **Prices:** U4 needs the service's net price per labour line. Milestone 5 must keep that price per planned service (or link the estimate's labour line to it).

## Spec updates needed (Aykhan; Claude doesn't edit spec/)

| # | Spec text | This plan does |
| --- | --- | --- |
| F40 | spec 01 §2 `planned_services` (one `mechanic_id`) and §1 ("stores both recorded_by and mechanic_id"); §3.6 "Add planned services" has no mechanic | Several ustas per service, with shares set by management (U1, U2); `service_mechanics` replaces the column (U7). §3.7 needs "Təmirçiləri dəyiş" with its reason. |
| F41 | No spec for mechanic pay (intent/00 "salary plus a percentage") | Pay schemes, commission and the office screens `/idare/ustalar` and `/idare/bolgu` (U3–U8); needs a spec section, including when a month closes (U8). |
| F42 | spec 00 §10, row "Manage users and settings: Owner" | Pay schemes and splits are set by management as well as the owner (U6, SET_PAY); the matrix needs a row for them. |
| F43 | RISKS.md R2 | Commission is now on every service, so the recommending usta earns from it: R2's text and status need updating (mitigations: split, scheme history, audit). |
| F44 | RISKS.md R3 and spec 01 §7 | With no mechanic logins, the formen alone decides who is on each service, and so who earns; equal shares are the default until management reviews. R3 should say so. |

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck` | clean |
| P2 | `pnpm db:check` | append-only migrations; schema matches |
| P3 | `pnpm test` (`lib/money`, `lib/payroll`) | `mulRates` rounds once; the commission arithmetic, including a discount and a split |
| P4 | `tests/db/catalog.db.test.ts` | the new tables have their grants and triggers |
| P5 | `tests/db/pay.db.test.ts`, `tests/db/intake-review.db.test.ts` | several ustas per service and at least one; only mechanics; not added or taken off after HAZIR; ending needs a reason and happens once; shares add up to 100 and only management (or the owner) sets them; changing ustas clears the split, and after HAZIR only management clears it; the old mechanic column is refused; pay schemes are append-only, management only, mechanics only, valid per kind, not back-dated or twice a day; audit rows carry user and reason; `payOverview` lists finished services in the month of first HAZIR, not unfinished or cancelled ones, keeps an usta who left, and carries each service's rate on its day. Not proven: the Baku month boundary and a HAZIR → TEMIRDE → HAZIR across months (the test clock is the database's `now()`). |
| P6 | `pnpm test:e2e` | the tablet records a service with two ustas and changes them |
