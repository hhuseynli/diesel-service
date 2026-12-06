CREATE TABLE "vehicle_model_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"make" text NOT NULL,
	"model" text NOT NULL,
	"make_key" text GENERATED ALWAYS AS (upper(regexp_replace(make, '[[:space:]./_-]', '', 'g'))) STORED NOT NULL,
	"model_key" text GENERATED ALWAYS AS (upper(regexp_replace(model, '[[:space:]./_-]', '', 'g'))) STORED NOT NULL,
	"year_from" smallint,
	"year_to" smallint,
	"attachment_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT (nullif(current_setting('app.user_id', true), ''))::uuid NOT NULL,
	CONSTRAINT "vehicle_model_images_names" CHECK ("vehicle_model_images"."make_key" <> '' AND "vehicle_model_images"."model_key" <> '' AND length("vehicle_model_images"."make") <= 60 AND length("vehicle_model_images"."model") <= 60),
	CONSTRAINT "vehicle_model_images_years" CHECK (("vehicle_model_images"."year_from" IS NULL OR "vehicle_model_images"."year_from" BETWEEN 1950 AND 2100)
        AND ("vehicle_model_images"."year_to" IS NULL OR "vehicle_model_images"."year_to" BETWEEN 1950 AND 2100)
        AND ("vehicle_model_images"."year_from" IS NULL OR "vehicle_model_images"."year_to" IS NULL OR "vehicle_model_images"."year_from" <= "vehicle_model_images"."year_to"))
);
--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD CONSTRAINT "vehicle_model_images_attachment_id_attachments_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."attachments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD CONSTRAINT "vehicle_model_images_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vehicle_model_images_one_active" ON "vehicle_model_images" USING btree ("make_key","model_key",coalesce("year_from", 0),coalesce("year_to", 0)) WHERE "vehicle_model_images"."is_active";--> statement-breakpoint
CREATE INDEX "vehicle_model_images_lookup" ON "vehicle_model_images" USING btree ("make_key") WHERE "vehicle_model_images"."is_active";--> statement-breakpoint
CREATE UNIQUE INDEX "vin_decodes_one_per_provider" ON "vin_decodes" USING btree ("vin","provider");