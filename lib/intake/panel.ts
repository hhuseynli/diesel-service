import { sql } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/types";
import { laneThresholds, ustaCanWork, type LaneThresholds } from "@/lib/jobs/board";
import type { JobStatus } from "@/lib/jobs/types";
import { getSetting } from "@/lib/settings";
import type { PictureCredit } from "@/lib/vehicles/credit";
import { pictureCreditFor } from "@/lib/vehicles/model-images";

// Read models for the formen panel (plan 04c): the board, a card's detail panel, the bay
// map and the sidebar's lists. Reads only.

export interface PanelCard {
  id: string;
  number: string;
  status: JobStatus;
  vin: string;
  plate: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  client: string;
  mechanic: string | null;
  findings: number;
  held: boolean;
  checked: boolean;
  carReleased: boolean;
  bay: string | null;
  /** When the job reached its status; a newer value than last seen means it changed. */
  since: string;
  minutesInStatus: number;
  /**
   * The reason typed for the job's last status change, such as which part is missing for
   * "Hissə gözlənilir" (plan 04d, D9); null when none was typed.
   */
  statusReason: string | null;
  /** The last quality check failed, and none has passed since (plan 04d, D9). */
  qcFailed: boolean;
  /** What the failed check found, as the formen wrote it. */
  qcNotes: string | null;
}

export interface Bay {
  id: string;
  code: string;
  name: string;
  kind: "LIFT" | "BAY";
  col: number;
  row: number;
  colSpan: number;
  rowSpan: number;
  jobId: string | null;
}

export interface BoardData {
  cards: PanelCard[];
  /** Each lane's amber and red, in hours (plan 04d, D4). */
  thresholds: LaneThresholds;
  bays: Bay[];
}

/**
 * A status event's reason as the formen typed it. Steps the system names itself are
 * stored as a translation key (`audit.workStarted`); they say no more than the status.
 */
export function typedReason(reason: string | null): string | null {
  const text = reason?.trim();
  return text && !text.startsWith("audit.") ? text : null;
}

/** The board's thresholds: `job_board_lane_hours`, else the old pair for every lane. */
export async function boardThresholds(db: Db | Tx): Promise<LaneThresholds> {
  const fallback = {
    amberHours: await setting(db, "job_board_amber_hours", 24),
    redHours: await setting(db, "job_board_red_hours", 48),
  };
  return laneThresholds(await getSetting(db, "job_board_lane_hours"), fallback);
}

async function setting(db: Db | Tx, key: string, fallback: number): Promise<number> {
  const { rows } = await db.execute<{ v: number | null }>(sql`
    SELECT (s.value #>> '{}')::numeric AS v FROM settings s
     WHERE s.key = ${key} AND s.effective_from <= now()
     ORDER BY s.effective_from DESC LIMIT 1`);
  return Number(rows[0]?.v ?? fallback);
}

/**
 * The board (K3): every job whose car is in the workshop, plus jobs that left or closed
 * today (Baku time), longest in their status first; the thresholds (K5) and the bays (K9).
 */
