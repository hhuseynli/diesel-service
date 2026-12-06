# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Next.js (App Router) with server actions, next-intl, Drizzle on PostgreSQL 16, plain CSS in
`app/globals.css`. No UI or motion libraries. Installed as a PWA on the workshop tablet.

## What it is

The operations system of one auto service in Baku: job orders from intake to handover, the
warehouse, sales and, later, the accounts. It replaces paper forms, WhatsApp messages and 1C.
Every event is recorded once, by the person responsible for it, and flows into documents, stock
and payments. Source: `intent/00-backbone.md`.

- **Legal entity:** Highest Service MMC issues every document (work orders, acts, invoices).
  Diesel Motors is the brand on screens and marketing only.
- **The spine is the job order** (iş sifarişi): one visit of one car. Photos, findings, parts,
  estimates, handover and payment attach to it.
- **Vehicles are identified by VIN.** Plates change; a plate is the big readable label, never
  the key.

## Users

| Who | Where | Job |
| --- | --- | --- |
| **Formen** (primary on the tablet) | Standing in the workshop, landscape tablet shared by everyone, bright and noisy, often with dirty or gloved hands; frequent short glances | Receives cars, records what the ustas find, moves jobs through the workshop, does the quality check and the handover |
| **Ustalar** (mechanics) | No login yet; the formen records for them on the one tablet | Inspect and repair; paid salary and/or commission per service |
| **Rəhbərlik** (management), owner | Office PC, sometimes the same board on a desktop | Approve warehouse and sales documents; watch workload |
| Anbardar, kassir, mühasib | Office PC | Warehouse, cash and bank payments (later milestones) |
| Clients | Phone, by message | Approve estimates, collect the car (later milestones) |

## Fleet and volume (owner, 2026-12-06)

- **About 16 vehicles a day, 6–7 in the workshop at a time.** Mostly light and medium trucks and vans, plus cars.
- **Main models:**
  - **Mercedes-Benz:** Sprinter, Atego, Axor, E-Class, C-Class.
  - **Isuzu:** NKR55, NPR66, NPR75, NQR, NMR85.
  - **Ford:** Transit, Transit Custom, Transit Connect, Fusion.
  - **Mitsubishi:** L200 (written "R200"; to confirm), Canter.
  - **Hyundai:**
    - H100;
    - HD35, HD45 (written "H45"; to confirm), HD65, HD72, HD78, Mighty, EX8, EX9 (the HD and EX names are the Mighty's export names);
    - HD120, County;
    - Elantra, Sonata, Grandeur, Accent.
  - **Toyota:** Corolla, Land Cruiser Prado, Camry.
  - **Others:** Renault Megane, Fiat Doblo, Infiniti FX37, Lada Largus.
- **Workshop spellings** such as "Ateko", "Aksur" and "Larguse" are read as the models above (`lib/vehicles/models.ts`).

## Terminology

Azerbaijani only. "Formen" for the foreman; **"Usta" for a mechanic** (user decision
2026-12-06; replaces "Təmirçi"). The rest of the glossary is in `.claude/skills/azerbaijani-ui`.

## Constraints

- Nothing is deleted; cancelling is a status with a reason. Approved documents are locked.
- Who may move a job into which status is fixed by role (`lib/permissions`): the formen moves
  only his own steps; the warehouse, management, the client and the cashier move theirs.
- Timestamps come from the database. Every record shows who and when.
- Touch targets at least 44 px (48 on the tablet's main actions); nothing the formen must read
  under 14 px.
- One shared tablet today; a tablet per usta may come later. Nothing may assume it.

## Undecided (ask the client)

- Stage time thresholds (amber and red), per stage or one for all.
- The number and layout of bays and lifts.
- Which actions need a reason or a confirmation beyond those the database requires.
