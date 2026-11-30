-- Plan 04b: several ustas per service (U1, U2) and pay schemes (U3, U6).

GRANT SELECT, INSERT, UPDATE ON service_mechanics TO diesel_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON mechanic_pay_schemes TO diesel_app;
--> statement-breakpoint

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_mechanics', 'mechanic_pay_schemes'] LOOP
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
-- A pay scheme is never changed; a new one takes effect from its date.
CREATE TRIGGER forbid_update BEFORE UPDATE ON mechanic_pay_schemes
  FOR EACH ROW EXECUTE FUNCTION forbid_update();
--> statement-breakpoint

-- The mechanic each existing service had becomes its one usta (U7). Copied before the
-- guards exist, so services on finished jobs keep their usta too.
SELECT set_config('app.user_id', '00000000-0000-0000-0000-000000000001', true);
--> statement-breakpoint
SELECT set_config('app.reason', 'plan 04b: service mechanic copied', true);
--> statement-breakpoint
INSERT INTO service_mechanics (planned_service_id, mechanic_id)
SELECT s.id, s.mechanic_id FROM planned_services s WHERE s.mechanic_id IS NOT NULL;
--> statement-breakpoint
SELECT set_config('app.user_id', '', true);
--> statement-breakpoint
SELECT set_config('app.reason', '', true);
--> statement-breakpoint

CREATE FUNCTION actor_manages() RETURNS boolean
LANGUAGE sql STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_roles r
     WHERE r.user_id = current_actor() AND r.role IN ('MANAGEMENT', 'OWNER') AND r.revoked_at IS NULL)
$$;
--> statement-breakpoint

-- Who works on a service changes until the work is done (as plan 04 C24); an usta comes
-- off by ending his row, once. The split is the admin's; anyone changing the ustas clears it.
CREATE FUNCTION service_mechanics_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  job_status text;
BEGIN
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

  IF TG_OP = 'INSERT' OR NEW.ended_at IS NOT NULL THEN
    SELECT j.status INTO job_status
      FROM planned_services s JOIN job_orders j ON j.id = s.job_order_id
     WHERE s.id = NEW.planned_service_id
       FOR SHARE OF j;
    IF job_status IS NULL OR job_status NOT IN ('QEBUL', 'BAXIS', 'QIYMETLENDIRME',
         'TESDIQ_GOZLEYIR', 'TESDIQLENDI', 'HISSE_GOZLEYIR', 'TEMIRDE') THEN
      RAISE EXCEPTION 'Ustas on a service change until the work is done, not in %', job_status
        USING ERRCODE = 'DM001', TABLE = 'service_mechanics', DETAIL = NEW.id::text;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.ended_at IS NOT NULL THEN
    NEW.ended_at := now();
    NEW.ended_by := current_actor();
  END IF;

  IF NEW.share IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.share IS DISTINCT FROM OLD.share)
     AND session_user <> 'diesel_migrator' AND NOT actor_manages() THEN
    RAISE EXCEPTION 'The split is set by management'
      USING ERRCODE = 'DM007', TABLE = 'service_mechanics', DETAIL = NEW.id::text;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER service_mechanics_guard BEFORE INSERT OR UPDATE ON service_mechanics
  FOR EACH ROW EXECUTE FUNCTION service_mechanics_guard();
--> statement-breakpoint
CREATE TRIGGER mechanic_is_mechanic BEFORE INSERT ON service_mechanics
  FOR EACH ROW EXECUTE FUNCTION mechanic_is_mechanic();
--> statement-breakpoint

-- At commit, a service's active ustas have no split, or one that adds up to 100 (U2).
CREATE FUNCTION service_split_complete() RETURNS trigger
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
  IF shared > 0 AND (shared <> active OR total <> 100) THEN
    RAISE EXCEPTION 'A service''s split gives every usta a share, adding up to 100'
      USING ERRCODE = 'DM005', TABLE = 'service_mechanics', DETAIL = NEW.planned_service_id::text;
  END IF;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER service_split_complete AFTER INSERT OR UPDATE ON service_mechanics
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION service_split_complete();
--> statement-breakpoint

-- Pay is set by management, for mechanics, and not for months already worked out (U3, U6).
CREATE FUNCTION mechanic_pay_schemes_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF session_user <> 'diesel_migrator' AND NOT actor_manages() THEN
    RAISE EXCEPTION 'Pay is set by management'
      USING ERRCODE = 'DM007', TABLE = 'mechanic_pay_schemes', DETAIL = NEW.id::text;
  END IF;
  IF NOT EXISTS (
       SELECT 1 FROM user_roles r
        WHERE r.user_id = NEW.user_id AND r.role = 'MECHANIC' AND r.revoked_at IS NULL) THEN
    RAISE EXCEPTION 'A pay scheme is for a mechanic'
      USING ERRCODE = 'DM005', TABLE = 'mechanic_pay_schemes', DETAIL = NEW.id::text;
  END IF;
  IF NEW.effective_from < date_trunc('month', baku_date())::date THEN
    RAISE EXCEPTION 'A pay scheme starts this month or later, not %', NEW.effective_from
      USING ERRCODE = 'DM005', TABLE = 'mechanic_pay_schemes', DETAIL = NEW.id::text;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER mechanic_pay_schemes_guard BEFORE INSERT ON mechanic_pay_schemes
  FOR EACH ROW EXECUTE FUNCTION mechanic_pay_schemes_guard();
