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
| U6 | **Who sets pay and splits:** MANAGEMENT (and the owner), enforced in lib and by the database. Mechanics and the formen never see pay. (Claude.) |
| U7 | **The job's own mechanic** (`job_orders.mechanic_id`, "Təmirçi" on the board) stays: the usta responsible for the car. `planned_services.mechanic_id` is superseded by `service_mechanics`; existing values are copied over and the column is no longer written. (Claude.) |

## Tables (schema in `db/schema/pay.ts`; migration generated, guards hand-written)

| Table | Columns | Rules |
| --- | --- | --- |
| `service_mechanics` | planned_service_id FK, mechanic_id FK users, share NUMERIC(5,2) null, ended_at, ended_by, end_reason | One active row per service and usta. Ending sets all three end columns, once, with a reason. Inserted and ended only while the job is QEBUL–TEMIRDE (DM001). The usta holds MECHANIC (`mechanic_is_mechanic`). Only `share` and the end columns change; a share is set only by MANAGEMENT or OWNER (DM007), and cleared by anyone who changes the service's ustas. At commit, a service's active shares are all empty, or all set and adding up to 100 (deferred constraint trigger). |
| `mechanic_pay_schemes` | user_id FK, kind, monthly_salary NUMERIC(14,2) null, commission_rate NUMERIC(5,2) null, effective_from date | Append-only. kind ∈ SALARY, SALARY_COMMISSION, COMMISSION; salary > 0 exactly when kind has a salary; 0 < rate ≤ 100 exactly when kind has commission. UNIQUE(user_id, effective_from). effective_from ≥ the first day of the current Baku month. Written by MANAGEMENT or OWNER, for a user holding MECHANIC. |

Both get `stamp_created`, `audit_row`, `forbid_delete`, `forbid_truncate`; the app role has SELECT and INSERT, and UPDATE on `service_mechanics` only.

## lib

- `lib/intake`: `addPlannedService(tx, jobId, { description, mechanicIds })` writes the service and its ustas; `setServiceMechanics(tx, serviceId, mechanicIds, reason)` adds and ends ustas (a reason is required when one is ended).
- `lib/payroll`:
  - `setPayScheme(tx, userId, { kind, monthlySalary?, commissionRate?, effectiveFrom })`;
  - `setServiceSplit(tx, serviceId, shares)` (percentages per usta, adding up to 100);
  - `payOverview(db, month)`: each usta's scheme in force and the services he finished that month, with his share, the split's state and, once services are priced, the commission;
  - `serviceCommission({ netPrice, share, rate })`, the U4 arithmetic, using `Money.mulRates` (one rounding).
- `lib/money`: `Money.mulRates(...rates)` multiplies by several percentages with a single rounding.

## Screens

- **Tablet, finding form:** "Bu işi görən ustalar", several ustas as chips, the job's mechanic preselected.
- **Tablet, job card:** each service lists its ustas, with "Ustaları dəyiş" until HAZIR (a reason when one is taken off).
- **Office, `/idare/ustalar`** (MANAGEMENT, OWNER): every usta with his scheme in force, a form for a new scheme, and the current month's finished services per usta.
- **Office, `/idare/bolgu`:** services with more than one usta, open or finished in the last 60 days, unset splits first; the shares are entered per service.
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
| F40 | spec 01 §3.6 "Select the mechanic" for a service (one) | Several ustas per service, with shares set by management (U1, U2). |
| F41 | No spec for mechanic pay (intent/00 "salary plus a percentage") | Pay schemes and commission rules U3–U6; needs a spec section, with the permission in spec 00 §10. |
| F42 | spec 00 §3 `planned_services` | `service_mechanics` replaces the single mechanic column (U7). |

## Proof

| # | Command or test | Proves |
| --- | --- | --- |
| P1 | `pnpm lint && pnpm typecheck` | clean |
| P2 | `pnpm db:check` | append-only migrations; schema matches |
| P3 | `pnpm test` (`lib/money`, `lib/payroll`) | `mulRates` rounds once; the commission arithmetic, including a discount and a split |
| P4 | `tests/db/catalog.db.test.ts` | the new tables have their grants and triggers |
| P5 | `tests/db/pay.db.test.ts` | several ustas per service; only ustas; not after HAZIR; ending needs a reason and happens once; shares add up to 100 and only management sets them; changing ustas clears the split; pay schemes are append-only, management only, mechanics only, valid per kind, not back-dated; `payOverview` lists a usta's finished services in the month of first HAZIR, not cancelled ones |
| P6 | `pnpm test:e2e` | the tablet records a service with two ustas and changes them |
