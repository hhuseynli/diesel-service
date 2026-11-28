-- Plan 04b review (spec-checker): rules 0033 left to lib.

-- U7: a service's ustas live in service_mechanics; its old mechanic column no longer changes.
CREATE OR REPLACE FUNCTION planned_services_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (to_jsonb(NEW) - 'item_id') <> (to_jsonb(OLD) - 'item_id') THEN
    RAISE EXCEPTION 'A planned service changes only its catalog item; its ustas are in service_mechanics'
      USING ERRCODE = 'DM005', TABLE = 'planned_services', DETAIL = OLD.id::text;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- U1, U2, U6:
-- * changes to one service's ustas and split happen one at a time (the service row is
--   locked), so a split saved while the formen adds an usta cannot both commit;
-- * a split is set only by management, and cleared by others only while the work is open
--   (changing the ustas clears it); after that only management changes it.
CREATE OR REPLACE FUNCTION service_mechanics_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  job_status text;
  open_work boolean;
  manages boolean := true;
BEGIN
  IF session_user <> 'diesel_migrator' THEN
    manages := actor_manages();
  END IF;
  SELECT j.status INTO job_status
    FROM planned_services s JOIN job_orders j ON j.id = s.job_order_id
   WHERE s.id = NEW.planned_service_id
     FOR UPDATE OF s;
  open_work := job_status IN ('QEBUL', 'BAXIS', 'QIYMETLENDIRME', 'TESDIQ_GOZLEYIR',
                              'TESDIQLENDI', 'HISSE_GOZLEYIR', 'TEMIRDE');

  IF TG_OP = 'UPDATE' THEN
    IF OLD.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'An usta taken off a service stays as recorded'
        USING ERRCODE = 'DM001', TABLE = 'service_mechanics', DETAIL = OLD.id::text;
    END IF;
    IF (to_jsonb(NEW) - 'share' - 'ended_at' - 'ended_by' - 'end_reason')
       <> (to_jsonb(OLD) - 'share' - 'ended_at' - 'ended_by' - 'end_reason') THEN
      RAISE EXCEPTION 'Only the share changes, or the usta is taken off'
        USING ERRCODE = 'DM005', TABLE = 'service_mechanics', DETAIL = OLD.id::text;
    END IF;
  END IF;

  IF (TG_OP = 'INSERT' OR NEW.ended_at IS NOT NULL) AND NOT coalesce(open_work, false) THEN
    RAISE EXCEPTION 'Ustas on a service change until the work is done, not in %', job_status
      USING ERRCODE = 'DM001', TABLE = 'service_mechanics', DETAIL = NEW.id::text;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.ended_at IS NOT NULL THEN
    NEW.ended_at := now();
    NEW.ended_by := current_actor();
  END IF;

  IF NEW.share IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.share IS DISTINCT FROM OLD.share)
     AND NOT manages THEN
    RAISE EXCEPTION 'The split is set by management'
      USING ERRCODE = 'DM007', TABLE = 'service_mechanics', DETAIL = NEW.id::text;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.share IS NULL AND OLD.share IS NOT NULL
     AND NOT manages AND NOT open_work THEN
    RAISE EXCEPTION 'After the work is done, the split is changed by management'
      USING ERRCODE = 'DM007', TABLE = 'service_mechanics', DETAIL = NEW.id::text;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- At commit: a service keeps at least one usta once it has had one (U1), and its active
-- shares are all empty or all set and adding up to 100 (U2).
CREATE OR REPLACE FUNCTION service_split_complete() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  active int;
  shared int;
  total numeric;
BEGIN
  SELECT count(*), count(m.share), coalesce(sum(m.share), 0) INTO active, shared, total
    FROM service_mechanics m
   WHERE m.planned_service_id = NEW.planned_service_id AND m.ended_at IS NULL;
  IF active = 0 THEN
    RAISE EXCEPTION 'A service keeps at least one usta'
      USING ERRCODE = 'DM005', TABLE = 'service_mechanics', DETAIL = NEW.planned_service_id::text;
  END IF;
  IF shared > 0 AND (shared <> active OR total <> 100) THEN
    RAISE EXCEPTION 'A service''s split gives every usta a share, adding up to 100'
      USING ERRCODE = 'DM005', TABLE = 'service_mechanics', DETAIL = NEW.planned_service_id::text;
  END IF;
  RETURN NULL;
END;
$$;
