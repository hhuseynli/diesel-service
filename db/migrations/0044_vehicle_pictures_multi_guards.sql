-- Plan 04f (M4): provider_calls counts the calls made to each paid picture provider per
-- calendar month (UTC). A counter like document_counters: stamped, never deleted, not
-- audited. A month starts at 1 and only moves forward by one, in the current month, so the
-- app can neither reset nor jump a count. lib/vehicles/provider-calls.ts increments it with
-- one INSERT ... ON CONFLICT DO UPDATE ... WHERE count < cap, which is atomic.
-- vehicle_model_images' credit columns (0043) are checked by its constraint; the 0042 guard
-- already refuses any change but taking a picture down, credits included.

GRANT SELECT, INSERT, UPDATE ON provider_calls TO diesel_app;
--> statement-breakpoint

CREATE TRIGGER stamp_created BEFORE INSERT OR UPDATE ON provider_calls
  FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER forbid_delete BEFORE DELETE ON provider_calls
  FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER forbid_truncate BEFORE TRUNCATE ON provider_calls
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint

CREATE FUNCTION provider_calls_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  this_month CONSTANT date := date_trunc('month', now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF session_user <> 'diesel_migrator' AND (NEW.count <> 1 OR NEW.month <> this_month) THEN
      RAISE EXCEPTION 'A provider''s count starts at 1, in the current month'
        USING ERRCODE = 'DM005', TABLE = 'provider_calls';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.provider IS DISTINCT FROM OLD.provider
     OR NEW.month IS DISTINCT FROM OLD.month
     OR NEW.count IS DISTINCT FROM OLD.count + 1 THEN
    RAISE EXCEPTION 'Provider counts only move forward by one (lib/vehicles/provider-calls.ts)'
      USING ERRCODE = 'DM005', TABLE = 'provider_calls';
  END IF;
  IF session_user <> 'diesel_migrator' AND OLD.month <> this_month THEN
    RAISE EXCEPTION 'A past month''s count is closed'
      USING ERRCODE = 'DM005', TABLE = 'provider_calls';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER provider_calls_guard BEFORE INSERT OR UPDATE ON provider_calls
  FOR EACH ROW EXECUTE FUNCTION provider_calls_guard();
