-- Plan 04c review (spec-checker): rules 0037 left open.

-- A bay keeps its code and kind; only its name, place on the map and use change.
CREATE OR REPLACE FUNCTION workshop_bays_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF session_user <> 'diesel_migrator' AND NOT actor_manages() THEN
    RAISE EXCEPTION 'Bays are set up by management'
      USING ERRCODE = 'DM007', TABLE = 'workshop_bays';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.code <> OLD.code OR NEW.kind <> OLD.kind) THEN
    RAISE EXCEPTION 'A bay keeps its code and kind'
      USING ERRCODE = 'DM005', TABLE = 'workshop_bays', DETAIL = OLD.id::text;
  END IF;
  IF TG_OP = 'UPDATE' AND NOT NEW.is_active AND OLD.is_active
     AND EXISTS (SELECT 1 FROM bay_assignments a WHERE a.bay_id = OLD.id AND a.ended_at IS NULL) THEN
    RAISE EXCEPTION 'A bay with a car on it stays in use'
      USING ERRCODE = 'DM005', TABLE = 'workshop_bays', DETAIL = OLD.id::text;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- A car is put on a bay and taken off it by the formen or management, at the database's
-- time; a row is never inserted already ended. When the car leaves the workshop the bay is
-- freed by job_leaves_bay, as whoever closed or cancelled the job (pg_trigger_depth > 1).
CREATE OR REPLACE FUNCTION bay_assignments_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  job record;
  may boolean;
BEGIN
  may := EXISTS (SELECT 1 FROM user_roles r
                  WHERE r.user_id = current_actor() AND r.revoked_at IS NULL
                    AND r.role IN ('FORMEN', 'MANAGEMENT', 'OWNER'));

  IF TG_OP = 'UPDATE' THEN
    IF OLD.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'A car moved off a bay stays as recorded'
        USING ERRCODE = 'DM001', TABLE = 'bay_assignments', DETAIL = OLD.id::text;
    END IF;
    IF (to_jsonb(NEW) - 'ended_at' - 'ended_by' - 'end_reason')
       <> (to_jsonb(OLD) - 'ended_at' - 'ended_by' - 'end_reason') THEN
      RAISE EXCEPTION 'Only moving the car off the bay changes it'
        USING ERRCODE = 'DM005', TABLE = 'bay_assignments', DETAIL = OLD.id::text;
    END IF;
    IF NOT may AND pg_trigger_depth() <= 1 THEN
      RAISE EXCEPTION 'Cars are moved off bays by the formen or management'
        USING ERRCODE = 'DM007', TABLE = 'bay_assignments', DETAIL = OLD.id::text;
    END IF;
    IF NEW.ended_at IS NOT NULL THEN
      NEW.ended_at := now();
      NEW.ended_by := current_actor();
    END IF;
    RETURN NEW;
  END IF;

  IF NOT may THEN
    RAISE EXCEPTION 'Cars are put on bays by the formen or management'
      USING ERRCODE = 'DM007', TABLE = 'bay_assignments';
  END IF;
  IF NEW.ended_at IS NOT NULL OR NEW.ended_by IS NOT NULL OR NEW.end_reason IS NOT NULL THEN
    RAISE EXCEPTION 'A car goes on a bay now; its history is not written by hand'
      USING ERRCODE = 'DM005', TABLE = 'bay_assignments';
  END IF;
  SELECT j.status, j.car_released INTO job
    FROM job_orders j WHERE j.id = NEW.job_order_id FOR SHARE;
  IF job.status IN ('BAGLANDI', 'LEGV', 'TEHVIL_VERILDI') OR job.car_released THEN
    RAISE EXCEPTION 'Only a car in the workshop goes on a bay, not one in %', job.status
      USING ERRCODE = 'DM001', TABLE = 'bay_assignments', DETAIL = NEW.job_order_id::text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM workshop_bays b WHERE b.id = NEW.bay_id AND b.is_active) THEN
    RAISE EXCEPTION 'The bay is not in use'
      USING ERRCODE = 'DM005', TABLE = 'bay_assignments', DETAIL = NEW.bay_id::text;
  END IF;
  RETURN NEW;
END;
$$;