export async function boardData(db: Db | Tx): Promise<BoardData> {
  const { rows } = await db.execute<{
    id: string;
    number: string;
    status: JobStatus;
    vin: string;
    plate: string | null;
    make: string | null;
    model: string | null;
    year: number | null;
    client: string;
    mechanic: string | null;
    findings: number;
    held: boolean;
    checked: boolean;
    car_released: boolean;
    bay: string | null;
    since: string;
    minutes: number;
    reason: string | null;
    qc_failed: boolean;
    qc_notes: string | null;
  }>(sql`
    WITH jobs AS (
      -- Only cars on site and jobs that moved today, so the read stays small as years of
      -- closed jobs pile up; their last event time is taken after that filter.
      SELECT j.*, (SELECT max(e.at) FROM job_status_events e WHERE e.job_order_id = j.id) AS since
        FROM job_orders j
       WHERE j.status <> 'LEGV'
         AND ((j.status <> 'BAGLANDI' AND NOT j.car_released)
              OR EXISTS (SELECT 1 FROM job_status_events e
                          WHERE e.job_order_id = j.id
                            AND e.at >= (baku_date()::timestamp AT TIME ZONE 'Asia/Baku')))
    )
    SELECT j.id, j.number, j.status, j.vin_snapshot AS vin,
           coalesce(vp.plate_display, j.plate_snapshot) AS plate,
           v.make, v.model, v.year, c.name AS client, m.full_name AS mechanic,
           (SELECT count(*) FROM inspection_findings f WHERE f.job_order_id = j.id)::int AS findings,
           coalesce(j.contract_decision = 'HOLD_FOR_MANAGEMENT', false) AS held,
           EXISTS (SELECT 1 FROM quality_checks q WHERE q.job_order_id = j.id AND q.passed) AS checked,
           j.car_released, b.code AS bay, j.since::text AS since,
           floor(extract(epoch FROM now() - j.since) / 60)::int AS minutes,
           (SELECT e.reason FROM job_status_events e WHERE e.job_order_id = j.id
             ORDER BY e.seq DESC LIMIT 1) AS reason,
           coalesce(NOT lq.passed, false) AS qc_failed,
           CASE WHEN NOT lq.passed THEN lq.notes END AS qc_notes
      FROM jobs j
      JOIN vehicles v ON v.id = j.vehicle_id
      JOIN contragents c ON c.id = j.contragent_id
      LEFT JOIN vehicle_plates vp ON vp.vehicle_id = v.id AND vp.status = 'ACTIVE'
      LEFT JOIN users m ON m.id = j.mechanic_id
      LEFT JOIN bay_assignments ba ON ba.job_order_id = j.id AND ba.ended_at IS NULL
      LEFT JOIN workshop_bays b ON b.id = ba.bay_id
      -- The latest quality check: a failure stays on the card until one passes (D9).
      LEFT JOIN LATERAL (SELECT q.passed, q.notes FROM quality_checks q
                          WHERE q.job_order_id = j.id
                          ORDER BY q.created_at DESC, q.id DESC LIMIT 1) lq ON true
     WHERE (j.status <> 'BAGLANDI' AND NOT j.car_released) OR baku_date(j.since) = baku_date()
     ORDER BY minutes DESC, j.number`);
  const bays = await db.execute<{
    id: string;
    code: string;
    name: string;
    kind: "LIFT" | "BAY";
    col: number;
    row: number;
    col_span: number;
    row_span: number;
    job_id: string | null;
  }>(sql`
    SELECT b.id, b.code, b.name, b.kind, b.col, b.row, b.col_span, b.row_span, a.job_order_id AS job_id
      FROM workshop_bays b
      LEFT JOIN bay_assignments a ON a.bay_id = b.id AND a.ended_at IS NULL
     WHERE b.is_active
     ORDER BY b.row, b.col`);
  return {
    cards: rows.map((r) => ({
      id: r.id,
      number: r.number,
      status: r.status,
      vin: r.vin,
      plate: r.plate,
      make: r.make,
      model: r.model,
      year: r.year,
      client: r.client,
      mechanic: r.mechanic,
      findings: r.findings,
      held: r.held,
      checked: r.checked,
      carReleased: r.car_released,
      bay: r.bay,
      since: r.since,
      minutesInStatus: r.minutes,
      statusReason: typedReason(r.reason),
      qcFailed: r.qc_failed,
      qcNotes: r.qc_notes,
    })),
    thresholds: await boardThresholds(db),
    bays: bays.rows.map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      kind: b.kind,
      col: b.col,
      row: b.row,
      colSpan: b.col_span,
      rowSpan: b.row_span,
      jobId: b.job_id,
    })),
  };
}

export interface BayChoice extends Bay {
  /** The car on the bay, if any: its plate and step, so the formen knows who may leave. */
  plate: string | null;
  status: JobStatus | null;
}

