-- Plan 04e (V2): the workshop's own model pictures. Management uploads and replaces them;
-- one taken down is made inactive, never deleted, and never comes back (a new upload does).

GRANT SELECT, INSERT, UPDATE ON vehicle_model_images TO diesel_app;
--> statement-breakpoint

CREATE TRIGGER stamp_created BEFORE INSERT OR UPDATE ON vehicle_model_images
  FOR EACH ROW EXECUTE FUNCTION stamp_created();
--> statement-breakpoint
CREATE TRIGGER audit_row AFTER INSERT OR UPDATE ON vehicle_model_images
  FOR EACH ROW EXECUTE FUNCTION audit_row();
--> statement-breakpoint
CREATE TRIGGER forbid_delete BEFORE DELETE ON vehicle_model_images
  FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER forbid_truncate BEFORE TRUNCATE ON vehicle_model_images
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint

CREATE FUNCTION vehicle_model_images_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF session_user <> 'diesel_migrator' AND NOT actor_manages() THEN
    RAISE EXCEPTION 'Model pictures are set by management'
      USING ERRCODE = 'DM007', TABLE = 'vehicle_model_images';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NOT OLD.is_active THEN
      RAISE EXCEPTION 'A picture taken down stays as recorded; upload it again instead'
        USING ERRCODE = 'DM001', TABLE = 'vehicle_model_images', DETAIL = OLD.id::text;
    END IF;
    IF (to_jsonb(NEW) - 'is_active') <> (to_jsonb(OLD) - 'is_active') THEN
      RAISE EXCEPTION 'Only taking a picture down changes it'
        USING ERRCODE = 'DM005', TABLE = 'vehicle_model_images', DETAIL = OLD.id::text;
    END IF;
    RETURN NEW;
  END IF;
  IF NOT NEW.is_active THEN
    RAISE EXCEPTION 'A new picture is active'
      USING ERRCODE = 'DM005', TABLE = 'vehicle_model_images';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM attachments a
                  WHERE a.id = NEW.attachment_id AND a.mime_type LIKE 'image/%') THEN
    RAISE EXCEPTION 'A model picture is an image'
      USING ERRCODE = 'DM005', TABLE = 'vehicle_model_images', DETAIL = NEW.attachment_id::text;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER vehicle_model_images_guard BEFORE INSERT OR UPDATE ON vehicle_model_images
  FOR EACH ROW EXECUTE FUNCTION vehicle_model_images_guard();
