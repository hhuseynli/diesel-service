ALTER TABLE "vehicle_model_images" DROP CONSTRAINT "vehicle_model_images_credit";--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD CONSTRAINT "vehicle_model_images_credit" CHECK (coalesce(("vehicle_model_images"."source" = 'UPLOAD'
            AND "vehicle_model_images"."credit_author" IS NULL AND "vehicle_model_images"."credit_author_url" IS NULL
            AND "vehicle_model_images"."credit_licence" IS NULL AND "vehicle_model_images"."credit_licence_url" IS NULL
            AND "vehicle_model_images"."credit_source_url" IS NULL)
        OR ("vehicle_model_images"."source" = 'WIKIMEDIA'
            AND length(btrim("vehicle_model_images"."credit_author")) BETWEEN 1 AND 300
            AND length(btrim("vehicle_model_images"."credit_licence")) BETWEEN 1 AND 60
            AND "vehicle_model_images"."credit_licence_url" ~ '^https?://[^[:space:]]+$'
            AND length("vehicle_model_images"."credit_licence_url") <= 1000
            AND "vehicle_model_images"."credit_source_url" ~ '^https://commons[.]wikimedia[.]org/[^[:space:]]+$'
            AND length("vehicle_model_images"."credit_source_url") <= 1000
            AND ("vehicle_model_images"."credit_author_url" IS NULL
                 OR ("vehicle_model_images"."credit_author_url" ~ '^https?://[^[:space:]]+$'
                     AND length("vehicle_model_images"."credit_author_url") <= 1000))), false));