/** The bays in use with the car on each, for the last intake step (plan 04d, D3). */
export async function bayChoices(db: Db | Tx): Promise<BayChoice[]> {
  const { rows } = await db.execute<{
    id: string;
    code: string;
    name: string;
    kind: "LIFT" | "BAY";
    col: number;
    row: number;
    col_span: number;
    row_span: number;
    job_id: string | null;
    plate: string | null;
    status: JobStatus | null;
  }>(sql`
    SELECT b.id, b.code, b.name, b.kind, b.col, b.row, b.col_span, b.row_span,
           a.job_order_id AS job_id, coalesce(vp.plate_display, j.plate_snapshot) AS plate,
           j.status
      FROM workshop_bays b
      LEFT JOIN bay_assignments a ON a.bay_id = b.id AND a.ended_at IS NULL
      LEFT JOIN job_orders j ON j.id = a.job_order_id
      LEFT JOIN vehicle_plates vp ON vp.vehicle_id = j.vehicle_id AND vp.status = 'ACTIVE'
     WHERE b.is_active
     ORDER BY b.row, b.col`);
  return rows.map((b) => ({
    id: b.id,
    code: b.code,
    name: b.name,
    kind: b.kind,
    col: b.col,
    row: b.row,
    colSpan: b.col_span,
    rowSpan: b.row_span,
    jobId: b.job_id,
    plate: b.job_id ? (b.plate ?? null) : null,
    status: b.status,
  }));
}

export interface JobPanel {
  id: string;
  vehicleId: string;
  number: string;
  status: JobStatus;
  vin: string;
  plate: string | null;
  vehicle: string;
  year: number | null;
  client: { name: string; phone: string | null; kind: "FIZIKI" | "HUQUQI" };
  mechanic: { id: string; name: string } | null;
  complaints: string | null;
  km: number | null;
  frontPhotoId: string | null;
  /**
   * Without an intake photo the panel shows the model's picture; when that is a Wikimedia
   * Commons photo, its credit is shown under it (plan 04f, M3).
   */
  pictureCredit?: PictureCredit | null;
  bay: { id: string; code: string; name: string } | null;
  held: boolean;
  checked: boolean;
  /**
   * The last quality check, when it failed and none has passed since (plan 04d, D9): what
   * it found, when, and the usta it names.
   */
  failedCheck: { notes: string | null; at: string; usta: string | null } | null;
  /** Each status the job reached, oldest first, with the reason typed for it (D9). */
  events: { to: JobStatus; at: string; by: string; reason: string | null }[];
  findings: { id: string; description: string; mechanic: string; photoIds: string[] }[];
  /** Each service with its ustas now, in the order they joined (plan 04b, U1). */
  services: { id: string; description: string; ustas: { id: string; name: string }[] }[];
  parts: {
    id: string;
    description: string;
    quantity: string;
    unit: string | null;
    status: string;
  }[];
}

