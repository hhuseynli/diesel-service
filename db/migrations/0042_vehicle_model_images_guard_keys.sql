-- Plan 04e: a BEFORE trigger sees the generated make_key and model_key as NULL in NEW, so
-- 0041's guard read every update as changing them and refused taking a picture down. The
-- keys follow make and model, which are compared, so they are left out of the comparison.
CREATE OR REPLACE FUNCTION vehicle_model_images_guard() RETURNS trigger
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
    IF (to_jsonb(NEW) - 'is_active' - 'make_key' - 'model_key')
       <> (to_jsonb(OLD) - 'is_active' - 'make_key' - 'model_key') THEN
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
