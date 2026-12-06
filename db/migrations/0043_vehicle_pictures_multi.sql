CREATE TABLE "provider_calls" (
	"provider" text NOT NULL,
	"month" date NOT NULL,
	"count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid DEFAULT (nullif(current_setting('app.user_id', true), ''))::uuid NOT NULL,
	CONSTRAINT "provider_calls_provider_month_pk" PRIMARY KEY("provider","month"),
	CONSTRAINT "provider_calls_provider" CHECK ("provider_calls"."provider" ~ '^[A-Z][A-Z0-9_]{1,31}$'),
	CONSTRAINT "provider_calls_month" CHECK (extract(day from "provider_calls"."month") = 1),
	CONSTRAINT "provider_calls_count" CHECK ("provider_calls"."count" >= 1)
);
--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD COLUMN "source" text DEFAULT 'UPLOAD' NOT NULL;--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD COLUMN "credit_author" text;--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD COLUMN "credit_author_url" text;--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD COLUMN "credit_licence" text;--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD COLUMN "credit_licence_url" text;--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD COLUMN "credit_source_url" text;--> statement-breakpoint
ALTER TABLE "provider_calls" ADD CONSTRAINT "provider_calls_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD CONSTRAINT "vehicle_model_images_source" CHECK (source IN ('UPLOAD', 'WIKIMEDIA'));--> statement-breakpoint
ALTER TABLE "vehicle_model_images" ADD CONSTRAINT "vehicle_model_images_credit" CHECK (("vehicle_model_images"."source" = 'UPLOAD'
            AND "vehicle_model_images"."credit_author" IS NULL AND "vehicle_model_images"."credit_author_url" IS NULL
            AND "vehicle_model_images"."credit_licence" IS NULL AND "vehicle_model_images"."credit_licence_url" IS NULL
            AND "vehicle_model_images"."credit_source_url" IS NULL)
        OR ("vehicle_model_images"."source" = 'WIKIMEDIA'
            AND length(btrim("vehicle_model_images"."credit_author")) BETWEEN 1 AND 300
            AND length(btrim("vehicle_model_images"."credit_licence")) BETWEEN 1 AND 60
            AND "vehicle_model_images"."credit_licence_url" ~ '^https?://[^[:space:]]{3,1000}$'
            AND "vehicle_model_images"."credit_source_url" ~ '^https://commons.wikimedia.org/[^[:space:]]{1,1000}$'
            AND ("vehicle_model_images"."credit_author_url" IS NULL OR "vehicle_model_images"."credit_author_url" ~ '^https?://[^[:space:]]{3,1000}$')));