/** One card's detail panel (K8). */
export async function jobPanel(db: Db | Tx, jobId: string): Promise<JobPanel | null> {
  const { rows } = await db.execute<{
    id: string;
    vehicle_id: string;
    number: string;
    status: JobStatus;
    vin: string;
    plate: string | null;
    make: string | null;
    model: string | null;
    year: number | null;
    client: string;
    phone: string | null;
    kind: "FIZIKI" | "HUQUQI";
    mechanic_id: string | null;
    mechanic: string | null;
    complaints: string | null;
    km: number | null;
    front: string | null;
    bay_id: string | null;
    bay_code: string | null;
    bay_name: string | null;
    held: boolean;
    checked: boolean;
  }>(sql`
    SELECT j.id, j.vehicle_id, j.number, j.status, j.vin_snapshot AS vin,
           coalesce(vp.plate_display, j.plate_snapshot) AS plate, v.make, v.model, v.year,
           c.name AS client, c.phone, c.kind, j.mechanic_id, m.full_name AS mechanic, j.complaints,
           (SELECT r.value_km FROM odometer_readings r WHERE r.job_order_id = j.id) AS km,
           (SELECT p.attachment_id FROM intake_photos p
             WHERE p.job_order_id = j.id AND p.slot = 'FRONT') AS front,
           b.id AS bay_id, b.code AS bay_code, b.name AS bay_name,
           coalesce(j.contract_decision = 'HOLD_FOR_MANAGEMENT', false) AS held,
           EXISTS (SELECT 1 FROM quality_checks q WHERE q.job_order_id = j.id AND q.passed) AS checked
      FROM job_orders j
      JOIN vehicles v ON v.id = j.vehicle_id
      JOIN contragents c ON c.id = j.contragent_id
      LEFT JOIN vehicle_plates vp ON vp.vehicle_id = v.id AND vp.status = 'ACTIVE'
      LEFT JOIN users m ON m.id = j.mechanic_id
      LEFT JOIN bay_assignments ba ON ba.job_order_id = j.id AND ba.ended_at IS NULL
      LEFT JOIN workshop_bays b ON b.id = ba.bay_id
     WHERE j.id = ${jobId}`);
  const j = rows[0];
  if (!j) return null;

  const events = await db.execute<{ to: JobStatus; at: string; by: string; reason: string | null }>(
    sql`SELECT e.to_status AS "to", e.at::text AS at, u.full_name AS by, e.reason
          FROM job_status_events e JOIN users u ON u.id = e.user_id
         WHERE e.job_order_id = ${jobId} ORDER BY e.seq`,
  );
  const checks = await db.execute<{
    passed: boolean;
    notes: string | null;
    at: string;
    usta: string | null;
  }>(sql`
    SELECT q.passed, q.notes, q.created_at::text AS at, u.full_name AS usta
      FROM quality_checks q LEFT JOIN users u ON u.id = q.mechanic_id
     WHERE q.job_order_id = ${jobId} ORDER BY q.created_at DESC, q.id DESC LIMIT 1`);
  const lastCheck = checks.rows[0];
  const findings = await db.execute<{
    id: string;
    description: string;
    mechanic: string;
    photo_ids: string[];
  }>(sql`
    SELECT f.id, f.description, u.full_name AS mechanic,
           coalesce((SELECT array_agg(a.attachment_id ORDER BY a.created_at)
                       FROM inspection_finding_attachments a
                       JOIN attachments att ON att.id = a.attachment_id
                      WHERE a.finding_id = f.id AND att.mime_type LIKE 'image/%'), '{}') AS photo_ids
      FROM inspection_findings f JOIN users u ON u.id = f.mechanic_id
     WHERE f.job_order_id = ${jobId} ORDER BY f.created_at`);
  const services = await db.execute<JobPanel["services"][number]>(sql`
    SELECT s.id, s.description,
           coalesce((SELECT json_agg(json_build_object('id', u.id, 'name', u.full_name)
                                     ORDER BY m.created_at, u.full_name)
                       FROM service_mechanics m JOIN users u ON u.id = m.mechanic_id
                      WHERE m.planned_service_id = s.id AND m.ended_at IS NULL), '[]') AS ustas
      FROM planned_services s WHERE s.job_order_id = ${jobId} ORDER BY s.created_at`);
  const parts = await db.execute<{
    id: string;
    description: string;
    quantity: string;
    unit: string | null;
    status: string;
  }>(sql`
    SELECT id, description, quantity::text, unit_hint AS unit, status FROM parts_requests
     WHERE job_order_id = ${jobId} ORDER BY created_at`);

  return {
    id: j.id,
    vehicleId: j.vehicle_id,
    number: j.number,
    status: j.status,
    vin: j.vin,
    plate: j.plate,
    vehicle: [j.make, j.model].filter(Boolean).join(" "),
    year: j.year,
    client: { name: j.client, phone: j.phone, kind: j.kind },
    mechanic: j.mechanic_id && j.mechanic ? { id: j.mechanic_id, name: j.mechanic } : null,
    complaints: j.complaints,
    km: j.km,
    frontPhotoId: j.front,
    bay:
      j.bay_id && j.bay_code && j.bay_name
        ? { id: j.bay_id, code: j.bay_code, name: j.bay_name }
        : null,
    held: j.held,
    checked: j.checked,
    failedCheck:
      lastCheck && !lastCheck.passed
        ? { notes: lastCheck.notes, at: lastCheck.at, usta: lastCheck.usta }
        : null,
    events: events.rows.map((e) => ({ ...e, reason: typedReason(e.reason) })),
    findings: findings.rows.map((f) => ({
      id: f.id,
      description: f.description,
      mechanic: f.mechanic,
      photoIds: f.photo_ids,
    })),
    services: services.rows,
    parts: parts.rows,
    pictureCredit: j.front ? null : await pictureCreditFor(db, j.make, j.model, j.year),
  };
}

export interface UstaLoad {
  id: string;
  name: string;
  /** Cars he can work on now: their inspection or their approved repair (plan 04d, D9). */
  jobs: UstaJob[];
  /** His other cars on site, waiting on the warehouse, the client, parts or management. */
  waiting: UstaJob[];
}

