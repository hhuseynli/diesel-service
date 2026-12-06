-- Plan 04c (K5, K9): bays and lifts, which car stands on each, and the board's red threshold.

GRANT SELECT, INSERT, UPDATE ON workshop_bays TO diesel_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON bay_assignments TO diesel_app;
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['workshop_bays', 'bay_assignments'] LOOP
    EXECUTE format('CREATE TRIGGER stamp_created BEFORE INSERT OR UPDATE ON %I
                      FOR EACH ROW EXECUTE FUNCTION stamp_created()', t);
    EXECUTE format('CREATE TRIGGER audit_row AFTER INSERT OR UPDATE ON %I
                      FOR EACH ROW EXECUTE FUNCTION audit_row()', t);
    EXECUTE format('CREATE TRIGGER forbid_delete BEFORE DELETE ON %I
                      FOR EACH ROW EXECUTE FUNCTION forbid_delete()', t);
    EXECUTE format('CREATE TRIGGER forbid_truncate BEFORE TRUNCATE ON %I
                      FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete()', t);
  END LOOP;
END;
$$;
--> statement-breakpoint

-- Bays are set up by management; a bay keeps its code, and one no longer used is made
-- inactive rather than deleted.
CREATE FUNCTION workshop_bays_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF session_user <> 'diesel_migrator' AND NOT actor_manages() THEN
    RAISE EXCEPTION 'Bays are set up by management'
      USING ERRCODE = 'DM007', TABLE = 'workshop_bays';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.code <> OLD.code THEN
    RAISE EXCEPTION 'A bay keeps its code'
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
CREATE TRIGGER workshop_bays_guard BEFORE INSERT OR UPDATE ON workshop_bays
  FOR EACH ROW EXECUTE FUNCTION workshop_bays_guard();
--> statement-breakpoint

-- A car goes on an active bay while it is in the workshop, put there by the formen or
-- management. Moving it ends the row, once, with who and why; nothing else changes.
CREATE FUNCTION bay_assignments_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  job record;
BEGIN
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
    IF NEW.ended_at IS NOT NULL THEN
      NEW.ended_at := now();
      NEW.ended_by := current_actor();
    END IF;
    RETURN NEW;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM user_roles r
                  WHERE r.user_id = current_actor() AND r.revoked_at IS NULL
                    AND r.role IN ('FORMEN', 'MANAGEMENT', 'OWNER')) THEN
    RAISE EXCEPTION 'Cars are put on bays by the formen or management'
      USING ERRCODE = 'DM007', TABLE = 'bay_assignments';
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
--> statement-breakpoint
CREATE TRIGGER bay_assignments_guard BEFORE INSERT OR UPDATE ON bay_assignments
  FOR EACH ROW EXECUTE FUNCTION bay_assignments_guard();
--> statement-breakpoint

-- A car that leaves the workshop (handed over, closed or cancelled) frees its bay in the
-- same transaction, so the bay map never shows a car that is gone.
CREATE FUNCTION job_leaves_bay() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (NEW.status IN ('BAGLANDI', 'LEGV', 'TEHVIL_VERILDI') OR NEW.car_released)
     AND NOT (OLD.status IN ('BAGLANDI', 'LEGV', 'TEHVIL_VERILDI') OR OLD.car_released) THEN
    UPDATE bay_assignments
       SET ended_at = now(), ended_by = current_actor(), end_reason = 'audit.carLeftWorkshop'
     WHERE job_order_id = NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER job_leaves_bay AFTER UPDATE OF status, car_released ON job_orders
  FOR EACH ROW EXECUTE FUNCTION job_leaves_bay();
--> statement-breakpoint

SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000001', true);
--> statement-breakpoint
SELECT set_config('app.reason', 'seed', true);
--> statement-breakpoint
INSERT INTO settings (key, value, effective_from) VALUES
  ('job_board_red_hours', '48', '2026-01-01 00:00:00+04');
--> statement-breakpoint
SELECT set_config('app.user_id', '', true);
--> statement-breakpoint
SELECT set_config('app.reason', '', true);