interface UstaJob {
  id: string;
  number: string;
  status: JobStatus;
  plate: string | null;
  vehicle: string;
}

/**
 * Who is working on what (K12): each active usta and the cars on site he is on, as their
 * lead or on one of their services. Only the cars he can work on now count as his load,
 * so someone can be free (plan 04d, D9); the rest are listed apart. Free ustas first, then
 * by name in Azerbaijani order.
 */
export async function ustaLoads(db: Db | Tx): Promise<UstaLoad[]> {
  const { rows } = await db.execute<{
    id: string;
    name: string;
    jobs: (UstaJob & { held: boolean })[];
  }>(sql`
    SELECT u.id, u.full_name AS name,
           coalesce((SELECT json_agg(json_build_object(
                       'id', j.id, 'number', j.number, 'status', j.status,
                       'plate', coalesce(vp.plate_display, j.plate_snapshot),
                       'vehicle', concat_ws(' ', v.make, v.model),
                       'held', coalesce(j.contract_decision = 'HOLD_FOR_MANAGEMENT', false))
                       ORDER BY j.created_at)
                       FROM job_orders j
                       JOIN vehicles v ON v.id = j.vehicle_id
                       LEFT JOIN vehicle_plates vp ON vp.vehicle_id = v.id AND vp.status = 'ACTIVE'
                      WHERE j.status NOT IN ('BAGLANDI', 'LEGV', 'TEHVIL_VERILDI') AND NOT j.car_released
                        AND (j.mechanic_id = u.id OR EXISTS (
                              SELECT 1 FROM planned_services s
                              JOIN service_mechanics sm ON sm.planned_service_id = s.id
                             WHERE s.job_order_id = j.id AND sm.mechanic_id = u.id AND sm.ended_at IS NULL))),
                    '[]') AS jobs
      FROM users u
     WHERE u.is_active AND EXISTS (SELECT 1 FROM user_roles r WHERE r.user_id = u.id
                                     AND r.role = 'MECHANIC' AND r.revoked_at IS NULL)`);
  const job = (j: UstaJob): UstaJob => ({
    id: j.id,
    number: j.number,
    status: j.status,
    plate: j.plate,
    vehicle: j.vehicle,
  });
  return rows
    .map((u) => ({
      id: u.id,
      name: u.name,
      jobs: u.jobs.filter((j) => ustaCanWork(j.status, j.held)).map(job),
      waiting: u.jobs.filter((j) => !ustaCanWork(j.status, j.held)).map(job),
    }))
    .sort((a, b) => a.jobs.length - b.jobs.length || a.name.localeCompare(b.name, "az"));
}

/** `%q%` for ILIKE, with the user's own `%`, `_` and `\` taken literally. */
const like = (q: string) => `%${q.trim().replace(/[\\%_]/g, "\\$&")}%`;

export interface ClientRow {
  id: string;
  name: string;
  kind: "FIZIKI" | "HUQUQI";
  phone: string | null;
  voen: string | null;
  visits: number;
  lastVisit: string | null;
}

/** Müştərilər (K12): clients by name, phone or VÖEN, most recent first. */
export async function clientList(db: Db | Tx, q = ""): Promise<ClientRow[]> {
  const { rows } = await db.execute<{
    id: string;
    name: string;
    kind: "FIZIKI" | "HUQUQI";
    phone: string | null;
    voen: string | null;
    visits: number;
    last_visit: string | null;
  }>(sql`
    SELECT c.id, c.name, c.kind, c.phone, c.voen,
           (SELECT count(*) FROM job_orders j WHERE j.contragent_id = c.id)::int AS visits,
           (SELECT max(j.created_at)::text FROM job_orders j WHERE j.contragent_id = c.id) AS last_visit
      FROM contragents c
     WHERE c.is_customer AND c.is_active
       AND (${q.trim()} = '' OR c.name ILIKE ${like(q)} OR c.phone LIKE ${like(q)} OR c.voen = ${q.trim()})
     ORDER BY last_visit DESC NULLS LAST, c.name LIMIT 200`);
  return rows.map((r) => ({ ...r, lastVisit: r.last_visit }));
}

export interface VehicleRow {
  id: string;
  vin: string;
  plate: string | null;
  vehicle: string;
  year: number | null;
  client: string | null;
  visits: number;
  openJobId: string | null;
}

/** Avtomobillər (K12): cars by VIN, plate or make, the latest visit first. */
export async function vehicleList(db: Db | Tx, q = ""): Promise<VehicleRow[]> {
  const { rows } = await db.execute<{
    id: string;
    vin: string;
    plate: string | null;
    vehicle: string;
    year: number | null;
    client: string | null;
    visits: number;
    open_job_id: string | null;
  }>(sql`
    SELECT v.id, v.vin, vp.plate_display AS plate, concat_ws(' ', v.make, v.model) AS vehicle, v.year,
           (SELECT c.name FROM job_orders j JOIN contragents c ON c.id = j.contragent_id
             WHERE j.vehicle_id = v.id ORDER BY j.created_at DESC LIMIT 1) AS client,
           (SELECT count(*) FROM job_orders j WHERE j.vehicle_id = v.id)::int AS visits,
           (SELECT j.id FROM job_orders j WHERE j.vehicle_id = v.id
               AND j.status NOT IN ('BAGLANDI', 'LEGV') AND NOT j.car_released LIMIT 1) AS open_job_id
      FROM vehicles v
      LEFT JOIN vehicle_plates vp ON vp.vehicle_id = v.id AND vp.status = 'ACTIVE'
     WHERE ${q.trim()} = '' OR v.vin ILIKE ${like(q)}
        -- Current and former plates (spec 00, 3a; AC8): a plate always leads to its VIN.
        OR EXISTS (SELECT 1 FROM vehicle_plates p WHERE p.vehicle_id = v.id
                      AND replace(p.plate_display, '-', '') ILIKE ${like(q.replace(/[\s-]/g, ""))})
        OR concat_ws(' ', v.make, v.model) ILIKE ${like(q)}
     ORDER BY (SELECT max(j.created_at) FROM job_orders j WHERE j.vehicle_id = v.id) DESC NULLS LAST
     LIMIT 200`);
  return rows.map((r) => ({ ...r, openJobId: r.open_job_id }));
}

export type HistoryRow = {
  id: string;
  number: string;
  status: JobStatus;
  plate: string | null;
  vehicle: string;
  client: string;
  at: string;
};

/**
 * Tarixçə (K12): jobs closed or cancelled, newest first; by job number, VIN or plate.
 * `today`: only the cars that left today (handed over or closed, not cancelled), the same
 * jobs the board's "Bu gün təhvil" counts (plan 04d, D9).
 */
export async function jobHistoryList(
  db: Db | Tx,
  q = "",
  { today = false }: { today?: boolean } = {},
): Promise<HistoryRow[]> {
  const { rows } = await db.execute<HistoryRow>(sql`
    SELECT h.id, h.number, h.status, h.plate, h.vehicle, h.client, h.last_at::text AS at FROM (
      SELECT j.id, j.number, j.status, coalesce(vp.plate_display, j.plate_snapshot) AS plate,
             concat_ws(' ', v.make, v.model) AS vehicle, c.name AS client,
             (SELECT max(e.at) FROM job_status_events e WHERE e.job_order_id = j.id) AS last_at
        FROM job_orders j
        JOIN vehicles v ON v.id = j.vehicle_id
        JOIN contragents c ON c.id = j.contragent_id
        LEFT JOIN vehicle_plates vp ON vp.vehicle_id = v.id AND vp.status = 'ACTIVE'
       WHERE (j.status IN ('BAGLANDI', 'LEGV') OR j.car_released)
         AND (NOT ${today} OR (j.status <> 'LEGV'
              AND (j.status IN ('TEHVIL_VERILDI', 'BAGLANDI') OR j.car_released)))
         AND (${q.trim()} = '' OR j.number ILIKE ${like(q)} OR j.vin_snapshot ILIKE ${like(q)}
              OR replace(coalesce(vp.plate_display, j.plate_snapshot), '-', '') ILIKE ${like(q.replace(/[\s-]/g, ""))})
    ) h
     WHERE NOT ${today} OR baku_date(h.last_at) = baku_date()
     ORDER BY h.last_at DESC LIMIT 200`);
  return rows;
}
